import { initAnalytics, bindDownloadLinks, trackEvent, submitNewsletter, detectPlatform } from './analytics.js';

initAnalytics({ source: 'landing' });
bindDownloadLinks();
trackEvent('landing_ready', { path: location.pathname });

const guide = document.querySelector('#guide');
if (guide && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    trackEvent('guide_view', { section: 'how_to_use' });
    observer.disconnect();
  }, { threshold: 0.35 });
  observer.observe(guide);
}

const updatesForm = document.querySelector('#updates-form');
if (updatesForm) {
  const status = document.querySelector('#updates-status');
  const button = updatesForm.querySelector('button[type="submit"]');
  updatesForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = '';
    try {
      await submitNewsletter(updatesForm.email.value, { source: 'landing', platform: detectPlatform() });
      updatesForm.reset();
      status.textContent = 'You are on the list. We will email you when the apps ship.';
    } catch (error) {
      status.textContent = error.message || 'Could not save your email. Please try again.';
    } finally {
      button.disabled = false;
    }
  });
}
