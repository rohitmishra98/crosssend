import { initAnalytics, bindDownloadLinks, trackEvent, submitNewsletter, detectPlatform } from './analytics.js';

initAnalytics({ source: 'landing' });
bindDownloadLinks();
trackEvent('landing_ready', { path: location.pathname });

// Theme: the inline script in index.html already set data-theme before first
// paint (saved choice, else system preference). Keep the toggle + meta in sync.
function syncThemeToggle() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const toggle = document.querySelector('#theme-toggle');
  if (toggle) {
    toggle.textContent = dark ? 'Light' : 'Dark';
    toggle.setAttribute('aria-pressed', String(dark));
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#0e1513' : '#084e4a';
}
syncThemeToggle();
const themeToggle = document.querySelector('#theme-toggle');
if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('crosssend-theme', next); } catch { /* private mode */ }
    syncThemeToggle();
    trackEvent('theme_change', { theme: next, source: 'landing' });
  });
}

const guide = document.querySelector('#guide');
if (guide && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    trackEvent('guide_view', { section: 'how_to_use' });
    observer.disconnect();
  }, { threshold: 0.35 });
  observer.observe(guide);
}

const troubleshooting = document.querySelector('#troubleshooting');
if (troubleshooting && 'IntersectionObserver' in window) {
  const tsObserver = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    trackEvent('troubleshooting_view', { section: 'troubleshooting' });
    tsObserver.disconnect();
  }, { threshold: 0.35 });
  tsObserver.observe(troubleshooting);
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
