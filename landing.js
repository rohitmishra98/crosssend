import { initAnalytics, bindDownloadLinks, trackEvent } from './analytics.js';

initAnalytics({ source: 'landing' }).then(() => {
  bindDownloadLinks();
  trackEvent('landing_ready', { path: location.pathname });
});
