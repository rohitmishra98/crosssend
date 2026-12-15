import { mountEngagement } from './engagement.js';
import { trackEvent } from './analytics.js';

const app = document.querySelector('#app');
const notes = new Map();
let staged = [];
let inbox = [];
let lastPeers = [];
let peerKey = '';
let inboxKey = '';
let pollTimer = 0;
let phoneUrl = '';
let codeTouched = false;
let transferLock = false;
let activeTransfer = null;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() || '').join('') || '?';
}

function guessPhoneName() {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return 'iPhone';
  if (/iPad/.test(agent)) return 'iPad';
  if (/Android/.test(agent)) return 'Android';
  return 'Phone';
}

function phonePlatform() {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(agent)) return 'ios';
  if (/Android/.test(agent)) return 'android';
  return 'other';
}

const THEME_KEY = 'crosssend-theme';

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = next === 'dark' ? '#0e1513' : '#084e4a';
  document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    button.textContent = next === 'dark' ? 'Light' : 'Dark';
    button.setAttribute('aria-pressed', String(next === 'dark'));
  });
}

function themeToggleHtml() {
  const dark = document.documentElement.dataset.theme === 'dark';
  return `<button class="theme-toggle ghost" type="button" data-theme-toggle aria-pressed="${dark}">${dark ? 'Light' : 'Dark'}</button>`;
}

function bindThemeToggles() {
  document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    button.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
      applyTheme(next);
      trackEvent('theme_change', { theme: next, source: 'app' });
    });
  });
}

async function boot() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const session = await fetch('/api/session').then((response) => response.json());
  mountEngagement(session.role);
  if (session.role === 'host') startHost(session);
  else startGuest(session);
}

function joinHelp(session) {
  const others = (session.addresses || []).filter((url) => url !== session.phoneUrl);
  const lines = [];
  if (others.length) lines.push(`If the join link does not open, try: ${others.join(' or ')}`);
  if (session.platform === 'win32') lines.push('Still blocked? Allow CrossSend in Windows Firewall and use a Private Wi-Fi network.');
  return lines.join(' ');
}

function updateJoinPanel(session) {
  const url = document.querySelector('#phone-url');
  const qr = document.querySelector('#qr');
  const help = document.querySelector('#net-help');
  if (url) url.textContent = session.phoneUrl;
  if (qr && session.qr) {
    qr.src = session.qr;
    qr.hidden = false;
  }
  if (help) {
    help.textContent = joinHelp(session);
    help.hidden = !help.textContent;
  }
}

