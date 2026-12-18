import { firebaseConfig, gtmContainerId, downloadUrls } from './analytics-config.js';

let gaReady = false;
let firestorePromise = null;

function configured() {
  return Boolean(firebaseConfig?.projectId && firebaseConfig?.appId);
}

export function getDownloadUrls() {
  return downloadUrls;
}

function ensureGtag() {
  window.dataLayer = window.dataLayer || [];
  if (!window.gtag) {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
  }
  return window.gtag;
}

function loadGtag() {
  const id = firebaseConfig?.measurementId;
  if (!id || typeof document === 'undefined') return;
  ensureGtag();
  if (!document.querySelector('script[data-crosssend-gtag]')) {
    const script = document.createElement('script');
    script.async = true;
    script.dataset.crosssendGtag = id;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(script);
  }
  window.gtag('js', new Date());
  // GA4 sends page_view once here. Do not also log a manual page_view event.
  window.gtag('config', id, { send_page_view: true });
}

export function initAnalytics(context = {}) {
  if (gaReady) return;
  gaReady = true;
  if (gtmContainerId) injectGtm(gtmContainerId);
  loadGtag();
  if (context?.source) {
    ensureGtag()('set', 'user_properties', {
      crosssend_source: context.source,
      ...(context.role ? { crosssend_role: context.role } : {}),
    });
  }
}

export function trackEvent(name, params = {}) {
  if (!firebaseConfig?.measurementId) return;
  ensureGtag()('event', name, params);
}

async function loadFirestore() {
  const [{ initializeApp, getApps, getApp }, firestore] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js'),
  ]);
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  return {
    db: firestore.getFirestore(app),
    collection: firestore.collection,
    addDoc: firestore.addDoc,
    serverTimestamp: firestore.serverTimestamp,
  };
}

function getFirestoreKit() {
  if (!configured()) return Promise.resolve(null);
  if (!firestorePromise) {
    firestorePromise = loadFirestore().catch((error) => {
      firestorePromise = null;
      throw error;
    });
  }
  return firestorePromise;
}

export async function submitNewsletter(email, meta = {}) {
  const trimmed = String(email || '').trim();
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new Error('Enter a valid email.');
  }
  const kit = await getFirestoreKit().catch(() => null);
  if (!kit) {
    throw new Error('Could not save your email right now. Check your connection and try again.');
  }
  try {
    await kit.addDoc(kit.collection(kit.db, 'newsletter_subscribers'), {
      email: trimmed,
      source: meta.source || 'unknown',
      platform: meta.platform || navigator.platform || '',
      createdAt: kit.serverTimestamp(),
    });
  } catch {
    throw new Error('Could not save your email right now. Please try again.');
  }
  trackEvent('newsletter_signup', { source: meta.source || 'unknown', platform: meta.platform || '' });
  return { ok: true, stored: true };
}

export async function submitFeedback({ email, message, meta = {} }) {
  const text = String(message || '').trim();
  if (!text) throw new Error('Tell us what you think.');
  const kit = await getFirestoreKit().catch(() => null);
  if (!kit) {
    throw new Error('Could not send feedback right now. Check your connection and try again.');
  }
  try {
    await kit.addDoc(kit.collection(kit.db, 'feedback'), {
      email: String(email || '').trim(),
      message: text.slice(0, 5000),
      source: meta.source || 'unknown',
      role: meta.role || '',
      page: location.pathname,
      createdAt: kit.serverTimestamp(),
    });
  } catch {
    throw new Error('Could not send feedback right now. Please try again.');
  }
  trackEvent('feedback_submit', { source: meta.source || 'unknown', role: meta.role || '' });
  return { ok: true, stored: true };
}

function injectGtm(id) {
  if (document.getElementById('gtm-script')) return;
  const script = document.createElement('script');
  script.id = 'gtm-script';
  script.textContent = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${id}');`;
  document.head.appendChild(script);
}

export function detectPlatform() {
  const ua = navigator.userAgent;
  if (/Win(dows|32|64|16)|Windows NT/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua) && !/iPhone|iPad|iPod/i.test(ua)) return 'mac';
  return 'other';
}

export function bindDownloadLinks(root = document) {
  const urls = getDownloadUrls();
  const trackDownload = (kind, source, href) => {
    trackEvent('download_click', {
      platform: kind,
      source,
      file_name: kind === 'mac' ? urls.macFileName : kind === 'windows' ? urls.windowsFileName : '',
      link_url: href,
      transport_type: 'beacon',
    });
  };
  root.querySelectorAll('[data-download]').forEach((link) => {
    const kind = link.dataset.download;
    if (kind === 'mac') {
      link.href = urls.mac;
      link.setAttribute('download', urls.macFileName);
    }
    if (kind === 'windows') {
      link.href = urls.windows;
      link.setAttribute('download', urls.windowsFileName);
    }
    const source = link.dataset.source || (link.closest('.platforms') ? 'hero' : 'inline');
    link.addEventListener('click', () => trackDownload(kind, source, link.href));
  });
  const nav = root.querySelector('#nav-download');
  if (nav) {
    const platform = detectPlatform();
    const kind = platform === 'mac' ? 'mac' : platform === 'windows' ? 'windows' : '';
    if (kind) {
      nav.href = urls[kind];
      nav.setAttribute('download', kind === 'mac' ? urls.macFileName : urls.windowsFileName);
      nav.textContent = kind === 'mac' ? 'Download for Mac' : 'Download for Windows';
    } else {
      nav.href = '#download';
      nav.removeAttribute('download');
      nav.textContent = 'Download';
    }
    nav.addEventListener('click', () => {
      if (nav.getAttribute('href')?.startsWith('#')) return;
      trackDownload(kind || 'nav', 'nav', nav.href);
    });
  }
}
