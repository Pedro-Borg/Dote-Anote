package com.cognitiveclarity.app.recording;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import com.cognitiveclarity.app.MainActivity;

import java.io.File;

/**
 * Foreground Service that records audio with MediaRecorder (AAC / .m4a),
 * splitting a long meeting into fixed-length SEGMENTS.
 *
 * Why segments: a 2-hour meeting is too large to load into the WebView as a
 * single Blob (OOM) and its full transcription can exceed the model's per-request
 * output limit. Recording into ~10-minute chunks keeps each file small and
 * self-contained, so the JS layer can transcribe each one live, as soon as it
 * closes, and stitch the results together.
 *
 * Rotation is done by stop()+start() of a fresh MediaRecorder on a dedicated
 * worker thread. This costs a very short (~150 ms) gap at each 10-minute boundary
 * — negligible for speech transcription — in exchange for being simple and
 * robust across devices (no reliance on setNextOutputFile semantics).
 *
 * Runs in the foreground with a persistent notification so recording survives
 * the app being minimized or the screen turning off.
 */
public class RecordingService extends Service {

    public static final String ACTION_START = "com.cognitiveclarity.app.recording.START";
    public static final String ACTION_STOP = "com.cognitiveclarity.app.recording.STOP";

    private static final String CHANNEL_ID = "recording_channel";
    private static final int NOTIF_ID = 4711;
    private static final String TAG = "RecordingService";

    /** Target segment length. Keep in sync with the JS timestamp-offset logic. */
    private static final long SEGMENT_MS = 10 * 60 * 1000L; // 10 minutes

    /** How often to sample the mic level for the live waveform (ms). */
    private static final long AMP_INTERVAL_MS = 60L;

    private MediaRecorder recorder;
    private HandlerThread worker;
    private Handler workerHandler;

    private long sessionTs;
    private int segmentIndex;
    private String currentSegmentPath;

    private final Runnable rotateRunnable = new Runnable() {
        @Override
        public void run() {
            if (!RecordingState.recording) return;
            // Close the current segment (not the last) and immediately open the next.
            finalizeCurrentSegment(false);
            segmentIndex++;
            boolean ok = startNewSegment();
            if (ok && workerHandler != null) {
                workerHandler.postDelayed(this, SEGMENT_MS);
            }
        }
    };