function startHost(session) {
  phoneUrl = session.phoneUrl;
  const helpText = joinHelp(session);
  app.innerHTML = `
    <header class="top">
      <p class="mark">CrossSend</p>
      <span class="top-actions">
        <label class="name-pill">You
          <input id="name" type="text" maxlength="40" value="${esc(session.me.name)}" aria-label="Your name">
        </label>
        ${themeToggleHtml()}
      </span>
    </header>
    <p id="next" class="next">Same Wi-Fi. Show the code below and scan it on your phone.</p>
    <div id="meter" class="meter" hidden><span id="meter-bar"></span></div>
    <button id="cancel-send" class="ghost" type="button" hidden>Cancel</button>
    <div id="peers" class="devices"></div>
    <div id="tray"></div>
    <div class="dock">
      <button id="show-code" class="solid" type="button">Show join code</button>
      <button id="show-add" class="ghost" type="button">Add a computer</button>
      <button id="stop-sharing" class="ghost danger" type="button">Stop sharing</button>
    </div>
    <div id="code-panel" class="panel join-panel">
      <h2 class="panel-title">Join from your phone</h2>
      <ol class="steps">
        <li><span>1</span><p>Keep your phone on the same Wi-Fi.</p></li>
        <li><span>2</span><p>Scan this code or type the link below.</p></li>
        <li><span>3</span><p>On the phone choose <strong>Send a file</strong> or <strong>Receive a file</strong>.</p></li>
        <li><span>4</span><p>Tap a device, pick a file, and they tap <strong>Accept</strong>.</p></li>
      </ol>
      ${session.qr ? `<img class="qr" id="qr" alt="" src="${session.qr}">` : '<img class="qr" id="qr" alt="" hidden>'}
      <code id="phone-url">${esc(session.phoneUrl)}</code>
      <p class="quiet qr-hint">On iPhone use Camera. On Android use Chrome or Camera.</p>
      <p id="net-help" class="quiet"${helpText ? '' : ' hidden'}>${esc(helpText)}</p>
    </div>
    <form id="add" class="add-row panel" hidden>
      <input id="address" type="text" placeholder="192.168.1.20" autocomplete="off" aria-label="Computer address">
      <button class="solid" type="submit">Add</button>
      <p id="add-error" class="banner"></p>
    </form>
    <p id="history-label" class="quiet" hidden>On this device</p>
    <ul id="history" class="recent"></ul>
    <div id="sheet"></div>
  `;

  document.querySelector('#show-code').addEventListener('click', () => {
    codeTouched = true;
    document.querySelector('#code-panel').hidden = false;
  });
  document.querySelector('#cancel-send').addEventListener('click', () => activeTransfer?.abort());
  bindThemeToggles();

  let hostEvents = null;
  let stopArmed = false;
  let stopTimer = 0;
  const stopButton = document.querySelector('#stop-sharing');
  function resetStop() {
    stopArmed = false;
    clearTimeout(stopTimer);
    stopButton.classList.remove('armed');
    stopButton.textContent = 'Stop sharing';
    stopButton.disabled = false;
  }
  function showStopped() {
    clearInterval(pollTimer);
    hostEvents?.close();
    app.innerHTML = `
      <header class="top">
        <p class="mark">CrossSend</p>
        ${themeToggleHtml()}
      </header>
      <div class="panel stopped">
        <h2 class="panel-title">Sharing stopped</h2>
        <p>CrossSend is closed on this computer and its port is free. Phones can no longer join this session.</p>
        <p class="quiet">You can close this browser tab.</p>
      </div>
    `;
    bindThemeToggles();
    // Browsers only let a script close a tab it opened; when that is not
    // allowed, the message above tells the user to close the tab themselves.
    setTimeout(() => { try { window.close(); } catch { /* keep the stopped screen */ } }, 350);
  }
  stopButton.addEventListener('click', async () => {
    if (stopButton.disabled) return;
    if (transferLock) {
      const next = document.querySelector('#next');
      if (next) { next.className = 'next wait'; next.textContent = 'Cancel the send first, then stop sharing.'; }
      return;
    }
    if (!stopArmed) {
      stopArmed = true;
      stopButton.classList.add('armed');
      stopButton.textContent = 'Tap again to stop sharing';
      stopTimer = setTimeout(resetStop, 4000);
      const next = document.querySelector('#next');
      if (next) { next.className = 'next wait'; next.textContent = 'Stopping closes CrossSend here and frees its port. Phones will be disconnected.'; }
      return;
    }
    clearTimeout(stopTimer);
    stopButton.disabled = true;
    stopButton.textContent = 'Stopping…';
    try {
      const response = await fetch('/api/shutdown', { method: 'POST' });
      if (!response.ok) throw new Error('Could not stop sharing.');
      trackEvent('sharing_stopped', { role: 'host' });
      showStopped();
    } catch {
      resetStop();
      const next = document.querySelector('#next');
      if (next) { next.className = 'next wait'; next.textContent = 'Could not stop sharing. Try again.'; }
    }
  });

  renderHistory();
  document.querySelector('#show-add').addEventListener('click', () => {
    const form = document.querySelector('#add');
    form.hidden = !form.hidden;
  });

  const nameInput = document.querySelector('#name');
  let nameTimer = 0;
  nameInput.addEventListener('input', () => {
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => {
      fetch('/api/name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nameInput.value }),
      });
    }, 400);
  });

  document.querySelector('#add').addEventListener('submit', async (event) => {
    event.preventDefault();
    const address = document.querySelector('#address').value.trim();
    const error = document.querySelector('#add-error');
    error.textContent = '';
    const response = await fetch('/api/peers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
    });
    const body = await response.json();
    if (!response.ok) error.textContent = body.error || 'Could not add that computer.';
    else document.querySelector('#address').value = '';
  });

  const peers = document.querySelector('#peers');
  peers.addEventListener('click', (event) => {
    const button = event.target.closest('.device');
    if (!button || transferLock) return;
    chooseDevice(button.dataset.id);
  });
  peers.addEventListener('dragover', (event) => {
    const button = event.target.closest('.device');
    if (!button) return;
    event.preventDefault();
    button.classList.add('hot');
  });
  peers.addEventListener('dragleave', (event) => {
    event.target.closest('.device')?.classList.remove('hot');
  });
  peers.addEventListener('drop', (event) => {
    const button = event.target.closest('.device');
    if (!button || transferLock) return;
    event.preventDefault();
    button.classList.remove('hot');
    const files = [...event.dataTransfer.files];
    sendTo(button.dataset.id, files);
  });

  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => {
    if (event.target.closest('.device') || transferLock) return;
    event.preventDefault();
    stageFiles([...event.dataTransfer.files]);
  });

  const events = hostEvents = new EventSource('/api/events');
  events.addEventListener('inbox', (event) => {
    inbox = JSON.parse(event.data).filter((offer) => offer.direction === 'in');
    renderInbox();
  });
  events.addEventListener('offer', (event) => {
    const offer = JSON.parse(event.data).offer;
    if (offer.direction !== 'in') return;
    inbox = inbox.filter((item) => item.id !== offer.id);
    if (['pending', 'accepted', 'receiving'].includes(offer.status)) inbox.push(offer);
    renderInbox();
  });

  pollHost();
  pollTimer = setInterval(pollHost, 1500);
}

