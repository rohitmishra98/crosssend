import http from 'node:http';
import dgram from 'node:dgram';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function appRoot() {
  const besideExecutable = path.dirname(process.execPath);
  const candidates = [process.env.FERRY_ROOT, besideExecutable, __dirname].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'public', 'index.html'))) return dir;
  }
  return __dirname;
}

const PUBLIC_DIR = path.join(appRoot(), 'public');
const UDP_PORT = 47831;
const DEFAULT_HTTP_PORT = Number(process.env.FERRY_PORT) || 47832;

const dataDir = process.env.FERRY_HOME || path.join(os.homedir(), '.ferry');
const inboxDir = process.env.FERRY_INBOX || path.join(os.homedir(), 'Downloads', 'CrossSend');
const outboxDir = path.join(dataDir, 'outbox');

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(inboxDir, { recursive: true });
fs.mkdirSync(outboxDir, { recursive: true });

const me = loadIdentity();
let visible = true;
const peers = new Map();
const guests = new Map();
const offers = new Map();
const outbox = new Map();
const sseClients = new Set();
const pinnedPeers = parsePinned(process.env.FERRY_PEERS || '');

function loadIdentity() {
  const file = path.join(dataDir, 'config.json');
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    saved = {};
  }
  const id = saved.id || crypto.randomUUID();
  const name = process.env.FERRY_NAME || saved.name || cleanHost(os.hostname());
  const next = { id, name };
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

function saveName(name) {
  me.name = name;
  const file = path.join(dataDir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ id: me.id, name }, null, 2));
}

function cleanHost(host) {
  return String(host || 'CrossSend').replace(/\.local$/i, '').trim() || 'CrossSend';
}

function parsePinned(value) {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [host, port] = part.split(':');
      return { host, port: Number(port) || DEFAULT_HTTP_PORT };
    });
}

function detectDefaultRouteIp() {
  // UDP connect only performs a local route lookup; no packet is sent.
  return new Promise((resolve) => {
    let socket;
    try {
      socket = dgram.createSocket('udp4');
    } catch {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      try { socket.close(); } catch {}
      resolve(value);
    };
    socket.on('error', () => finish(null));
    try {
      socket.connect(80, '8.8.8.8', () => {
        const address = socket.address()?.address;
        finish(address && address !== '0.0.0.0' ? address : null);
      });
    } catch {
      finish(null);
    }
  });
}

const defaultRouteIp = await detectDefaultRouteIp();

// Adapters that are usually VPNs, containers, or VM bridges, not the Wi-Fi/Ethernet LAN.
const VIRTUAL_IFACE = /(vethernet|hyper-v|wsl|virtualbox|vbox|vmware|docker|podman|tailscale|zerotier|wireguard|hamachi|utun|^tun\d|^tap|^bridge|loopback|bluetooth|awdl|llw|anpi|vnic)/i;

function lanAddresses() {
  const found = [];
  for (const [iface, list] of Object.entries(os.networkInterfaces())) {
    for (const net of list || []) {
      const family = net.family === 'IPv4' || net.family === 4;
      if (!family || net.internal) continue;
      if (net.address.startsWith('169.254.')) continue;
      found.push({ ...net, iface });
    }
  }
  found.sort((a, b) => ifaceScore(a) - ifaceScore(b));
  return found;
}

function ifaceScore(net) {
  let score = rank(net.address);
  if (defaultRouteIp && net.address === defaultRouteIp) score -= 100;
  if (VIRTUAL_IFACE.test(net.iface || '')) score += 20;
  return score;
}

function rank(ip) {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2;
  return 3;
}

function phoneLink() {
  const addresses = lanAddresses().map((net) => net.address);
  const host = addresses[0] || '127.0.0.1';
  return {
    phoneUrl: `http://${host}:${httpPort}`,
    addresses: addresses.map((address) => `http://${address}:${httpPort}`),
  };
}

function broadcastAddresses() {
  const targets = new Set(['255.255.255.255']);
  for (const net of lanAddresses()) {
    const bcast = ipv4Broadcast(net.address, net.netmask);
    if (bcast) targets.add(bcast);
  }
  return [...targets];
}

function ipv4Broadcast(address, netmask) {
  const ip = address.split('.').map(Number);
  const mask = netmask.split('.').map(Number);
  if (ip.length !== 4 || mask.length !== 4) return null;
  return ip.map((part, i) => (part | (~mask[i] & 255)) >>> 0).join('.');
}

function safeName(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\- ()[\]]+/g, '_').trim();
  if (!base || base === '.' || base === '..') return 'file';
  return base.slice(0, 180);
}

