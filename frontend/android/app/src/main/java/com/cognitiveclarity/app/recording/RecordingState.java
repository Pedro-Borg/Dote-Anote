package com.cognitiveclarity.app.recording;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Process-wide recording state shared between the Foreground Service (writer)
 * and the Capacitor plugin (reader). Fields are volatile because they are
 * touched from the service thread and the plugin's background call thread.
 *
 * Long recordings are split into fixed-length SEGMENTS (see RecordingService).
 * Each finished segment is a small, self-contained .m4a that can be transcribed
 * on its own — this keeps memory flat and avoids the model's per-request output
 * limit on very long audio. The service reports each finished segment through
 * {@link #segmentCallback} so the JS layer can transcribe it live, and also
 * accumulates every segment path in {@link #segments} for reconciliation.
 */
public final class RecordingState {
    public static volatile boolean recording = false;
    public static volatile long startedAt = 0L;        // System.currentTimeMillis()
    public static volatile String currentPath = null;  // segment being written now
    public static volatile String lastPath = null;     // last completed segment
    public static volatile String error = null;

    /** Every completed segment path, in order, for the current/last session. */
    public static final List<String> segments = new CopyOnWriteArrayList<>();

    /** Set by the plugin; invoked by the service each time a segment finalizes. */
    public static volatile SegmentCallback segmentCallback;

    public interface SegmentCallback {
        void onSegment(String path, int index, boolean last);
    }

    /** Set by the plugin; invoked periodically with the live mic level (0..1). */
    public static volatile AmplitudeCallback amplitudeCallback;

    public interface AmplitudeCallback {
        void onAmplitude(double level);
    }

    private RecordingState() {}

    public static long durationMs() {
        return (recording && startedAt > 0) ? (System.currentTimeMillis() - startedAt) : 0L;
    }

    /** Reset per-session state at the start of a new recording. */
    public static void resetForNewSession() {
        segments.clear();
        lastPath = null;
        currentPath = null;
        error = null;
        startedAt = 0L;
    }

    /** Record a finished segment and notify the listener (if any). */
    public static void reportSegment(String path, int index, boolean last) {
        if (path != null) {
            segments.add(path);
            lastPath = path;
        }
        SegmentCallback cb = segmentCallback;
        if (cb != null) {
            try { cb.onSegment(path, index, last); } catch (Exception ignore) { /* JS bridge best-effort */ }
        }
    }
}