async function pollHost() {
  const response = await fetch('/api/state');
  if (!response.ok) return;
  const state = await response.json();
  if (state.phoneUrl && state.phoneUrl !== phoneUrl) {
    phoneUrl = state.phoneUrl;
    const session = await fetch('/api/session').then((item) => item.json());
    updateJoinPanel(session);
  }
  renderPeers(state.peers);
  absorbHistory(state.recent);
  const live = new Map(inbox.map((offer) => [offer.id, offer]));
  for (const offer of state.inbox) live.set(offer.id, offer);
  inbox = [...live.values()].filter((offer) => ['pending', 'accepted', 'receiving'].includes(offer.status));
  renderInbox();
  if (transferLock) return;
  const next = document.querySelector('#next');
  const waiting = [...notes.values()].find((item) => /Waiting|Sending/.test(item));
  if (waiting) {
    next.className = 'next wait';
    next.textContent = waiting;
  } else if (lastPeers.length) {
    next.className = 'next';
    next.textContent = 'Same Wi-Fi. Tap a person. They accept, then the file moves.';
    if (!codeTouched) document.querySelector('#code-panel').hidden = true;
  } else {
    next.className = 'next';
    next.textContent = 'Same Wi-Fi. Show the code below and scan it on your phone.';
  }
}

function renderPeers(peers) {
  lastPeers = peers;
  const root = document.querySelector('#peers');
  const key = `${transferLock ? '1' : '0'}|${peers.map((peer) => `${peer.id}:${peer.name}:${notes.get(peer.id) || ''}`).join('|')}`;
  if (key === peerKey) return;
  peerKey = key;
  if (!peers.length) {
    root.innerHTML = '<p class="empty">Nobody else is here yet.</p>';
    return;
  }
  root.innerHTML = peers.map((peer) => `
    <button class="device" type="button" data-id="${esc(peer.id)}" ${transferLock ? 'disabled' : ''}>
      <span class="avatar">${esc(initials(peer.name))}</span>
      <span class="device-name">${esc(peer.name)}</span>
      <span class="device-kind">${peer.kind === 'guest' ? 'Phone' : 'Computer'}</span>
      <span class="device-note">${esc(notes.get(peer.id) || (transferLock ? 'Please wait' : 'Tap to send'))}</span>
    </button>
  `).join('');
}

function renderHistory() {
  const root = document.querySelector('#history');
  if (!root) return;
  const items = loadHistory();
  const label = document.querySelector('#history-label');
  if (label) label.hidden = !items.length;
  if (!items.length) {
    root.innerHTML = '';
    return;
  }
  root.innerHTML = items.map((item) => {
    const detail = [item.who, item.size ? formatBytes(item.size) : '', when(item.at)].filter(Boolean).join(' · ');
    return `<li>${item.direction === 'sent' ? 'Sent' : 'Received'} ${esc(item.name)} <span class="quiet">${esc(detail)}</span></li>`;
  }).join('');
}

