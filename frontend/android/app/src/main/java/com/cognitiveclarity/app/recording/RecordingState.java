package com.cognitiveclarity.app.recording;

/**
 * Process-wide recording state shared between the Foreground Service (writer)
 * and the Capacitor plugin (reader). Fields are volatile because they are
 * touched from the service thread and the plugin's background call thread.
 */
public final class RecordingState {
    public static volatile boolean recording = false;
    public static volatile long startedAt = 0L;        // System.currentTimeMillis()
    public static volatile String currentPath = null;  // file being written now
    public static volatile String lastPath = null;     // last completed file
    public static volatile String error = null;

    private RecordingState() {}

    public static long durationMs() {
        return (recording && startedAt > 0) ? (System.currentTimeMillis() - startedAt) : 0L;
    }
}
