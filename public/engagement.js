import { initAnalytics, trackEvent, submitNewsletter, submitFeedback } from './analytics.js';

const NEWSLETTER_KEY = 'crosssend-newsletter-done';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function modalShell(title, bodyHtml) {
  const root = document.createElement('div');
  root.className = 'modal-overlay';
  root.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <button type="button" class="modal-close ghost" aria-label="Close">×</button>
      <h2 id="modal-title">${esc(title)}</h2>
      ${bodyHtml}
    </div>
  `;
  document.body.appendChild(root);
  const close = () => root.remove();
  root.querySelector('.modal-close').addEventListener('click', close);
  root.addEventListener('click', (event) => {
    if (event.target === root) close();
  });
  return { root, close };
}

function openFeedback(role) {
  trackEvent('feedback_open', { role });
  const { root, close } = modalShell('Feedback', `
    <form id="feedback-form" class="modal-form">
      <label>Email <span class="quiet">(optional)</span>
        <input type="email" name="email" autocomplete="email" maxlength="120">
      </label>
      <label>Message
        <textarea name="message" rows="4" required maxlength="5000" placeholder="What worked? What should we fix?"></textarea>
      </label>
      <p id="feedback-error" class="banner"></p>
      <button class="solid" type="submit">Send feedback</button>
    </form>
  `);
  root.querySelector('#feedback-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const error = root.querySelector('#feedback-error');
    error.textContent = '';
    try {
      await submitFeedback({
        email: form.email.value,
        message: form.message.value,
        meta: { source: 'app', role },
      });
      trackEvent('feedback_sent', { role });
      close();
    } catch (err) {
      error.textContent = err.message || 'Could not send.';
    }
  });
}

function openNewsletter(role) {
  trackEvent('newsletter_open', { role });
  const { root, close } = modalShell('Get CrossSend updates', `
    <p class="quiet">New apps for iPhone and Android. No spam.</p>
    <form id="newsletter-form" class="modal-form">
      <label>Email
        <input type="email" name="email" required autocomplete="email" maxlength="120" placeholder="you@email.com">
      </label>
      <p id="newsletter-error" class="banner"></p>
      <button class="solid" type="submit">Subscribe</button>
      <button type="button" class="ghost modal-skip">Not now</button>
    </form>
  `);
  root.querySelector('.modal-skip').addEventListener('click', () => {
    try { localStorage.setItem(NEWSLETTER_KEY, 'skip'); } catch { /* ignore */ }
    trackEvent('newsletter_dismiss', { role });
    close();
  });
  root.querySelector('#newsletter-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const error = root.querySelector('#newsletter-error');
    error.textContent = '';
    try {
      await submitNewsletter(form.email.value, { source: 'app', platform: role });
      try { localStorage.setItem(NEWSLETTER_KEY, 'done'); } catch { /* ignore */ }
      close();
    } catch (err) {
      error.textContent = err.message || 'Could not subscribe.';
    }
  });
}

export async function mountEngagement(role) {
  await initAnalytics({ source: 'app', role });
  trackEvent('app_open', { role });

  const bar = document.createElement('div');
  bar.className = 'engage-bar';
  bar.innerHTML = `
    <button type="button" class="ghost" id="open-feedback">Feedback</button>
    <button type="button" class="ghost" id="open-newsletter">Updates</button>
  `;
  document.body.appendChild(bar);
  bar.querySelector('#open-feedback').addEventListener('click', () => openFeedback(role));
  bar.querySelector('#open-newsletter').addEventListener('click', () => openNewsletter(role));

  let seen = '';
  try { seen = localStorage.getItem(NEWSLETTER_KEY) || ''; } catch { /* ignore */ }
  if (!seen) {
    window.setTimeout(() => openNewsletter(role), 8000);
  }
}