function loadHistory() {
  try {
    const items = JSON.parse(localStorage.getItem('ferry-history') || '[]');
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function rememberTransfer(entry) {
  const items = loadHistory();
  if (entry.offerId && items.some((item) => item.offerId === entry.offerId)) return;
  items.unshift({ ...entry, at: Date.now() });
  try {
    localStorage.setItem('ferry-history', JSON.stringify(items.slice(0, 40)));
  } catch {
    return;
  }
  renderHistory();
}

function absorbHistory(recent) {
  for (const offer of [...(recent || [])].reverse()) {
    rememberTransfer({
      offerId: offer.id,
      direction: 'received',
      name: offer.fileName,
      who: offer.fromName,
      size: offer.size,
    });
  }
  renderHistory();
}

function when(at) {
  return new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function beginTransfer() {
  const controller = new AbortController();
  let upload = null;
  activeTransfer = {
    signal: controller.signal,
    abort() {
      controller.abort();
      if (upload) upload.abort();
    },
    setUpload(promise) {
      upload = promise;
      if (controller.signal.aborted) promise.abort();
    },
  };
  const cancel = document.querySelector('#cancel-send');
  if (cancel) cancel.hidden = false;
  return activeTransfer;
}

function endTransfer() {
  activeTransfer = null;
  const cancel = document.querySelector('#cancel-send');
  if (cancel) cancel.hidden = true;
}

function stopped(error) {
  return error?.name === 'AbortError' || error?.code === 'cancelled';
}

function renderTray() {
  const tray = document.querySelector('#tray');
  if (!staged.length) {
    tray.innerHTML = '';
    return;
  }
  const label = staged.length === 1 ? staged[0].name : `${staged.length} files`;
  tray.innerHTML = `
    <div class="tray">
      <span>${esc(label)}. Tap who gets it.</span>
      <button class="text-button" id="clear-tray" type="button">Clear</button>
    </div>
  `;
  document.querySelector('#clear-tray').addEventListener('click', () => {
    staged = [];
    renderTray();
  });
}

function stageFiles(files) {
  staged = files.filter((file) => file && file.size >= 0);
  renderTray();
}

async function chooseDevice(peerId) {
  if (transferLock) return;
  if (staged.length) {
    const files = staged;
    staged = [];
    renderTray();
    await sendTo(peerId, files);
    return;
  }
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.addEventListener('change', () => sendTo(peerId, [...picker.files]));
  picker.click();
}

function note(peerId, text) {
  notes.set(peerId, text);
  renderPeers(lastPeers);
}

async function sendTo(peerId, files) {
  if (transferLock || !files.length) return;
  transferLock = true;
  const transfer = beginTransfer();
  peerKey = '';
  renderPeers(lastPeers);
  const who = lastPeers.find((peer) => peer.id === peerId)?.name || 'device';
  try {
    for (const file of files) {
      setTransfer(`Waiting for ${file.name} to be accepted`, null);
      note(peerId, 'Waiting');
      let prepare;
      try {
        prepare = await fetch('/api/send/prepare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ peerId, name: file.name, size: file.size }),
          signal: transfer.signal,
        });
      } catch (error) {
        if (stopped(error)) {
          note(peerId, 'Cancelled');
          setTransfer('Cancelled', null);
          break;
        }
        throw error;
      }
      const prepared = await prepare.json();
      if (!prepare.ok) {
        note(peerId, prepared.error || 'Could not send.');
        setTransfer(prepared.error || 'Could not send.', null);
        continue;
      }
      try {
        setTransfer(`${file.name} — 0% · 0 B of ${formatBytes(file.size)}`, 0);
        const upload = putFile(`/api/send/${prepared.offerId}`, file, {}, (percent, loaded) => {
          const label = `${file.name} — ${percent}% · ${formatBytes(loaded)} of ${formatBytes(file.size)}`;
          note(peerId, `${percent}%`);
          setTransfer(label, percent);
        });
        transfer.setUpload(upload);
        await upload;
        note(peerId, 'Sent');
        setTransfer(`Sent ${file.name}`, null);
          rememberTransfer({
            offerId: prepared.offerId,
            direction: 'sent',
            name: file.name,
            who,
            size: file.size,
          });
      } catch (error) {
        const message = stopped(error) ? 'Cancelled' : (error.message || 'The transfer stopped.');
        note(peerId, message);
        setTransfer(message, null);
        if (stopped(error)) break;
      }
    }
  } finally {
    endTransfer();
    transferLock = false;
    peerKey = '';
    renderPeers(lastPeers);
  }
}

function setTransfer(text, percent) {
  const next = document.querySelector('#next');
  const meter = document.querySelector('#meter');
  const bar = document.querySelector('#meter-bar');
  if (next) {
    next.className = percent == null ? (text.startsWith('Sent') ? 'next done' : 'next wait') : 'next wait';
    next.textContent = text;
  }
  if (!meter || !bar) return;
  if (percent == null) {
    meter.hidden = true;
    bar.style.width = '0%';
    return;
  }
  meter.hidden = false;
  bar.style.width = `${percent}%`;
}

function formatBytes(n) {
  const value = Number(n) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value;
  let index = -1;
  do {
    size /= 1024;
    index += 1;
  } while (size >= 1024 && index < units.length - 1);
  const digits = size >= 10 || index === 0 ? 0 : 1;
  return `${size.toFixed(digits)} ${units[index]}`;
}

function renderInbox() {
  const sheet = document.querySelector('#sheet');
  const offer = inbox.find((item) => item.status === 'pending') || inbox.find((item) => item.status === 'receiving');
  const key = offer ? `${offer.id}:${offer.status}:${offer.received}` : '';
  if (key === inboxKey && sheet.childElementCount) return;
  inboxKey = key;
  if (!offer) {
    sheet.innerHTML = '';
    return;
  }
  if (offer.status === 'receiving') {
    const percent = offer.size ? Math.min(100, Math.round((offer.received / offer.size) * 100)) : 0;
    sheet.innerHTML = `<div class="sheet"><p>Saving ${esc(offer.fileName)}</p><p>${percent}% · ${esc(offer.sizeLabel)}</p><div class="meter"><span style="width:${percent}%"></span></div></div>`;
    return;
  }
  sheet.innerHTML = `
    <div class="sheet">
      <p class="next">${esc(offer.fromName)} wants to send</p>
      <p>${esc(offer.fileName)} <span class="quiet">${esc(offer.sizeLabel)}</span></p>
      <div class="actions">
        <button class="solid" id="accept" type="button">Accept</button>
        <button class="ghost" id="decline" type="button">Decline</button>
      </div>
    </div>
  `;
  document.querySelector('#decline').addEventListener('click', () => decide(offer.id, 'decline'));
  document.querySelector('#accept').addEventListener('click', () => decide(offer.id, 'accept'));
}

async function decide(id, action) {
  const response = await fetch(`/api/inbox/${id}/${action}`, { method: 'POST' });
  const body = await response.json();
  if (!response.ok) {
    const sheet = document.querySelector('#sheet');
    sheet.innerHTML = `<div class="sheet"><p>${esc(body.error || 'Could not save that file.')}</p></div>`;
  }
}

function startGuest(session) {
  const saved = readGuest();
  app.innerHTML = `
    <header class="top">
      <p class="mark">CrossSend</p>
      ${themeToggleHtml()}
    </header>
    <div id="step-join">
      <p class="next">You are on ${esc(session.me.name)}'s session. Same Wi-Fi is working.</p>
      <div class="panel join-panel">
        <h2 class="panel-title">How to connect</h2>
        <ol class="steps">
          <li><span>1</span><p>Enter your name below.</p></li>
          <li><span>2</span><p>Choose <strong>Send a file</strong> or <strong>Receive a file</strong>.</p></li>
          <li><span>3</span><p><strong>Send:</strong> tap the computer or person and pick a file. They tap Accept.</p></li>
          <li><span>4</span><p><strong>Receive:</strong> wait and tap <strong>Save</strong> when a file arrives.</p></li>
        </ol>
      </div>
      <form id="join-form" class="join">
        <label for="guest-name">Your name</label>
        <input id="guest-name" type="text" maxlength="40" value="${esc(saved?.name || guessPhoneName())}" aria-label="Your name" autocomplete="name">
        <div class="join-actions">
          <button id="join-send" class="solid" type="submit" data-intent="send">Send a file</button>
          <button id="join-receive" class="ghost" type="submit" data-intent="receive">Receive a file</button>
        </div>
        <p id="join-error" class="banner"></p>
      </form>
    </div>
    <div id="guest-app" hidden>
      <p id="next" class="next">Connected.</p>
      <p id="guest-guide" class="quiet guide-line">To send: tap a device and pick a file. To receive: leave this page open and tap Save. You can switch below.</p>
      <div id="meter" class="meter" hidden><span id="meter-bar"></span></div>
      <button id="cancel-send" class="ghost" type="button" hidden>Cancel</button>
      <div class="dock">
        <button id="switch-mode" class="ghost" type="button">Send a file</button>
        <button id="leave-session" class="ghost" type="button">Leave session</button>
      </div>
      <div id="guest-peers" class="devices"></div>
      <p id="guest-note" class="quiet"></p>
      <div id="sheet"></div>
      <div id="ready"></div>
      <p id="history-label" class="quiet" hidden>On this device</p>
      <ul id="history" class="recent"></ul>
    </div>
  `;

  bindThemeToggles();
  const joinPanel = document.querySelector('#step-join');
  const guestApp = document.querySelector('#guest-app');
  const showGuest = (connected) => {
    joinPanel.hidden = connected;
    guestApp.hidden = !connected;
  };

  const form = document.querySelector('#join-form');
  const sendButton = document.querySelector('#join-send');
  const receiveButton = document.querySelector('#join-receive');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitter = event.submitter;
    const intentValue = submitter?.dataset.intent === 'receive' ? 'receive' : 'send';
    const error = document.querySelector('#join-error');
    if (sendButton.disabled || receiveButton.disabled) return;
    sendButton.disabled = true;
    receiveButton.disabled = true;
    error.textContent = '';
    try {
      const name = document.querySelector('#guest-name').value.trim() || guessPhoneName();
      const response = await fetch('/api/guests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, clientId: deviceClientId() }),
      });
      const guest = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(guest.error || 'Could not connect. Stay on this Wi-Fi and try again.');
      guest.name = name;
      guest.intent = intentValue;
      sessionStorage.setItem('ferry-guest', JSON.stringify(guest));
      trackEvent('guest_join', { role: 'guest', intent: intentValue, platform: phonePlatform() });
      showGuest(true);
      connectGuest(guest);
    } catch (err) {
      sendButton.disabled = false;
      receiveButton.disabled = false;
      error.textContent = err.message || 'Could not connect.';
    }
  });

  if (saved?.token && saved.intent) {
    showGuest(true);
    connectGuest(saved);
  } else {
    trackEvent('guest_scan', { role: 'guest', platform: phonePlatform() });
  }
}

