import { firebaseConfig, gtmContainerId } from './analytics-config.js';

let analytics = null;
let db = null;
let ready = false;

function configured() {
  return Boolean(firebaseConfig?.projectId && firebaseConfig?.appId);
}

export async function initAnalytics(context = {}) {
  if (ready) return;
  if (gtmContainerId) injectGtm(gtmContainerId);
  if (!configured()) return;
  const { initializeApp } = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js');
  const { getAnalytics, logEvent, isSupported } = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-analytics.js');
  const { getFirestore } = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js');
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app);
  if (await isSupported()) {
    analytics = getAnalytics(app);
    logEvent(analytics, 'page_view', { page_location: location.href, ...context });
  }
  ready = true;
}

export function trackEvent(name, params = {}) {
  if (!analytics) return;
  import('https://www.gstatic.com/firebasejs/11.6.0/firebase-analytics.js').then(({ logEvent }) => {
    logEvent(analytics, name, params);
  });
}

export async function submitNewsletter(email, meta = {}) {
  const trimmed = String(email || '').trim();
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new Error('Enter a valid email.');
  }
  trackEvent('newsletter_signup', { source: meta.source || 'unknown' });
  if (!db) return { ok: true, stored: false };
  const { collection, addDoc, serverTimestamp } = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js');
  await addDoc(collection(db, 'newsletter_subscribers'), {
    email: trimmed,
    source: meta.source || 'unknown',
    platform: meta.platform || navigator.platform || '',
    createdAt: serverTimestamp(),
  });
  return { ok: true, stored: true };
}

export async function submitFeedback({ email, message, meta = {} }) {
  const text = String(message || '').trim();
  if (!text) throw new Error('Tell us what you think.');
  trackEvent('feedback_submit', { source: meta.source || 'unknown', role: meta.role || '' });
  if (!db) return { ok: true, stored: false };
  const { collection, addDoc, serverTimestamp } = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js');
  await addDoc(collection(db, 'feedback'), {
    email: String(email || '').trim(),
    message: text.slice(0, 5000),
    source: meta.source || 'unknown',
    role: meta.role || '',
    page: location.pathname,
    createdAt: serverTimestamp(),
  });
  return { ok: true, stored: true };
}

function injectGtm(id) {
  if (document.getElementById('gtm-script')) return;
  const script = document.createElement('script');
  script.id = 'gtm-script';
  script.textContent = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${id}');`;
  document.head.appendChild(script);
}
