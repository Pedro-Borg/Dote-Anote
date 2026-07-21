package com.cognitiveclarity.app.recording;

import android.Manifest;
import android.content.Intent;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.util.List;

/**
 * Capacitor bridge for the native Foreground Service recorder.
 *
 * JS API (see frontend/src/recorder/native-recorder.js):
 *   startRecording()       -> { status }
 *   stopRecording()        -> { segments:[{path,uri,index}], mimeType, durationMs }
 *   getRecordingStatus()   -> { recording, durationMs, path }
 *   getSegments()          -> { segments:[{path,uri,index}] }
 *   getLastRecordingFile() -> { path, uri }
 *
 * Live segments: while recording, the service reports each finished ~10-minute
 * segment; this plugin forwards it to JS as a "recordingSegment" event so the
 * WebView can transcribe it immediately.
 *
 * Plugin methods run on a Capacitor background thread, so the short waitFor()
 * polling loops below do not block the UI thread.
 */
@CapacitorPlugin(
        name = "Recording",
        permissions = {
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
                @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
        }
)
public class RecordingPlugin extends Plugin {

    @Override
    public void load() {
        super.load();
        // Forward each finished segment from the service to the WebView.
        RecordingState.segmentCallback = (path, index, last) -> {
            JSObject ev = new JSObject();
            ev.put("path", path);
            ev.put("uri", path != null ? "file://" + path : null);
            ev.put("index", index);
            ev.put("last", last);
            ev.put("mimeType", "audio/mp4");
            notifyListeners("recordingSegment", ev);
        };
        // Forward the live mic level (0..1) for the waveform UI.
        RecordingState.amplitudeCallback = (level) -> {
            JSObject ev = new JSObject();
            ev.put("level", level);
            notifyListeners("recordingAmplitude", ev);
        };
    }

    @PluginMethod
    public void startRecording(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermCallback");
            return;
        }
        maybeRequestNotificationsThenStart(call);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void micPermCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            maybeRequestNotificationsThenStart(call);
        } else {
            call.reject("Permissão de microfone negada.");
        }
    }

    private void maybeRequestNotificationsThenStart(PluginCall call) {
        // Android 13+ requires runtime permission to POST the persistent notification.
        if (Build.VERSION.SDK_INT >= 33
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notifPermCallback");
        } else {
            doStart(call);
        }
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void notifPermCallback(PluginCall call) {
        // Proceed even if notifications were denied: recording still works,
        // the tray notification simply may not be shown.
        doStart(call);
    }

    private void doStart(PluginCall call) {
        if (RecordingState.recording) {
            call.reject("Já existe uma gravação em andamento.");
            return;
        }
        RecordingState.error = null;
        Intent intent = new Intent(getContext(), RecordingService.class)
                .setAction(RecordingService.ACTION_START);
        ContextCompat.startForegroundService(getContext(), intent);

        boolean ok = waitFor(() -> RecordingState.recording || RecordingState.error != null, 5000);
        if (!ok) {
            call.reject("Tempo esgotado ao iniciar o serviço de gravação.");
            return;
        }
        if (RecordingState.error != null) {
            String err = RecordingState.error;
            RecordingState.error = null;
            call.reject("Falha ao iniciar: " + err);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("status", "recording");
        call.resolve(ret);
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        long duration = RecordingState.durationMs();

        if (!RecordingState.recording) {
            // Already stopped (e.g. via the notification action) — return segments.
            if (!RecordingState.segments.isEmpty()) {
                resolveWithSegments(call, duration);
            } else {
                call.reject("Nenhuma gravação em andamento.");
            }
            return;
        }

        Intent intent = new Intent(getContext(), RecordingService.class)
                .setAction(RecordingService.ACTION_STOP);
        ContextCompat.startForegroundService(getContext(), intent);

        boolean ok = waitFor(
                () -> !RecordingState.recording && !RecordingState.segments.isEmpty(), 5000);
        if (ok) {
            resolveWithSegments(call, duration);
        } else {
            call.reject("Tempo esgotado ao finalizar a gravação.");
        }
    }

    @PluginMethod
    public void getSegments(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("segments", segmentsArray());
        call.resolve(ret);
    }

    @PluginMethod
    public void getRecordingStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("recording", RecordingState.recording);
        ret.put("durationMs", RecordingState.durationMs());
        ret.put("path", RecordingState.currentPath);
        call.resolve(ret);
    }

    @PluginMethod
    public void getLastRecordingFile(PluginCall call) {
        String path = RecordingState.lastPath;
        JSObject ret = new JSObject();
        ret.put("path", path);
        ret.put("uri", path != null ? "file://" + path : null);
        call.resolve(ret);
    }

    // --- helpers ------------------------------------------------------------
    private JSArray segmentsArray() {
        JSArray arr = new JSArray();
        List<String> segs = RecordingState.segments;
        for (int i = 0; i < segs.size(); i++) {
            String p = segs.get(i);
            JSObject o = new JSObject();
            o.put("path", p);
            o.put("uri", p != null ? "file://" + p : null);
            o.put("index", i);
            arr.put(o);
        }
        return arr;
    }

    private void resolveWithSegments(PluginCall call, long durationMs) {
        JSObject ret = new JSObject();
        ret.put("segments", segmentsArray());
        ret.put("mimeType", "audio/mp4");
        ret.put("durationMs", durationMs);
        call.resolve(ret);
    }

    private interface Condition {
        boolean ok();
    }

    private boolean waitFor(Condition c, long timeoutMs) {
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            if (c.ok()) return true;
            try {
                Thread.sleep(50);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return c.ok();
            }
        }
        return c.ok();
    }
}
