import './styles.css';
import { defineRoutes, startRouter, navigate } from './router.js';
import { isNative } from './config.js';
import * as dashboard from './views/dashboard.js';
import * as recording from './views/recording.js';
import * as detail from './views/detail.js';
import * as settings from './views/settings.js';
import * as about from './views/about.js';

defineRoutes([
  { pattern: /^#\/meeting\/([^/]+)$/, view: detail },
  { pattern: /^#\/rec$/, view: recording },
  { pattern: /^#\/settings$/, view: settings },
  { pattern: /^#\/about$/, view: about },
  { pattern: /^#\/?$/, view: dashboard },
]);

startRouter();

// Android hardware back: navigate within the app instead of leaving it.
// Only exit when already on the Home screen.
if (isNative) {
  import('@capacitor/app').then(({ App }) => {
    App.addListener('backButton', () => {
      const hash = location.hash || '#/';
      const atHome = hash === '#/' || hash === '#' || hash === '';
      if (atHome) { App.exitApp(); return; }
      if (window.history.length > 1) window.history.back();
      else navigate('#/');
    });
  }).catch(() => { /* plugin optional */ });
}