function uniquePath(dir, name) {
  const clean = safeName(name);
  let candidate = path.join(dir, clean);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(clean);
  const stem = path.basename(clean, ext);
  for (let i = 1; i < 1000; i += 1) {
    candidate = path.join(dir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${crypto.randomUUID()}${ext}`);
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

function freeBytes() {
  try {
    const stats = fs.statfsSync(inboxDir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

function isLoopback(req) {
  const address = req.socket.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function publicOffer(offer) {
  return {
    id: offer.id,
    fromId: offer.fromId,
    fromName: offer.fromName,
    fileName: offer.fileName,
    size: offer.size,
    sizeLabel: formatBytes(offer.size),
    status: offer.status,
    direction: offer.direction,
    received: offer.received || 0,
    savedPath: offer.status === 'done' ? offer.savedPath : undefined,
    error: offer.error || undefined,
    createdAt: offer.createdAt,
  };
}

function devicePeers() {
  const now = Date.now();
  return [...peers.values()]
    .filter((peer) => now - peer.lastSeen < 8000)
    .map((peer) => ({
      id: peer.id,
      name: peer.name,
      kind: 'device',
      host: peer.host,
      port: peer.port,
    }));
}

function guestPeers() {
  const now = Date.now();
  const fresh = [...guests.values()].filter((guest) => now - guest.lastSeen < 8000);
  const byPhone = new Map();
  for (const guest of fresh) {
    const key = guest.clientId || guest.name;
    const current = byPhone.get(key);
    if (!current || guest.lastSeen >= current.lastSeen) byPhone.set(key, guest);
  }
  return [...byPhone.values()].map((guest) => ({
    id: guest.id,
    name: guest.name,
    kind: 'guest',
  }));
}

function rememberPeer(peer) {
  if (!peer?.id || peer.id === me.id) return;
  peers.set(peer.id, {
    id: peer.id,
    name: String(peer.name || 'Computer').slice(0, 80),
    host: peer.host,
    port: Number(peer.port) || DEFAULT_HTTP_PORT,
    kind: 'device',
    lastSeen: Date.now(),
  });
}

function publish(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    if (client.guestId && data.guestId !== client.guestId) continue;
    client.res.write(payload);
  }
}

function inboxSnapshot() {
  return [...offers.values()]
    .filter((offer) => offer.direction === 'in' && ['pending', 'accepted', 'receiving'].includes(offer.status))
    .map(publicOffer);
}

let httpPort = DEFAULT_HTTP_PORT;
let udpSocket = null;
let bonjour = null;
let discoveryTimers = [];
let shuttingDown = false;

function startDiscovery() {
  udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udpSocket.on('message', (message, remote) => {
    let packet;
    try {
      packet = JSON.parse(message.toString('utf8'));
    } catch {
      return;
    }
    if (packet.v !== 1 || packet.id === me.id) return;
    rememberPeer({
      id: packet.id,
      name: packet.name,
      host: remote.address,
      port: packet.port,
    });
  });
  udpSocket.on('error', (error) => {
    console.error('Discovery stopped:', error.message);
  });
  udpSocket.bind({ port: UDP_PORT, exclusive: false }, () => {
    try {
      udpSocket.setBroadcast(true);
    } catch {
      // Some networks refuse broadcast. Typed addresses still work.
    }
  });

  discoveryTimers.push(setInterval(() => {
    if (!visible || !udpSocket) return;
    const packet = Buffer.from(JSON.stringify({
      v: 1,
      id: me.id,
      name: me.name,
      port: httpPort,
    }));
    for (const target of broadcastAddresses()) {
      try {
        udpSocket.send(packet, UDP_PORT, target, () => {});
      } catch {
        // Windows often refuses the global broadcast address. The subnet broadcast still goes out.
      }
    }
  }, 2000));

  refreshPinned().catch(() => {});
  discoveryTimers.push(setInterval(() => {
    refreshPinned().catch(() => {});
  }, 2000));

  startMdns().catch((error) => {
    console.error('mDNS unavailable:', error.message);
  });
}

async function startMdns() {
  const { Bonjour } = await import('bonjour-service');
  bonjour = new Bonjour();
  const publishService = () => {
    if (!visible) return;
    bonjour.publish({
      name: `CrossSend ${me.name}`.slice(0, 60),
      type: 'ferry',
      port: httpPort,
      txt: { id: me.id, name: me.name },
    });
  };
  publishService();
  const browser = bonjour.find({ type: 'ferry' });
  browser.on('up', (service) => {
    const id = service.txt?.id;
    const name = service.txt?.name || service.name;
    const address = (service.addresses || []).find((item) => item.includes('.')) || service.referer?.address;
    if (!id || !address) return;
    rememberPeer({ id, name, host: address, port: service.port });
  });
}

async function refreshPinned() {
  for (const pinned of pinnedPeers) {
    try {
      const hello = await requestJSON(pinned, 'GET', '/v1/hello', null, 2000);
      rememberPeer({ id: hello.id, name: hello.name, host: pinned.host, port: hello.port || pinned.port });
    } catch {
      // The other computer will show again when it answers.
    }
  }
}

function requestJSON(peer, method, urlPath, body = null, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      hostname: peer.host,
      port: peer.port,
      path: urlPath,
      method,
      headers: data
        ? { 'Content-Type': 'application/json', 'Content-Length': data.length }
        : {},
      timeout,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = {};
        try {
          json = text ? JSON.parse(text) : {};
        } catch {
          json = { error: text };
        }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
        else reject(Object.assign(new Error(json.error || `The other device answered ${res.statusCode}`), { status: res.statusCode }));
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', reject);
    if (data) req.end(data);
    else req.end();
  });
}

function expireStale() {
  const now = Date.now();
  for (const offer of offers.values()) {
    const age = now - offer.createdAt;
    if (offer.status === 'pending' && age > 90_000) {
      setOfferStatus(offer, 'expired');
    }
    if (offer.status === 'accepted' && !offer.received && age > 120_000) {
      setOfferStatus(offer, 'expired');
    }
    if (['done', 'declined', 'expired', 'cancelled', 'failed'].includes(offer.status) && age > 10 * 60_000) {
      offers.delete(offer.id);
    }
  }
  for (const item of outbox.values()) {
    if (now - item.createdAt > 10 * 60_000) {
      fs.rm(item.filePath, { force: true }, () => {});
      outbox.delete(item.id);
    }
  }
}

const expireTimer = setInterval(expireStale, 3000);

function createIncoming({ fromId, fromName, fileName, size, guestId, guestToken, direction = 'in' }) {
  const pending = [...offers.values()].filter((offer) => offer.status === 'pending').length;
  if (pending >= 30) {
    const error = new Error('Too many waiting files. Decline one first.');
    error.status = 429;
    throw error;
  }
  const offer = {
    id: crypto.randomUUID(),
    fromId,
    fromName: String(fromName || 'Someone').slice(0, 80),
    fileName: safeName(fileName),
    size: Number(size),
    status: 'pending',
    received: 0,
    createdAt: Date.now(),
    direction,
    guestId: guestId || null,
    guestToken: guestToken || null,
  };
  if (!Number.isFinite(offer.size) || offer.size < 0) {
    const error = new Error('Missing file size.');
    error.status = 400;
    throw error;
  }
  offers.set(offer.id, offer);
  publish('offer', { guestId: offer.direction === 'out-guest' ? offer.guestId : null, offer: publicOffer(offer) });
  return offer;
}

function setOfferStatus(offer, status, extra = {}) {
  Object.assign(offer, extra, { status });
  publish('offer', { guestId: offer.direction === 'out-guest' ? offer.guestId : null, offer: publicOffer(offer) });
}

async function receiveFile(req, res, offer) {
  if (!offer || offer.status !== 'accepted') {
    sendJSON(res, 409, { error: 'Accept the file on the other device first.' });
    return;
  }
  const expected = offer.size;
  const partial = uniquePath(inboxDir, `${offer.fileName}.partial`);
  const writer = fs.createWriteStream(partial);
  let received = 0;
  let failed = false;
  let cancelled = false;
  let lastPublish = 0;

  setOfferStatus(offer, 'receiving');
  req.setTimeout(0);
  req.on('aborted', () => {
    cancelled = true;
    if (failed || res.writableEnded) return;
    req.unpipe(writer);
    fail('Cancelled');
  });

  const fail = (message) => {
    if (failed) return;
    failed = true;
    writer.destroy();
    fs.rm(partial, { force: true }, () => {});
    setOfferStatus(offer, message === 'Cancelled' ? 'cancelled' : 'failed', { error: message });
    if (!res.writableEnded && !req.aborted) sendJSON(res, 400, { error: message });
  };

  req.on('data', (chunk) => {
    received += chunk.length;
    offer.received = received;
    if (received > expected) {
      fail('The file was larger than promised.');
      req.destroy();
      return;
    }
    const now = Date.now();
      if (now - lastPublish > 250) {
      lastPublish = now;
      publish('offer', {
        guestId: offer.direction === 'out-guest' ? offer.guestId : null,
        offer: publicOffer(offer),
      });
    }
  });
  req.on('error', () => fail('The transfer stopped.'));
  writer.on('error', () => fail('Could not save the file. Check disk space.'));
  writer.on('finish', () => {
    if (failed) return;
    if (cancelled || received !== expected) {
      fail(cancelled ? 'Cancelled' : 'The file ended early.');
      return;
    }
    const finalPath = uniquePath(inboxDir, offer.fileName);
    fs.rename(partial, finalPath, (error) => {
      if (error) {
        fail('Could not save the file.');
        return;
      }
      setOfferStatus(offer, 'done', { savedPath: finalPath, received });
      sendJSON(res, 200, { ok: true, savedPath: finalPath });
    });
  });
  req.pipe(writer);
}

function pipeToOutbox(req, res, { guestId, fileName, size, offer }) {
  const partial = uniquePath(outboxDir, `${fileName}.partial`);
  const writer = fs.createWriteStream(partial);
  let received = 0;
  let failed = false;
  let cancelled = false;
  if (offer) setOfferStatus(offer, 'receiving');
  req.setTimeout(0);
  req.on('aborted', () => {
    cancelled = true;
    if (failed || res.writableEnded) return;
    req.unpipe(writer);
    fail('Cancelled');
  });
  let lastPublish = 0;

  const fail = (status, message) => {
    if (failed) return;
    failed = true;
    writer.destroy();
    fs.rm(partial, { force: true }, () => {});
    if (offer) setOfferStatus(offer, message === 'Cancelled' ? 'cancelled' : 'failed', { error: message });
    if (!res.writableEnded && !req.aborted) sendJSON(res, status, { error: message });
  };

  req.on('data', (chunk) => {
    received += chunk.length;
    if (offer) offer.received = received;
    if (offer && Date.now() - lastPublish > 250) {
      lastPublish = Date.now();
      publish('offer', { guestId: offer.guestId, offer: publicOffer(offer) });
    }
    if (received > size) {
      fail(400, 'The file was larger than promised.');
      req.destroy();
    }
  });
  req.on('error', () => fail(400, 'The transfer stopped.'));
  writer.on('error', () => fail(500, 'Could not hold the file for the phone.'));
  writer.on('finish', () => {
    if (failed) return;
    if (cancelled || received !== size) {
      fail(400, cancelled ? 'Cancelled' : 'The file ended early.');
      return;
    }
    const finalPath = uniquePath(outboxDir, fileName);
    fs.rename(partial, finalPath, (error) => {
      if (error) {
        fail(500, 'Could not hold the file for the phone.');
        return;
      }
      const item = {
        id: crypto.randomUUID(),
        guestId,
        fileName,
        size,
        filePath: finalPath,
        createdAt: Date.now(),
      };
      outbox.set(item.id, item);
      publish('download', {
        guestId,
        file: { id: item.id, name: item.fileName, size: item.size, sizeLabel: formatBytes(item.size) },
      });
      if (offer) setOfferStatus(offer, 'done', { received });
      sendJSON(res, 200, { ok: true, fileId: item.id });
    });
  });
  req.pipe(writer);
}

function sendJSON(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Request is too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!size) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Unreadable request.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  const filePath = path.join(PUBLIC_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJSON(res, 404, { error: 'Not found' });
    return;
  }
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
  };
  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendJSON(res, 404, { error: 'Not found' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

async function streamToPeer(req, peer, offerId, expected) {
  return new Promise((resolve, reject) => {
    const upstream = http.request({
      hostname: peer.host,
      port: peer.port,
      path: `/v1/offers/${offerId}/data`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': expected,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = {};
        try {
          json = text ? JSON.parse(text) : {};
        } catch {
          json = { error: text };
        }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
        else reject(new Error(json.error || 'The other device did not save the file.'));
      });
    });
    upstream.on('error', reject);
    let received = 0;
    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > expected) {
        upstream.destroy(new Error('The file was larger than promised.'));
        req.destroy();
      }
    });
    req.on('error', (error) => upstream.destroy(error));
    req.on('end', () => {
      if (received !== expected) upstream.destroy(new Error('The file ended early.'));
    });
    req.pipe(upstream);
  });
}

function watchClient(req, res) {
  let left = false;
  req.on('aborted', () => {
    left = true;
  });
  res.on('close', () => {
    if (!res.writableEnded) left = true;
  });
  return () => left;
}

async function waitForRemote(peer, offerId, left) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    if (left()) {
      await requestJSON(peer, 'DELETE', `/v1/offers/${offerId}`).catch(() => {});
      throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    }
    const status = await requestJSON(peer, 'GET', `/v1/offers/${offerId}`);
    if (status.status === 'accepted') return status;
    if (['declined', 'expired', 'cancelled', 'failed'].includes(status.status)) {
      throw Object.assign(new Error(status.status), { code: status.status });
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  await requestJSON(peer, 'DELETE', `/v1/offers/${offerId}`).catch(() => {});
  throw Object.assign(new Error('timeout'), { code: 'timeout' });
}

const outgoing = new Map();

function closeSseClients(guestId = null) {
  for (const client of [...sseClients]) {
    if (guestId !== null && client.guestId !== guestId) continue;
    try { client.res.end(); } catch {}
    sseClients.delete(client);
  }
}

// Stop sharing (host only): free the HTTP port, stop UDP/mDNS discovery,
// end live event streams, then exit so no headless process keeps the port.
function shutdownServer() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`CrossSend stopped. Port ${httpPort} is free.`);
  clearInterval(expireTimer);
  for (const timer of discoveryTimers) clearInterval(timer);
  discoveryTimers = [];
  try { udpSocket?.close(); } catch {}
  udpSocket = null;
  try { bonjour?.unpublishAll(() => {}); } catch {}
  try { bonjour?.destroy(() => {}); } catch {}
  bonjour = null;
  closeSseClients();
  try {
    server.close(() => process.exit(0));
  } catch {
    process.exit(0);
    return;
  }
  try { server.closeAllConnections?.(); } catch {}
  setTimeout(() => process.exit(0), 1200);
}

async function handleLocalApi(req, res, url) {
  if (url.pathname === '/api/session' && req.method === 'GET') {
    const host = isLoopback(req);
    const link = phoneLink();
    const phoneUrl = link.phoneUrl;
    let qr = null;
    if (host) {
      try {
        const QRCode = (await import('qrcode')).default;
        qr = await QRCode.toDataURL(phoneUrl, {
          margin: 1,
          width: 280,
          color: { dark: '#17211e', light: '#00000000' },
        });
      } catch {
        qr = null;
      }
    }
    sendJSON(res, 200, {
      role: host ? 'host' : 'guest',
      me: { id: me.id, name: me.name },
      visible,
      inboxDir,
      phoneUrl,
      addresses: link.addresses,
      platform: process.platform,
      qr,
      freeBytes: freeBytes(),
    });
    return;
  }

  if (url.pathname === '/api/state' && req.method === 'GET') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Open CrossSend on this computer to see nearby devices.' });
      return;
    }
    sendJSON(res, 200, {
      me,
      visible,
      phoneUrl: phoneLink().phoneUrl,
      peers: [...devicePeers(), ...guestPeers()],
      inbox: inboxSnapshot(),
      recent: [...offers.values()]
        .filter((offer) => offer.direction === 'in' && offer.status === 'done')
        .slice(-8)
        .reverse()
        .map(publicOffer),
    });
    return;
  }

  if (url.pathname === '/api/events' && req.method === 'GET') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'This screen belongs to the computer running CrossSend.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('\n');
    const client = { res, guestId: null };
    sseClients.add(client);
    res.write(`event: inbox\ndata: ${JSON.stringify(inboxSnapshot())}\n\n`);
    req.on('close', () => sseClients.delete(client));
    return;
  }

  if (url.pathname === '/api/name' && req.method === 'POST') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Rename CrossSend from this computer.' });
      return;
    }
    const body = await readBody(req);
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) {
      sendJSON(res, 400, { error: 'Type a name people will recognise.' });
      return;
    }
    saveName(name);
    sendJSON(res, 200, { name: me.name });
    return;
  }

  if (url.pathname === '/api/visible' && req.method === 'POST') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Change visibility from this computer.' });
      return;
    }
    const body = await readBody(req);
    visible = Boolean(body.visible);
    sendJSON(res, 200, { visible });
    return;
  }

  if (url.pathname === '/api/shutdown' && req.method === 'POST') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Stop sharing from this computer.' });
      return;
    }
    await readBody(req).catch(() => ({}));
    sendJSON(res, 200, { ok: true, stopping: true });
    setTimeout(() => shutdownServer(), 250);
    return;
  }

  if (url.pathname === '/api/peers' && req.method === 'POST') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Add computers from this computer.' });
      return;
    }
    const body = await readBody(req);
    const raw = String(body.address || '').trim().replace(/^https?:\/\//, '');
    const [host, portText] = raw.split(':');
    const port = Number(portText) || DEFAULT_HTTP_PORT;
    if (!host) {
      sendJSON(res, 400, { error: 'Type an address such as 192.168.1.20' });
      return;
    }
    const hello = await requestJSON({ host, port }, 'GET', '/v1/hello', null, 3000);
    rememberPeer({ id: hello.id, name: hello.name, host, port: hello.port || port });
    if (!pinnedPeers.some((peer) => peer.host === host && peer.port === port)) {
      pinnedPeers.push({ host, port });
    }
    sendJSON(res, 200, { id: hello.id, name: hello.name });
    return;
  }

  if (url.pathname === '/api/send/prepare' && req.method === 'POST') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Send from the CrossSend window on this computer.' });
      return;
    }
    const body = await readBody(req);
    const fileName = safeName(body.name);
    const size = Number(body.size);
    const left = watchClient(req, res);
    const peer = [...devicePeers(), ...guestPeers()].find((item) => item.id === body.peerId);
    if (!peer) {
      sendJSON(res, 404, { error: 'That device left.' });
      return;
    }
    if (!Number.isFinite(size) || size < 0) {
      sendJSON(res, 400, { error: 'Missing file size.' });
      return;
    }

    if (peer.kind === 'guest') {
      const guest = guests.get(peer.id);
      const offer = createIncoming({
        fromId: me.id,
        fromName: me.name,
        fileName,
        size,
        guestId: guest.id,
        guestToken: guest.token,
        direction: 'out-guest',
      });
      try {
        await waitForGuestAccept(offer, left);
      } catch (error) {
        const code = error.code || 'failed';
        if (offer.status === 'pending') setOfferStatus(offer, code === 'cancelled' ? 'cancelled' : 'expired');
        sendJSON(res, code === 'declined' ? 409 : 408, { error: waitMessage(code) });
        return;
      }
      outgoing.set(offer.id, { kind: 'guest', guestId: guest.id, fileName, size });
      sendJSON(res, 200, { offerId: offer.id });
      return;
    }

    let remote;
    try {
      remote = await requestJSON(peer, 'POST', '/v1/offers', {
        from: { id: me.id, name: me.name },
        file: { name: fileName, size },
      });
    } catch (error) {
      sendJSON(res, 502, { error: error.message || 'Could not reach that device.' });
      return;
    }
    try {
      await waitForRemote(peer, remote.id, left);
    } catch (error) {
      sendJSON(res, error.code === 'declined' ? 409 : 408, { error: waitMessage(error.code) });
      return;
    }
    outgoing.set(remote.id, { kind: 'device', peer, fileName, size });
    sendJSON(res, 200, { offerId: remote.id });
    return;
  }

  const sendData = url.pathname.match(/^\/api\/send\/([^/]+)$/);
  if (sendData && req.method === 'PUT') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Send from the CrossSend window on this computer.' });
      return;
    }
    const record = outgoing.get(sendData[1]);
    if (!record) {
      sendJSON(res, 404, { error: 'This send expired. Try again.' });
      return;
    }
    if (record.kind === 'guest') {
      const offer = offers.get(sendData[1]);
      pipeToOutbox(req, res, {
        guestId: record.guestId,
        fileName: record.fileName,
        size: record.size,
        offer,
      });
      outgoing.delete(sendData[1]);
      return;
    }
    try {
      const result = await streamToPeer(req, record.peer, sendData[1], record.size);
      outgoing.delete(sendData[1]);
      sendJSON(res, 200, result);
    } catch (error) {
      if (!res.writableEnded) sendJSON(res, 502, { error: error.message || 'The transfer stopped.' });
    }
    return;
  }

  const decision = url.pathname.match(/^\/api\/inbox\/([^/]+)\/(accept|decline)$/);
  if (decision && req.method === 'POST') {
    if (!isLoopback(req)) {
      sendJSON(res, 403, { error: 'Accept the file on this computer.' });
      return;
    }
    const offer = offers.get(decision[1]);
    if (!offer || offer.direction !== 'in') {
      sendJSON(res, 404, { error: 'That file is no longer waiting.' });
      return;
    }
    if (decision[2] === 'decline') {
      setOfferStatus(offer, 'declined');
      sendJSON(res, 200, { ok: true });
      return;
    }
    const free = freeBytes();
    if (free != null && offer.size > free) {
      sendJSON(res, 409, { error: `Needs ${formatBytes(offer.size)}. This computer has ${formatBytes(free)} free.` });
      return;
    }
    setOfferStatus(offer, 'accepted');
    sendJSON(res, 200, { ok: true });
    return;
  }

  if (url.pathname === '/api/guests' && req.method === 'POST') {
    const body = await readBody(req);
    const name = String(body.name || 'Phone').trim().slice(0, 40) || 'Phone';
    const clientId = String(body.clientId || '').trim().slice(0, 80);
    if (guests.size >= 20) {
      const oldest = [...guests.values()].sort((a, b) => a.lastSeen - b.lastSeen)[0];
      if (oldest) guests.delete(oldest.id);
    }
    for (const [id, existing] of guests) {
      const samePhone = clientId && existing.clientId === clientId;
      const sameName = existing.name === name;
      if (samePhone || sameName) guests.delete(id);
    }
    const guest = {
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      name,
      clientId: clientId || '',
      lastSeen: Date.now(),
    };
    guests.set(guest.id, guest);
    sendJSON(res, 200, { id: guest.id, token: guest.token, hostName: me.name });
    return;
  }

  if (url.pathname === '/api/guest/leave' && req.method === 'POST') {
    const guest = guestFrom(req);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    guests.delete(guest.id);
    closeSseClients(guest.id);
    sendJSON(res, 200, { ok: true });
    return;
  }

  if (url.pathname === '/api/guest/ping' && req.method === 'POST') {
    const guest = guestFrom(req);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    guest.lastSeen = Date.now();
    if (req.url.includes('name=')) {
      // name updates arrive as JSON below
    }
    const body = await readBody(req).catch(() => ({}));
    if (body.name) guest.name = String(body.name).trim().slice(0, 40) || guest.name;
    sendJSON(res, 200, { ok: true, hostName: me.name });
    return;
  }

  if (url.pathname === '/api/guest/events' && req.method === 'GET') {
    const token = url.searchParams.get('token');
    const guest = [...guests.values()].find((item) => item.token === token);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    guest.lastSeen = Date.now();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('\n');
    const client = { res, guestId: guest.id };
    sseClients.add(client);
    const mine = [...offers.values()]
      .filter((offer) => offer.direction === 'out-guest' && offer.guestId === guest.id && ['pending', 'accepted', 'receiving'].includes(offer.status))
      .map(publicOffer);
    res.write(`event: inbox\ndata: ${JSON.stringify(mine)}\n\n`);
    req.on('close', () => sseClients.delete(client));
    return;
  }

  if (url.pathname === '/api/guest/peers' && req.method === 'GET') {
    const guest = guestFrom(req);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    guest.lastSeen = Date.now();
    const now = Date.now();
    const phones = [...guests.values()]
      .filter((item) => item.id !== guest.id && now - item.lastSeen < 8000)
      .map((item) => ({ id: item.id, name: item.name, kind: 'phone' }));
    sendJSON(res, 200, {
      peers: [{ id: me.id, name: me.name, kind: 'computer' }, ...phones],
    });
    return;
  }

  if (url.pathname === '/api/guest/saves' && req.method === 'GET') {
    const guest = guestFrom(req);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    const files = [...outbox.values()]
      .filter((item) => item.guestId === guest.id)
      .map((item) => ({
        id: item.id,
        name: item.fileName,
        size: item.size,
        sizeLabel: formatBytes(item.size),
      }));
    sendJSON(res, 200, { files });
    return;
  }

  if (url.pathname === '/api/guest/inbox' && req.method === 'GET') {
    const guest = guestFrom(req);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    const mine = [...offers.values()]
      .filter((offer) => offer.direction === 'out-guest' && offer.guestId === guest.id && ['pending', 'accepted', 'receiving'].includes(offer.status))
      .map(publicOffer);
    sendJSON(res, 200, { inbox: mine });
    return;
  }

  if (url.pathname === '/api/guest/offers' && req.method === 'POST') {
    const guest = guestFrom(req);
    if (!guest) {
      sendJSON(res, 401, { error: 'Rejoin this computer from the phone.' });
      return;
    }
    guest.lastSeen = Date.now();
    const left = watchClient(req, res);
    const body = await readBody(req);
    const targetId = body.to ? String(body.to) : '';
    if (targetId && targetId !== me.id) {
      const target = guests.get(targetId);
      if (!target || Date.now() - target.lastSeen > 8000) {
        sendJSON(res, 404, { error: 'That phone left. Ask them to open CrossSend again.' });
        return;
      }
      const relay = createIncoming({
        fromId: guest.id,
        fromName: guest.name,
        fileName: body.name,
        size: Number(body.size),
        guestId: target.id,
        guestToken: guest.token,
        direction: 'out-guest',
      });
      try {
        await waitForGuestAccept(relay, left);
      } catch (error) {
        sendJSON(res, error.code === 'declined' ? 409 : 408, { error: waitMessage(error.code) });
        return;
      }
      sendJSON(res, 200, { offerId: relay.id });
      return;
    }
    const offer = createIncoming({
      fromId: guest.id,
      fromName: guest.name,
      fileName: body.name,
      size: Number(body.size),
      guestId: guest.id,
      guestToken: guest.token,
    });
    try {
      await waitForHostAccept(offer, left);
    } catch (error) {
      sendJSON(res, error.code === 'declined' ? 409 : 408, { error: waitMessage(error.code) });
      return;
    }
    sendJSON(res, 200, { offerId: offer.id });
    return;
  }

  const guestData = url.pathname.match(/^\/api\/guest\/offers\/([^/]+)\/data$/);
  if (guestData && req.method === 'PUT') {
    const guest = guestFrom(req);
    const offer = offers.get(guestData[1]);
    if (!guest || !offer || offer.guestToken !== guest.token) {
      sendJSON(res, 403, { error: 'This transfer is not yours.' });
      return;
    }
    if (offer.direction === 'out-guest' && offer.fromId === guest.id) {
      pipeToOutbox(req, res, {
        guestId: offer.guestId,
        fileName: offer.fileName,
        size: offer.size,
        offer,
      });
      return;
    }
    if (offer.direction !== 'in') {
      sendJSON(res, 403, { error: 'This transfer is not yours.' });
      return;
    }
    await receiveFile(req, res, offer);
    return;
  }

  const guestDecision = url.pathname.match(/^\/api\/guest\/offers\/([^/]+)\/(accept|decline)$/);
  if (guestDecision && req.method === 'POST') {
    const guest = guestFrom(req);
    const offer = offers.get(guestDecision[1]);
    if (!guest || !offer || offer.guestId !== guest.id) {
      sendJSON(res, 403, { error: 'This transfer is not yours.' });
      return;
    }
    if (guestDecision[2] === 'decline') setOfferStatus(offer, 'declined');
    else setOfferStatus(offer, 'accepted');
    sendJSON(res, 200, { ok: true });
    return;
  }

  const guestFile = url.pathname.match(/^\/api\/guest\/files\/([^/]+)$/);
  if (guestFile && req.method === 'GET') {
    const guest = [...guests.values()].find((item) => item.token === url.searchParams.get('token'));
    const item = outbox.get(guestFile[1]);
    if (!guest || !item || item.guestId !== guest.id) {
      sendJSON(res, 404, { error: 'That file is gone. Ask them to send it again.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': item.size,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(item.fileName)}"`,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(item.filePath).pipe(res).on('close', () => {
      fs.rm(item.filePath, { force: true }, () => {});
      outbox.delete(item.id);
    });
    return;
  }

  sendJSON(res, 404, { error: 'Not found' });
}

function guestFrom(req) {
  const header = req.headers['x-ferry-guest'];
  if (!header) return null;
  return [...guests.values()].find((guest) => guest.token === header) || null;
}

function waitMessage(code) {
  if (code === 'declined') return 'They declined.';
  if (code === 'cancelled') return 'Send cancelled.';
  if (code === 'timeout' || code === 'expired') return 'They did not answer.';
  return 'The transfer stopped.';
}

function waitForHostAccept(offer, left) {
  return waitForStatus(offer, left);
}

function waitForGuestAccept(offer, left) {
  return waitForStatus(offer, left);
}

function waitForStatus(offer, left) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (left()) {
        clearInterval(timer);
        if (offer.status === 'pending') setOfferStatus(offer, 'cancelled');
        reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }));
        return;
      }
      if (offer.status === 'accepted') {
        clearInterval(timer);
        resolve(offer);
        return;
      }
      if (['declined', 'expired', 'cancelled', 'failed'].includes(offer.status)) {
        clearInterval(timer);
        reject(Object.assign(new Error(offer.status), { code: offer.status }));
        return;
      }
      if (Date.now() - started > 90_000) {
        clearInterval(timer);
        setOfferStatus(offer, 'expired');
        reject(Object.assign(new Error('timeout'), { code: 'timeout' }));
      }
    }, 300);
  });
}

