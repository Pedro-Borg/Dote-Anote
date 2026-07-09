package com.cognitiveclarity.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.cognitiveclarity.app.recording.RecordingPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register the custom native recording plugin BEFORE the bridge starts.
        registerPlugin(RecordingPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
