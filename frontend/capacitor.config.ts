import type { CapacitorConfig } from '@capacitor/cli';

// SECURITY: no API keys of any kind belong in this file. The Gemini key lives
// only in the backend .env. This config ships inside the APK and is readable.
const config: CapacitorConfig = {
  appId: 'com.cognitiveclarity.app',
  appName: 'Dote-anote',
  webDir: 'dist',
  // For on-device live reload during development you may temporarily set:
  //   server: { url: 'http://<YOUR-LAN-IP>:5173', cleartext: true }
  // Leave it unset for release builds so the bundled assets are used.
  android: {
    // Allow http:// calls to the local backend during development.
    // REMOVE / set to false for production (use https).
    allowMixedContent: true,
  },
};

export default config;
