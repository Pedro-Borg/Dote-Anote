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
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import com.cognitiveclarity.app.MainActivity;

import java.io.File;

/**
 * Foreground Service that records audio with MediaRecorder (AAC / .m4a).
 *
 * MediaRecorder is chosen over AudioRecord: it encodes to a compressed container
 * on the fly, which keeps memory flat over long meetings and yields a directly
 * uploadable .m4a file (no manual WAV/PCM encoding).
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

    private MediaRecorder recorder;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        final String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            stopRecording();
            return START_NOT_STICKY;
        }
        // Default / ACTION_START: go foreground first, then start capturing.
        startForegroundNotification();
        startRecording();
        return START_STICKY;
    }

    private void startRecording() {
        try {
            File dir = new File(getExternalFilesDir(null), "recordings");
            if (!dir.exists()) dir.mkdirs();
            File out = new File(dir, "recording-" + System.currentTimeMillis() + ".m4a");

            recorder = (Build.VERSION.SDK_INT >= 31)
                    ? new MediaRecorder(this)
                    : new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioEncodingBitRate(128000);
            recorder.setAudioSamplingRate(44100);
            recorder.setOutputFile(out.getAbsolutePath());
            recorder.prepare();
            recorder.start();

            RecordingState.recording = true;
            RecordingState.startedAt = System.currentTimeMillis();
            RecordingState.currentPath = out.getAbsolutePath();
            RecordingState.error = null;
            Log.i(TAG, "Recording started -> " + out.getAbsolutePath());
        } catch (Exception e) {
            Log.e(TAG, "start failed", e);
            RecordingState.error = e.getMessage() != null ? e.getMessage() : "start failed";
            RecordingState.recording = false;
            safeReleaseRecorder();
            stopForegroundAndSelf();
        }
    }

    private void stopRecording() {
        try {
            if (recorder != null) {
                try {
                    recorder.stop();
                } catch (RuntimeException stopEx) {
                    // stop() throws if it was started but no valid data was captured.
                    Log.w(TAG, "recorder.stop() runtime issue", stopEx);
                }
                recorder.release();
                recorder = null;
            }
            if (RecordingState.currentPath != null) {
                RecordingState.lastPath = RecordingState.currentPath;
            }
            Log.i(TAG, "Recording stopped -> " + RecordingState.lastPath);
        } catch (Exception e) {
            Log.e(TAG, "stop failed", e);
            RecordingState.error = e.getMessage();
        } finally {
            RecordingState.recording = false;
            RecordingState.startedAt = 0L;
            RecordingState.currentPath = null;
            stopForegroundAndSelf();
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
        super.onDestroy();
    }
}
