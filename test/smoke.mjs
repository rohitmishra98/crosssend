import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, '.tmp-test'), { recursive: true });
const work = fs.mkdtempSync(path.join(root, '.tmp-test', 'run-'));
const children = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function start(name, port, peerPort) {
  const inbox = path.join(work, `${name}-inbox`);
  fs.mkdirSync(inbox, { recursive: true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      FERRY_HOME: path.join(work, name),
      FERRY_INBOX: inbox,
      FERRY_PORT: String(port),
      FERRY_NAME: name,
      FERRY_PEERS: `127.0.0.1:${peerPort}`,
      FERRY_NO_OPEN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk; });
  child.stderr.on('data', (chunk) => { logs += chunk; });
  child.logs = () => logs;
  child.on('exit', (code) => {
    child.closed = code;
  });
  children.push(child);
  return { child, inbox, port };
}

async function json(url, options) {
  try {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => ({}));
    return { response, body };
  } catch {
    return { response: { ok: false, status: 0 }, body: {} };
  }
}

async function until(label, fn) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const value = await fn();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(label);
}

function stop() {
  for (const child of children) child.kill('SIGTERM');
}

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      const family = net.family === 'IPv4' || net.family === 4;
      if (family && !net.internal && !net.address.startsWith('169.254.')) return net.address;
    }
  }
  return null;
}