function deviceClientId() {
  const key = 'ferry-client';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
  } catch {
    return 'phone';
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const id = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(key, id);
  } catch {
    return id;
  }
  return id;
}

function readGuest() {
  try {
    return JSON.parse(sessionStorage.getItem('ferry-guest') || 'null');
  } catch {
    return null;
  }
}

function connectGuest(guest) {
  const note = document.querySelector('#guest-note');
  const peersEl = document.querySelector('#guest-peers');
  const headers = { 'X-Ferry-Guest': guest.token, 'Content-Type': 'application/json' };
  const guestNotes = new Map();
  const waitingSaves = new Map();
  let phones = [];
  let sending = false;
  let guestEvents = null;
  let leftSession = false;

  function renderSaves() {
    const ready = document.querySelector('#ready');
    if (!ready) return;
    if (!waitingSaves.size) {
      ready.innerHTML = '';
      return;
    }
    ready.innerHTML = `
      <p class="quiet">Tap Save for each file. A new one stays in this list too.</p>
      ${[...waitingSaves.values()].map((file) => `
        <a class="save" target="_blank" rel="noopener" href="/api/guest/files/${file.id}?token=${encodeURIComponent(guest.token)}" download="${esc(file.name)}">Save ${esc(file.name)}</a>
      `).join('')}
    `;
  }

  function addSave(file) {
    if (!file?.id || waitingSaves.has(file.id)) return;
    waitingSaves.set(file.id, { ...file, seenAt: Date.now() });
    rememberTransfer({
      offerId: file.id,
      direction: 'received',
      name: file.name,
      size: file.size,
    });
    renderSaves();
  }

  async function refreshSaves() {
    const response = await fetch('/api/guest/saves', { headers: { 'X-Ferry-Guest': guest.token } });
    if (!response.ok) return;
    const body = await response.json();
    const live = new Set((body.files || []).map((file) => file.id));
    const now = Date.now();
    for (const [id, item] of waitingSaves) {
      if (!live.has(id) && now - item.seenAt > 4000) waitingSaves.delete(id);
    }
    for (const file of body.files || []) addSave(file);
    renderSaves();
  }

  async function refreshPhones() {
    const response = await fetch('/api/guest/peers', { headers: { 'X-Ferry-Guest': guest.token } });
    if (response.status === 401) {
      sessionStorage.removeItem('ferry-guest');
      location.reload();
      return;
    }
    const body = await response.json();
    phones = body.peers || [];
    renderPhones();
    refreshSaves();
  }

  function renderPhones() {
    const sendingNow = guest.intent !== 'receive';
    const next = document.querySelector('#next');
    if (next && !sending) {
      next.className = 'next';
      next.textContent = sendingNow ? 'Tap who gets the file.' : 'Waiting for a file. You can switch to send.';
    }
    const switchMode = document.querySelector('#switch-mode');
    if (switchMode) {
      switchMode.textContent = sendingNow ? 'Receive instead' : 'Send a file';
      switchMode.className = sendingNow ? 'ghost' : 'solid';
      switchMode.disabled = sending;
    }
    if (!sendingNow) {
      peersEl.innerHTML = '';
      return;
    }
    peersEl.innerHTML = phones.map((peer) => `
      <button class="device ${peer.kind === 'computer' ? 'host' : ''}" type="button" data-id="${esc(peer.id)}" ${sending ? 'disabled' : ''}>
        <span class="avatar">${esc(initials(peer.name))}</span>
        <span class="device-name">${esc(peer.name)}</span>
        <span class="device-kind">${peer.kind === 'computer' ? 'Host' : 'Phone'}</span>
        <span class="device-note">${esc(guestNotes.get(peer.id) || 'Tap to send')}</span>
      </button>
    `).join('');
  }

  function noteFor(peerId, text) {
    guestNotes.set(peerId, text);
    renderPhones();
  }

  document.querySelector('#cancel-send').addEventListener('click', () => activeTransfer?.abort());
  document.querySelector('#switch-mode').addEventListener('click', () => {
    if (sending) return;
    guest.intent = guest.intent === 'receive' ? 'send' : 'receive';
    sessionStorage.setItem('ferry-guest', JSON.stringify(guest));
    renderPhones();
  });
  document.querySelector('#leave-session').addEventListener('click', async () => {
    if (leftSession) return;
    leftSession = true;
    try {
      await fetch('/api/guest/leave', { method: 'POST', headers: { 'X-Ferry-Guest': guest.token } });
    } catch { /* the session may already be gone; leaving locally still works */ }
    sessionStorage.removeItem('ferry-guest');
    clearInterval(refreshTimer);
    clearInterval(pingTimer);
    guestEvents?.close();
    document.querySelector('#guest-app').hidden = true;
    document.querySelector('#step-join').hidden = false;
    for (const id of ['#join-send', '#join-receive']) {
      const button = document.querySelector(id);
      if (button) button.disabled = false;
    }
    const error = document.querySelector('#join-error');
    if (error) error.textContent = '';
    trackEvent('guest_leave', { role: 'guest', intent: guest.intent, platform: phonePlatform() });
  });
  renderHistory();

  peersEl.addEventListener('click', (event) => {
    const button = event.target.closest('.device');
    if (!button || sending) return;
    const peer = phones.find((item) => item.id === button.dataset.id);
    if (!peer) return;
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.addEventListener('change', () => send([...picker.files], peer));
    picker.click();
  });

  const refreshTimer = setInterval(refreshPhones, 1500);
  refreshPhones();

  const pingTimer = setInterval(async () => {
    const response = await fetch('/api/guest/ping', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: guest.name }),
    });
    if (response.status === 401) {
      sessionStorage.removeItem('ferry-guest');
      location.reload();
    }
  }, 3000);

  const events = guestEvents = new EventSource(`/api/guest/events?token=${encodeURIComponent(guest.token)}`);
  events.addEventListener('inbox', (event) => {
    inbox = JSON.parse(event.data);
    renderGuestInbox(guest);
  });
  events.addEventListener('offer', (event) => {
    const offer = JSON.parse(event.data).offer;
    inbox = inbox.filter((item) => item.id !== offer.id);
    if (['pending', 'accepted', 'receiving'].includes(offer.status)) inbox.push(offer);
    renderGuestInbox(guest);
  });
  events.addEventListener('download', (event) => {
    addSave(JSON.parse(event.data).file);
  });

  async function send(files, peer) {
    if (sending || !files.length) return;
    sending = true;
    const transfer = beginTransfer();
    renderPhones();
    let outcome = '';
    try {
      for (const file of files) {
        setTransfer(`Waiting for ${peer.name} to accept ${file.name}`, null);
        noteFor(peer.id, 'Waiting');
        const payload = { name: file.name, size: file.size };
        if (peer.kind === 'phone') payload.to = peer.id;
        let prepare;
        try {
          prepare = await fetch('/api/guest/offers', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: transfer.signal,
          });
        } catch (error) {
          if (stopped(error)) {
            noteFor(peer.id, 'Cancelled');
            outcome = 'Cancelled';
            break;
          }
          throw error;
        }
        const prepared = await prepare.json();
        if (!prepare.ok) {
          noteFor(peer.id, prepared.error || 'Could not send.');
          outcome = prepared.error || 'Could not send.';
          continue;
        }
        try {
          setTransfer(`${file.name} — 0% · 0 B of ${formatBytes(file.size)}`, 0);
          const upload = putFile(`/api/guest/offers/${prepared.offerId}/data`, file, { 'X-Ferry-Guest': guest.token }, (percent, loaded) => {
            noteFor(peer.id, `${percent}%`);
            setTransfer(`${file.name} — ${percent}% · ${formatBytes(loaded)} of ${formatBytes(file.size)}`, percent);
          });
          transfer.setUpload(upload);
          await upload;
          noteFor(peer.id, 'Sent');
          outcome = `Sent ${file.name}`;
          rememberTransfer({
            offerId: prepared.offerId,
            direction: 'sent',
            name: file.name,
            who: peer.name,
            size: file.size,
          });
        } catch (error) {
          const message = stopped(error) ? 'Cancelled' : (error.message || 'The transfer stopped.');
          noteFor(peer.id, message);
          outcome = message;
          if (stopped(error)) break;
        }
      }
    } finally {
      endTransfer();
      sending = false;
      renderPhones();
      if (outcome) setTransfer(outcome, null);
    }
  }
}

