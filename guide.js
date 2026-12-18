import { initAnalytics, bindDownloadLinks, trackEvent } from './analytics.js';

initAnalytics({ source: 'guide' });
bindDownloadLinks();

// Theme: the inline script in each page already set data-theme before first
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
    trackEvent('theme_change', { theme: next, source: 'guide' });
  });
}
