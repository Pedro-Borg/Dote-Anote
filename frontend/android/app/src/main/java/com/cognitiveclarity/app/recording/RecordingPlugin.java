package com.cognitiveclarity.app.recording;

import android.Manifest;
import android.content.Intent;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Capacitor bridge for the native Foreground Service recorder.
 *
 * JS API (see frontend/src/recorder/native-recorder.js):
 *   startRecording()       -> { status }
 *   stopRecording()        -> { path, uri, mimeType, durationMs }
 *   getRecordingStatus()   -> { recording, durationMs, path }
 *   getLastRecordingFile() -> { path, uri }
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

    @PluginMethod
    public void startRecording(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermCallback");
            return;
        }
        maybeRequestNotificationsThenStart(call);
    }

    @PermissionCallback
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

    @PermissionCallback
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
            // Already stopped (e.g. via the notification action) — return last file.
            if (RecordingState.lastPath != null) {
                resolveWithFile(call, RecordingState.lastPath, duration);
            } else {
                call.reject("Nenhuma gravação em andamento.");
            }
            return;
        }

        Intent intent = new Intent(getContext(), RecordingService.class)
                .setAction(RecordingService.ACTION_STOP);
        ContextCompat.startForegroundService(getContext(), intent);

        boolean ok = waitFor(
                () -> !RecordingState.recording && RecordingState.lastPath != null, 5000);
        if (ok) {
            resolveWithFile(call, RecordingState.lastPath, duration);
        } else {
            call.reject("Tempo esgotado ao finalizar a gravação.");
        }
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
    private void resolveWithFile(PluginCall call, String path, long durationMs) {
        JSObject ret = new JSObject();
        ret.put("path", path);
        ret.put("uri", "file://" + path);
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
