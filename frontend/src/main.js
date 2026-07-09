import './styles.css';
import { defineRoutes, startRouter } from './router.js';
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