function renderGuestInbox(guest) {
  const sheet = document.querySelector('#sheet');
  const offer = inbox.find((item) => item.status === 'pending');
  if (!offer) {
    const receiving = inbox.find((item) => item.status === 'receiving');
    sheet.innerHTML = receiving
      ? `<div class="sheet"><p>Receiving ${esc(receiving.fileName)}</p><div class="meter"><span style="width:${receiving.size ? Math.min(100, Math.round((receiving.received / receiving.size) * 100)) : 0}%"></span></div></div>`
      : '';
    return;
  }
  sheet.innerHTML = `
    <div class="sheet">
      <p class="next">${esc(offer.fromName)} wants to send</p>
      <p>${esc(offer.fileName)} <span class="quiet">${esc(offer.sizeLabel)}</span></p>
      <div class="actions">
        <button class="solid" id="accept" type="button">Accept</button>
        <button class="ghost" id="decline" type="button">Decline</button>
      </div>
    </div>
  `;
  const headers = { 'X-Ferry-Guest': guest.token };
  document.querySelector('#decline').addEventListener('click', () => {
    fetch(`/api/guest/offers/${offer.id}/decline`, { method: 'POST', headers });
  });
  document.querySelector('#accept').addEventListener('click', () => {
    fetch(`/api/guest/offers/${offer.id}/accept`, { method: 'POST', headers });
  });
}

function putFile(url, file, headers, onProgress) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise((resolve, reject) => {
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100), event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let message = 'The transfer stopped.';
        try { message = JSON.parse(xhr.responseText).error || message; } catch { /* keep message */ }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error('The transfer stopped.'));
    xhr.onabort = () => reject(Object.assign(new Error('Cancelled'), { code: 'cancelled' }));
    xhr.send(file);
  });
  promise.abort = () => xhr.abort();
  return promise;
}

boot().catch((error) => {
  app.textContent = error.message || 'CrossSend could not start in this browser.';
});