async function handlePeerApi(req, res, url) {
  if (url.pathname === '/v1/hello' && req.method === 'GET') {
    if (!visible) {
      sendJSON(res, 404, { error: 'CrossSend on this computer is hidden.' });
      return;
    }
    sendJSON(res, 200, { id: me.id, name: me.name, port: httpPort });
    return;
  }

  if (url.pathname === '/v1/offers' && req.method === 'POST') {
    if (!visible) {
      sendJSON(res, 403, { error: 'CrossSend on this computer is hidden.' });
      return;
    }
    const body = await readBody(req);
    const offer = createIncoming({
      id: body.id,
      fromId: body.from?.id,
      fromName: body.from?.name,
      fileName: body.file?.name,
      size: body.file?.size,
    });
    sendJSON(res, 200, { id: offer.id, status: offer.status });
    return;
  }

  const offerPath = url.pathname.match(/^\/v1\/offers\/([^/]+)$/);
  if (offerPath && req.method === 'GET') {
    const offer = offers.get(offerPath[1]);
    if (!offer) {
      sendJSON(res, 404, { error: 'That file is no longer waiting.' });
      return;
    }
    sendJSON(res, 200, { id: offer.id, status: offer.status, received: offer.received || 0, size: offer.size });
    return;
  }

  if (offerPath && req.method === 'DELETE') {
    const offer = offers.get(offerPath[1]);
    if (offer && offer.status === 'pending') setOfferStatus(offer, 'cancelled');
    sendJSON(res, 200, { ok: true });
    return;
  }

  const dataPath = url.pathname.match(/^\/v1\/offers\/([^/]+)\/data$/);
  if (dataPath && req.method === 'PUT') {
    const offer = offers.get(dataPath[1]);
    await receiveFile(req, res, offer);
    return;
  }

  sendJSON(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${httpPort || DEFAULT_HTTP_PORT}`);
  try {
    if (url.pathname.startsWith('/v1/')) {
      await handlePeerApi(req, res, url);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      await handleLocalApi(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJSON(res, 405, { error: 'Method not allowed' });
      return;
    }
    const safe = decodeURIComponent(url.pathname);
    if (safe.includes('..')) {
      sendJSON(res, 404, { error: 'Not found' });
      return;
    }
    serveStatic(req, res, safe);
  } catch (error) {
    if (!res.writableEnded) sendJSON(res, error.status || 500, { error: error.message || 'Something went wrong.' });
  }
});

server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;

function listen(port) {
  server.listen(port, '0.0.0.0');
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' && !process.env.FERRY_PORT) {
    httpPort += 1;
    listen(httpPort);
    return;
  }
  console.error(error.message);
  process.exit(1);
});

server.on('listening', () => {
  httpPort = server.address().port;
  startDiscovery();
  const phone = lanAddresses()[0]?.address;
  console.log('');
  console.log('CrossSend is ready');
  console.log(`This computer  http://127.0.0.1:${httpPort}`);
  if (phone) console.log(`On a phone     http://${phone}:${httpPort}`);
  console.log(`Saves to       ${inboxDir}`);
  if (process.platform === 'win32') {
    console.log('Windows Firewall: if a phone cannot open that address, allow CrossSend.exe when Windows asks,');
    console.log('or run CrossSend.exe as administrator once so it can add the firewall rule itself.');
  }
  console.log('');
  openBrowser(`http://127.0.0.1:${httpPort}`);
  if (process.platform === 'win32') ensureWindowsFirewall().catch(() => {});
});

