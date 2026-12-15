#!/usr/bin/env node
// CrossSend analytics + email list report.
// - GitHub release download counts work immediately (public repo, no credentials).
// - GA4 unique visitors / events and Firestore subscribers need a Google service account:
//   GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json npm run analytics
//   Optional: GA4_PROPERTY_ID=123456789 (otherwise auto-detected if the account can see one property).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { firebaseConfig } from '../analytics-config.js';

const REPO = 'rohitmishra98/crosssend';
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || firebaseConfig?.projectId || 'crosssend-x';
const DAYS = Number((process.argv.find((arg) => arg.startsWith('--days=')) || '').split('=')[1]) || 28;
const saPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

async function githubReleases() {
  const headers = { 'User-Agent': 'CrossSend-analytics-report', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, { headers });
  if (!response.ok) throw new Error(`GitHub API HTTP ${response.status}`);
  return response.json();
}

async function printDownloads() {
  console.log('== GitHub release downloads ==');
  const releases = await githubReleases();
  const totals = new Map();
  let any = false;
  for (const release of releases) {
    if (!release.assets?.length) continue;
    any = true;
    console.log(`${release.tag_name}${release.prerelease ? ' (pre-release)' : ''}${release.draft ? ' (draft)' : ''} — published ${release.published_at || 'not yet'}`);
    for (const asset of release.assets) {
      console.log(`  ${asset.name.padEnd(24)} ${String(asset.download_count).padStart(5)} downloads`);
      totals.set(asset.name, (totals.get(asset.name) || 0) + asset.download_count);
    }
  }
  if (!any) console.log('  No releases with assets yet.');
  if (totals.size) {
    console.log('  Totals:');
    for (const [name, count] of totals) console.log(`    ${name.padEnd(24)} ${String(count).padStart(5)}`);
  }
  console.log('  Note: GitHub counts actual file downloads; it includes your own test downloads.');
  console.log('');
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function serviceAccountToken(sa) {
  const scopes = [
    'https://www.googleapis.com/auth/datastore',
    'https://www.googleapis.com/auth/analytics.readonly',
  ].join(' ');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify({
    iss: sa.client_email,
    scope: scopes,
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const assertion = `${unsigned}.${signer.sign(sa.private_key).toString('base64url')}`;
  const response = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Google token error: ${body.error_description || body.error || response.status}`);
  return body.access_token;
}

function decodeFirestoreValue(value) {
  if (!value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in value) return decodeFirestoreFields(value.mapValue.fields);
  return null;
}

function decodeFirestoreFields(fields = {}) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) out[key] = decodeFirestoreValue(value);
  return out;
}

async function firestoreList(token, collection) {
  const docs = [];
  let pageToken = '';
  const project = process.env.FIREBASE_PROJECT_ID || PROJECT_ID;
  do {
    const params = new URLSearchParams({ pageSize: '300' });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/${encodeURIComponent(collection)}?${params}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`Firestore ${collection}: HTTP ${response.status} ${body.error?.message || ''}`.trim());
    }
    for (const doc of body.documents || []) docs.push(decodeFirestoreFields(doc.fields));
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function analyticsAdmin(token, path, params = {}) {
  const url = `https://analyticsadmin.googleapis.com/v1beta/${path}?${new URLSearchParams(params)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GA4 Admin API: HTTP ${response.status} ${body.error?.message || ''}`.trim());
  return body;
}

async function resolvePropertyId(token) {
  const explicit = (process.env.GA4_PROPERTY_ID || '').replace(/^properties\//, '');
  if (explicit) return explicit;
  const summaries = await analyticsAdmin(token, 'accountSummaries', { pageSize: '200' });
  const properties = [];
  for (const account of summaries.accountSummaries || []) {
    for (const property of account.propertySummaries || []) {
      properties.push({ id: String(property.property || '').replace(/^properties\//, ''), name: property.displayName || '' });
    }
  }
  if (properties.length === 1) return properties[0].id;
  if (properties.length > 1) {
    console.log('GA4 properties visible to this service account:');
    for (const property of properties) console.log(`  ${property.id}  ${property.name}`);
    console.log('Set GA4_PROPERTY_ID=... to pick one.');
  }
  return '';
}

async function gaRunReport(token, propertyId, body) {
  const response = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GA4 Data API: HTTP ${response.status} ${payload.error?.message || ''}`.trim());
  return payload;
}

async function printGa4(token) {
  console.log('== Google Analytics 4 ==');
  const propertyId = await resolvePropertyId(token);
  if (!propertyId) {
    console.log('  No GA4 property found. Set GA4_PROPERTY_ID (Admin -> Property details -> Property ID).');
    console.log('  Also add the service account email as a Viewer on the GA4 property.');
    console.log('');
    return;
  }
  const end = new Date();
  const start = new Date(Date.now() - (DAYS - 1) * 86400000);
  const dateRanges = [{ startDate: isoDate(start), endDate: isoDate(end) }];
  const totals = await gaRunReport(token, propertyId, {
    dateRanges,
    metrics: [
      { name: 'totalUsers' },
      { name: 'newUsers' },
      { name: 'sessions' },
      { name: 'screenPageViews' },
    ],
  });
  const values = {};
  (totals.metricHeaders || []).forEach((header, index) => {
    values[header.name] = totals.rows?.[0]?.metricValues?.[index]?.value || '0';
  });
  console.log(`  Last ${DAYS} days (${dateRanges[0].startDate} to ${dateRanges[0].endDate}) — property ${propertyId}`);
  console.log(`  Unique visitors: ${values.totalUsers}   New users: ${values.newUsers}   Sessions: ${values.sessions}   Page views: ${values.screenPageViews}`);
  const events = await gaRunReport(token, propertyId, {
    dateRanges,
    dimensions: [{ name: 'eventName' }],
    metrics: [{ name: 'eventCount' }],
    orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
    limit: 50,
  });
  console.log('  Events:');
  for (const row of events.rows || []) {
    console.log(`    ${String(row.dimensionValues?.[0]?.value || '').padEnd(20)} ${row.metricValues?.[0]?.value || '0'}`);
  }
  console.log('');
}

async function printFirestore(token) {
  console.log('== Email + feedback (Firestore) ==');
  const project = process.env.FIREBASE_PROJECT_ID || PROJECT_ID;
  const subscribers = await firestoreList(token, 'newsletter_subscribers');
  subscribers.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  console.log(`  Newsletter subscribers: ${subscribers.length}`);
  for (const row of subscribers) {
    const meta = [row.source, row.platform].filter(Boolean).join('/');
    console.log(`    ${row.email || '(no email)'}${meta ? `  [${meta}]` : ''}  ${formatDate(row.createdAt)}`);
  }
  const feedback = await firestoreList(token, 'feedback');
  console.log(`  Feedback entries: ${feedback.length}`);
  console.log(`  Console: https://console.firebase.google.com/project/${project}/firestore/data`);
  console.log('');
}

function printSetupHelp() {
  console.log('No Google service account configured, so GA4 visitors and email list were skipped.');
  console.log('View them now:');
  console.log(`  GA4 reports:    https://analytics.google.com/analytics/web/  (measurement ID ${firebaseConfig?.measurementId || 'not set'})`);
  console.log(`  Firestore data: https://console.firebase.google.com/project/${PROJECT_ID}/firestore/data`);
  console.log('');
  console.log('To print GA4 visitors/events and Firestore subscribers in this terminal:');
  console.log(`  1. Firebase console -> project ${PROJECT_ID} -> Project settings -> Service accounts -> Generate new private key.`);
  console.log('     Save that JSON outside the repo, then:');
  console.log('       GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json npm run analytics');
  console.log('  2. For GA4 visitors: Analytics Admin -> Property access management -> add the service account email as Viewer,');
  console.log('     and set GA4_PROPERTY_ID (Admin -> Property details -> Property ID).');
  console.log('');
}

async function main() {
  try {
    await printDownloads();
  } catch (error) {
    console.log(`== GitHub release downloads ==\n  Could not read GitHub releases: ${error.message}\n`);
  }
  if (!saPath) {
    printSetupHelp();
    return;
  }
  let token;
  let sa;
  try {
    sa = JSON.parse(fs.readFileSync(saPath, 'utf8'));
    token = await serviceAccountToken(sa);
  } catch (error) {
    console.log(`== Google credentials ==\n  Could not load service account: ${error.message}\n`);
    printSetupHelp();
    return;
  }
  try {
    await printGa4(token);
  } catch (error) {
    console.log(`== Google Analytics 4 ==\n  ${error.message}`);
    console.log(`  If this is permission denied, add ${sa.client_email} as a Viewer in GA4 property access.\n`);
  }
  try {
    await printFirestore(token);
  } catch (error) {
    console.log(`== Email + feedback (Firestore) ==\n  ${error.message}`);
    console.log(`  If this is permission denied, use the Firebase console link or give the service account Firestore read access.\n`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