try {
  const windows = start('Windows PC', 48732, 48733);
  const mac = start('Mac', 48733, 48732);
  await until('windows hello', async () => (await json(`http://127.0.0.1:${windows.port}/v1/hello`)).response.ok);
  await until('mac hello', async () => (await json(`http://127.0.0.1:${mac.port}/v1/hello`)).response.ok);

  // Network checks: the join URL must be a real LAN address, reachable from other devices.
  const lan = lanIp();
  if (lan) {
    const lanSession = await json(`http://${lan}:${mac.port}/api/session`);
    if (!lanSession.response.ok || lanSession.body.role !== 'guest') {
      throw new Error(`LAN join URL not reachable at http://${lan}:${mac.port}`);
    }
    const lanPage = await fetch(`http://${lan}:${mac.port}/`);
    if (!lanPage.ok || !(await lanPage.text()).includes('<title>CrossSend</title>')) {
      throw new Error('LAN join page did not load');
    }
    const lanState = await json(`http://${lan}:${mac.port}/api/state`);
    if (lanState.response.status !== 403) throw new Error('LAN guests should not reach host state API');
    const hostSession = (await json(`http://127.0.0.1:${mac.port}/api/session`)).body;
    if (!hostSession.qr) throw new Error('host session is missing the join QR code');
    if (!hostSession.phoneUrl || hostSession.phoneUrl.includes('127.0.0.1')) {
      throw new Error(`phone URL should use a LAN address, got ${hostSession.phoneUrl}`);
    }
    const joinPage = await fetch(hostSession.phoneUrl);
    if (!joinPage.ok) throw new Error(`phone URL did not open: ${hostSession.phoneUrl}`);
    const icon = await fetch(`http://127.0.0.1:${mac.port}/favicon.svg`);
    if (!icon.ok) throw new Error('app favicon was not served');
    const appJs = await fetch(`http://${lan}:${mac.port}/app.js`);
    const appSource = await appJs.text();
    if (!appSource.includes('Join from your phone') || !appSource.includes('How to connect') || !appSource.includes('guest_join')) {
      throw new Error('host/guest setup guide is missing from the served app');
    }
    console.log(`LAN join check passed: http://${lan}:${mac.port}`);
  } else {
    console.log('No LAN interface detected; skipped LAN URL checks.');
  }

  // Landing/app/doc markers: Mac note in collapsed troubleshooting (not the FAQ),
  // dark-theme toggle in both UIs, Stop sharing + Leave session in the app.
  const landingHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const landingCss = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  const appCss = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
  const appJsSource = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const troubleshootingDoc = fs.readFileSync(path.join(root, 'docs', 'troubleshooting.md'), 'utf8');
  if (landingHtml.includes('<dt>Mac won')) throw new Error('Mac note is back in the landing FAQ');
  for (const marker of ['id="troubleshooting"', "Mac won't open CrossSend", 'xattr -dr com.apple.quarantine /Applications/CrossSend.app', 'id="theme-toggle"', 'crosssend-theme']) {
    if (!landingHtml.includes(marker)) throw new Error(`landing is missing marker: ${marker}`);
  }
  if (!landingCss.includes(':root[data-theme="dark"]') || !appCss.includes(':root[data-theme="dark"]')) {
    throw new Error('dark theme variables are missing from landing or app CSS');
  }
  for (const marker of ['Stop sharing', '/api/shutdown', 'Sharing stopped', 'Leave session', '/api/guest/leave', 'data-theme-toggle']) {
    if (!appJsSource.includes(marker)) throw new Error(`app is missing marker: ${marker}`);
  }
  if (!troubleshootingDoc.includes('/api/shutdown') || !troubleshootingDoc.includes('xattr -dr com.apple.quarantine')) {
    throw new Error('docs/troubleshooting.md is missing implementation notes');
  }

  const macHello = (await json(`http://127.0.0.1:${mac.port}/v1/hello`)).body;
  const seen = await until('peer list', async () => {
    const state = (await json(`http://127.0.0.1:${windows.port}/api/state`)).body;
    return state.peers?.some((peer) => peer.id === macHello.id) ? state : null;
  });
  if (!seen.peers.some((peer) => peer.name === 'Mac')) throw new Error('Mac did not appear nearby');

  const payload = Buffer.from(`ferry ${'x'.repeat(50000)}`);
  const preparePromise = json(`http://127.0.0.1:${windows.port}/api/send/prepare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ peerId: macHello.id, name: 'holiday.txt', size: payload.length }),
  });

  const offer = await until('incoming offer', async () => {
    const state = (await json(`http://127.0.0.1:${mac.port}/api/state`)).body;
    return state.inbox?.find((item) => item.fileName === 'holiday.txt') || null;
  });

  const declined = json(`http://127.0.0.1:${windows.port}/api/send/prepare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ peerId: macHello.id, name: 'nope.txt', size: 4 }),
  });
  const nope = await until('decline offer', async () => {
    const state = (await json(`http://127.0.0.1:${mac.port}/api/state`)).body;
    return state.inbox?.find((item) => item.fileName === 'nope.txt') || null;
  });
  const decline = await json(`http://127.0.0.1:${mac.port}/api/inbox/${nope.id}/decline`, { method: 'POST' });
  if (!decline.response.ok) throw new Error('decline failed');
  const declinedResult = await declined;
  if (declinedResult.response.status !== 409) {
    throw new Error(`expected decline, got ${declinedResult.response.status} ${JSON.stringify(declinedResult.body)}`);
  }

  const accepted = await json(`http://127.0.0.1:${mac.port}/api/inbox/${offer.id}/accept`, { method: 'POST' });
  if (!accepted.response.ok) throw new Error(`accept failed ${JSON.stringify(accepted.body)}`);
  const prepared = await preparePromise;
  if (!prepared.response.ok) throw new Error(`prepare failed ${JSON.stringify(prepared.body)}`);

  const put = await fetch(`http://127.0.0.1:${windows.port}/api/send/${prepared.body.offerId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(payload.length) },
    body: payload,
  });
  if (!put.ok) throw new Error(await put.text());
  const saved = fs.readFileSync(path.join(mac.inbox, 'holiday.txt'));
  if (!saved.equals(payload)) throw new Error('saved file does not match');

  const guest = (await json(`http://127.0.0.1:${mac.port}/api/guests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'iPhone' }),
  })).body;
  const phoneFile = Buffer.from('from-iphone');
  const phonePrepare = json(`http://127.0.0.1:${mac.port}/api/guest/offers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Ferry-Guest': guest.token },
    body: JSON.stringify({ name: 'from-iphone.txt', size: phoneFile.length }),
  });
  const phoneOffer = await until('phone offer', async () => {
    const state = (await json(`http://127.0.0.1:${mac.port}/api/state`)).body;
    return state.inbox?.find((item) => item.fileName === 'from-iphone.txt') || null;
  });
  await json(`http://127.0.0.1:${mac.port}/api/inbox/${phoneOffer.id}/accept`, { method: 'POST' });
  const phonePrepared = await phonePrepare;
  if (!phonePrepared.response.ok) throw new Error(JSON.stringify(phonePrepared.body));
  const phonePut = await fetch(`http://127.0.0.1:${mac.port}/api/guest/offers/${phonePrepared.body.offerId}/data`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(phoneFile.length),
      'X-Ferry-Guest': guest.token,
    },
    body: phoneFile,
  });
  if (!phonePut.ok) throw new Error(await phonePut.text());
  const phoneSaved = fs.readFileSync(path.join(mac.inbox, 'from-iphone.txt'), 'utf8');
  if (phoneSaved !== 'from-iphone') throw new Error('phone file mismatch');

  const android = (await json(`http://127.0.0.1:${mac.port}/api/guests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Android' }),
  })).body;
  const visible = await json(`http://127.0.0.1:${mac.port}/api/guest/peers`, {
    headers: { 'X-Ferry-Guest': guest.token },
  });
  if (!visible.body.peers?.some((peer) => peer.id === android.id && peer.kind === 'phone')) {
    throw new Error('iPhone cannot see Android');
  }

  const leaver = (await json(`http://127.0.0.1:${mac.port}/api/guests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Leaver phone' }),
  })).body;
  const leave = await json(`http://127.0.0.1:${mac.port}/api/guest/leave`, {
    method: 'POST',
    headers: { 'X-Ferry-Guest': leaver.token },
  });
  if (!leave.response.ok) throw new Error('guest leave failed');
  const pingAfterLeave = await json(`http://127.0.0.1:${mac.port}/api/guest/ping`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Ferry-Guest': leaver.token },
    body: JSON.stringify({ name: 'Leaver phone' }),
  });
  if (pingAfterLeave.response.status !== 401) throw new Error('left guest token still works');
  const stateAfterLeave = (await json(`http://127.0.0.1:${mac.port}/api/state`)).body;
  if (stateAfterLeave.peers?.some((peer) => peer.name === 'Leaver phone')) {
    throw new Error('left guest still listed on the host');
  }

  async function phoneToPhone(from, to, name, text) {
    const file = Buffer.from(text);
    const prepare = json(`http://127.0.0.1:${mac.port}/api/guest/offers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Ferry-Guest': from.token },
      body: JSON.stringify({ name, size: file.length, to: to.id }),
    });
    const offer = await until(name, async () => {
      const inbox = await json(`http://127.0.0.1:${mac.port}/api/guest/inbox`, {
        headers: { 'X-Ferry-Guest': to.token },
      });
      return inbox.body.inbox?.find((item) => item.fileName === name) || null;
    });
    const computer = await json(`http://127.0.0.1:${mac.port}/api/state`);
    if (computer.body.inbox?.some((item) => item.fileName === name)) {
      throw new Error('the computer was asked to accept a phone-to-phone file');
    }
    const accepted = await json(`http://127.0.0.1:${mac.port}/api/guest/offers/${offer.id}/accept`, {
      method: 'POST',
      headers: { 'X-Ferry-Guest': to.token },
    });
    if (!accepted.response.ok) throw new Error('phone accept failed');
    const prepared = await prepare;
    if (!prepared.response.ok) throw new Error(JSON.stringify(prepared.body));
    const put = await fetch(`http://127.0.0.1:${mac.port}/api/guest/offers/${prepared.body.offerId}/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.length),
        'X-Ferry-Guest': from.token,
      },
      body: file,
    });
    if (!put.ok) throw new Error(await put.text());
    const saved = await put.json();
    const download = await fetch(`http://127.0.0.1:${mac.port}/api/guest/files/${saved.fileId}?token=${encodeURIComponent(to.token)}`);
    if ((await download.text()) !== text) throw new Error(`${name} did not arrive`);
    const stolen = await fetch(`http://127.0.0.1:${mac.port}/api/guest/files/${saved.fileId}?token=${encodeURIComponent(from.token)}`);
    if (stolen.status !== 404) throw new Error('sender could open the receiver file');
  }

  await phoneToPhone(guest, android, 'iphone-to-android.txt', 'from-iphone-to-android');
  await phoneToPhone(android, guest, 'android-to-iphone.txt', 'from-android-to-iphone');

  const again = async (name) => json(`http://127.0.0.1:${mac.port}/api/guests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'iPhone test', clientId: 'phone-1' }),
  });
  await again();
  const second = await again();
  const listed = (await json(`http://127.0.0.1:${mac.port}/api/state`)).body.peers.filter((peer) => peer.name === 'iPhone test');
  if (listed.length !== 1 || listed[0].id !== second.body.id) {
    throw new Error(`expected one phone card, saw ${listed.length}`);
  }

  const hidden = await json(`http://127.0.0.1:${windows.port}/v1/hello`);
  if (!hidden.response.ok || hidden.body.name !== 'Windows PC') throw new Error('hello failed');

  // Stop sharing: loopback only, then the process exits and the port goes quiet.
  const shutdownPc = start('ShutdownPC', 48734, 48732);
  await until('shutdown hello', async () => (await json(`http://127.0.0.1:${shutdownPc.port}/v1/hello`)).response.ok);
  if (lan) {
    const guestStop = await json(`http://${lan}:${shutdownPc.port}/api/shutdown`, { method: 'POST' });
    if (guestStop.response.status !== 403) throw new Error('LAN guests should not be able to stop sharing');
  }
  const stop = await json(`http://127.0.0.1:${shutdownPc.port}/api/shutdown`, { method: 'POST' });
  if (!stop.response.ok || stop.body.stopping !== true) throw new Error('stop sharing was not accepted');
  await until('shutdown process exit', async () => (shutdownPc.child.closed !== undefined ? true : null));
  const afterStop = await json(`http://127.0.0.1:${shutdownPc.port}/v1/hello`);
  if (afterStop.response.ok) throw new Error('port still answers after Stop sharing');

  console.log('CrossSend smoke test passed');
} catch (error) {
  console.error(error);
  for (const child of children) console.error(child.logs());
  process.exitCode = 1;
} finally {
  stop();
  await sleep(300);
  fs.rmSync(work, { recursive: true, force: true });
}