// On Windows, an unsigned app binding to the LAN is blocked by Windows Firewall until allowed.
// First run asks once (UAC) to add a program-scoped inbound rule for this exact CrossSend.exe.
function ensureWindowsFirewall() {
  if (process.env.FERRY_NO_FIREWALL === '1') return Promise.resolve();
  const marker = path.join(dataDir, 'firewall-rule.txt');
  const exe = process.execPath;
  try {
    if (fs.readFileSync(marker, 'utf8').trim() === exe) return Promise.resolve();
  } catch {}
  const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
  const ps1 = path.join(dataDir, 'allow-firewall.ps1');
  try {
    fs.writeFileSync(ps1, [
      "$ErrorActionPreference = 'Stop'",
      "Get-NetFirewallRule -DisplayName 'CrossSend' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue",
      `New-NetFirewallRule -DisplayName 'CrossSend' -Direction Inbound -Program ${quote(exe)} -Action Allow -Profile Any -Enabled True | Out-Null`,
    ].join('\r\n'));
  } catch {
    return Promise.resolve();
  }
  const inner = `Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',${quote(ps1)} | ForEach-Object { exit $_.ExitCode }`;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', inner], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      resolve();
      return;
    }
    child.on('error', () => resolve());
    child.on('exit', (code) => {
      if (code === 0) {
        try { fs.writeFileSync(marker, exe); } catch {}
        console.log('Windows Firewall: CrossSend is allowed on Wi-Fi and other networks.');
      } else {
        console.log('Windows Firewall: rule was not added. Phones can only join after CrossSend.exe is allowed.');
      }
      resolve();
    });
  });
}

function openBrowser(url) {
  if (process.env.FERRY_NO_OPEN === '1') return;
  const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

listen(httpPort);