    /** Samples the live mic level and pushes it to JS for the waveform UI. */
    private final Runnable amplitudeRunnable = new Runnable() {
        @Override
        public void run() {
            if (!RecordingState.recording) return;
            try {
                MediaRecorder r = recorder;
                RecordingState.AmplitudeCallback cb = RecordingState.amplitudeCallback;
                if (r != null && cb != null) {
                    // getMaxAmplitude() returns 0..32767 (max since the previous call).
                    // sqrt maps it to a livelier, more perceptual 0..1 level for speech.
                    double norm = Math.min(1.0, Math.sqrt(r.getMaxAmplitude() / 32767.0));
                    cb.onAmplitude(norm);
                }
            } catch (Exception ignore) { /* meter is best-effort */ }
            if (workerHandler != null) {
                workerHandler.postDelayed(this, AMP_INTERVAL_MS);
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        worker = new HandlerThread("rec-worker");
        worker.start();
        workerHandler = new Handler(worker.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        final String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            postStop();
            return START_NOT_STICKY;
        }
        // Default / ACTION_START: go foreground first (must happen fast), then
        // start capturing on the worker thread.
        startForegroundNotification();
        postStart();
        return START_STICKY;
    }

    private void postStart() {
        if (workerHandler == null) return;
        workerHandler.post(() -> {
            RecordingState.resetForNewSession();
            sessionTs = System.currentTimeMillis();
            segmentIndex = 0;
            boolean ok = startNewSegment();
            if (ok) {
                RecordingState.recording = true;
                RecordingState.startedAt = System.currentTimeMillis();
                workerHandler.postDelayed(rotateRunnable, SEGMENT_MS);
                workerHandler.postDelayed(amplitudeRunnable, AMP_INTERVAL_MS);
                Log.i(TAG, "Recording started (segmented) -> " + currentSegmentPath);
            } else {
                stopForegroundAndSelf();
            }
        });
    }

    private void postStop() {
        if (workerHandler == null) {
            stopForegroundAndSelf();
            return;
        }
        workerHandler.post(() -> {
            workerHandler.removeCallbacks(rotateRunnable);
            workerHandler.removeCallbacks(amplitudeRunnable);
            if (RecordingState.recording) {
                finalizeCurrentSegment(true); // emit the last segment
            }
            RecordingState.recording = false;
            RecordingState.startedAt = 0L;
            RecordingState.currentPath = null;
            Log.i(TAG, "Recording stopped. Segments: " + RecordingState.segments.size());
            stopForegroundAndSelf();
        });
    }

    /** Create + start a new MediaRecorder writing the next segment file. */
    private boolean startNewSegment() {
        try {
            File dir = new File(getExternalFilesDir(null), "recordings");
            if (!dir.exists()) dir.mkdirs();
            File out = new File(dir, "recording-" + sessionTs + "-seg" + segmentIndex + ".m4a");

            recorder = (Build.VERSION.SDK_INT >= 31)
                    ? new MediaRecorder(this)
                    : new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            // Speech-optimized: mono 16 kHz @ 48 kbps (~0.36 MB/min, ~3.6 MB per
            // 10-min segment). 16 kHz captures the full speech band (Nyquist 8 kHz)
            // — ASR engines resample to 16 kHz anyway. Mono halves size with no
            // loss for voice; 48 kbps improves multi-speaker diarization.
            recorder.setAudioChannels(1);
            recorder.setAudioEncodingBitRate(48000);
            recorder.setAudioSamplingRate(16000);
            recorder.setOutputFile(out.getAbsolutePath());
            recorder.prepare();
            recorder.start();

            currentSegmentPath = out.getAbsolutePath();
            RecordingState.currentPath = currentSegmentPath;
            RecordingState.error = null;
            return true;
        } catch (Exception e) {
            Log.e(TAG, "startNewSegment failed", e);
            RecordingState.error = e.getMessage() != null ? e.getMessage() : "start failed";
            RecordingState.recording = false;
            safeReleaseRecorder();
            return false;
        }
    }

    /** Stop + release the current recorder and report its file as a finished segment. */
    private void finalizeCurrentSegment(boolean last) {
        String path = currentSegmentPath;
        int index = segmentIndex;
        try {
            if (recorder != null) {
                try {
                    recorder.stop();
                } catch (RuntimeException stopEx) {
                    // stop() throws if started with no valid data captured yet.
                    Log.w(TAG, "recorder.stop() runtime issue", stopEx);
                }
                recorder.release();
                recorder = null;
            }
        } catch (Exception e) {
            Log.e(TAG, "finalizeCurrentSegment failed", e);
            RecordingState.error = e.getMessage();
        } finally {
            currentSegmentPath = null;
            RecordingState.currentPath = null;
            if (path != null) {
                RecordingState.reportSegment(path, index, last);
            }
        }
    }

    private void safeReleaseRecorder() {
        if (recorder != null) {
            try { recorder.release(); } catch (Exception ignore) { /* noop */ }
            recorder = null;
        }
    }

    private void stopForegroundAndSelf() {
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(Service.STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    private void startForegroundNotification() {
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIF_ID, n);
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(this, 0, openIntent, pendingFlags());

        Intent stopIntent = new Intent(this, RecordingService.class).setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 1, stopIntent, pendingFlags());

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Dote-anote")
                .setContentText("Gravação de reunião em andamento")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .setContentIntent(openPending)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(android.R.drawable.ic_media_pause, "Parar gravação", stopPending)
                .build();
    }

    private int pendingFlags() {
        int f = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            f |= PendingIntent.FLAG_IMMUTABLE;
        }
        return f;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID, "Gravação de reunião", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Notificação persistente enquanto o áudio é gravado.");
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        safeReleaseRecorder();
        RecordingState.recording = false;
        if (worker != null) {
            worker.quitSafely();
            worker = null;
            workerHandler = null;
        }
        super.onDestroy();
    }
}
