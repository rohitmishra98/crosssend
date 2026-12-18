// Verifies the generated SEO/AEO pages, structured data, internal links,
// sitemap, robots.txt, llms.txt, OG image, and published-file hygiene.
// Usage: npm run verify:seo   (run npm run build:seo first after content edits)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, OG_IMAGE_ALT, UPDATED, DOWNLOAD_URLS } from './seo-pages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

const fail = (message) => failures.push(message);
const relFile = (rel) => path.join(root, rel);
const exists = (rel) => fs.existsSync(relFile(rel));
const read = (rel) => fs.readFileSync(relFile(rel), 'utf8');

let config;
try {
  config = JSON.parse(read('site.config.json'));
} catch (error) {
  console.error(`Invalid site.config.json: ${error.message}`);
  process.exit(1);
}
const SITE = String(config.siteUrl || '').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(SITE)) {
  console.error(`Invalid siteUrl in site.config.json: "${config.siteUrl}"`);
  process.exit(1);
}

const DEPLOYED = new Set([
  'index.html',
  'style.css',
  'landing.js',
  'analytics.js',
  'analytics-config.js',
  'guide.js',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  '404.html',
  'favicon.svg',
  'favicon.ico',
  'apple-touch-icon.png',
  'og.png',
  ...PAGES.map((page) => path.posix.join(page.path, 'index.html')),
]);
for (const rel of DEPLOYED) check(exists(rel), `missing published file: ${rel}`);

function decodeEntities(value = '') {
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}
function plainText(html = '') {
  return decodeEntities(String(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function meta(html, key) {
  const re = new RegExp(`<meta\\s+(?:name|property)="${key}"\\s+content="([^"]*)"`, 'i');
  return decodeEntities((html.match(re) || [])[1] || '');
}
function titleOf(html) {
  return plainText((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
}
function canonicalOf(html) {
  return decodeEntities((html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/) || [])[1] || '');
}
function h1Of(html) {
  return plainText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '');
}
function jsonLdOf(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return blocks.map((block) => {
    try {
      return JSON.parse(block[1]);
    } catch (error) {
      fail(`invalid JSON-LD: ${error.message}`);
      return null;
    }
  }).filter(Boolean);
}
function faqFromHtml(html, sectionClass) {
  const section = (html.match(new RegExp(`<section class="${sectionClass}"[\\s\\S]*?<\\/section>`)) || [])[0] || '';
  const questions = [...section.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map((m) => plainText(m[1]));
  const answers = [...section.matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map((m) => plainText(m[1]));
  return questions.map((q, index) => ({ q, a: answers[index] || '' }));
}
function faqFromSchema(graph) {
  const node = (graph['@graph'] || []).find((item) => item['@type'] === 'FAQPage');
  if (!node) return [];
  return (node.mainEntity || []).map((item) => ({
    q: item.name,
    a: item.acceptedAnswer?.text || '',
  }));
}
function checkReferences(nodes, rel) {
  const defined = new Set(nodes.filter((node) => node && node['@id']).map((node) => node['@id']));
  const refs = [];
  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === '@id') {
      refs.push(value['@id']);
      return;
    }
    Object.values(value).forEach(walk);
  };
  walk(nodes);
  for (const id of refs) check(defined.has(id), `${rel}: JSON-LD references missing @id ${id}`);
}

const titleSeen = new Map();
const descriptionSeen = new Map();
function checkUnique(kind, value, rel, seen) {
  if (!value) return;
  if (seen.has(value)) fail(`${rel}: duplicate ${kind} also used by ${seen.get(value)}`);
  else seen.set(value, rel);
}

function checkGraph(graph, page, html, rel, canonical) {
  check(graph['@context'] === 'https://schema.org', `${rel}: JSON-LD @context must be schema.org`);
  const nodes = Array.isArray(graph['@graph']) ? graph['@graph'] : [];
  check(nodes.length > 0, `${rel}: JSON-LD @graph is empty`);
  const byType = (type) => nodes.find((node) => node['@type'] === type);
  for (const required of ['Organization', 'Person', 'WebSite', 'BreadcrumbList']) {
    check(Boolean(byType(required)), `${rel}: JSON-LD missing ${required}`);
  }
  checkReferences(nodes, rel);

  const expectedPageType = page.schemaType === 'collection' ? 'CollectionPage' : page.schemaType === 'about' ? 'AboutPage' : 'WebPage';
  const webpage = byType(expectedPageType);
  check(Boolean(webpage), `${rel}: JSON-LD missing ${expectedPageType}`);
  if (webpage) {
    check(webpage.url === canonical, `${rel}: WebPage url does not match canonical`);
    check(webpage.name === page.h1, `${rel}: WebPage name does not match H1`);
    check(webpage.description === page.description, `${rel}: WebPage description mismatch`);
    check(webpage.dateModified === page.updated, `${rel}: WebPage dateModified mismatch`);
  }

  const breadcrumb = byType('BreadcrumbList');
  if (breadcrumb) {
    const items = breadcrumb.itemListElement || [];
    check(items.length >= 2, `${rel}: BreadcrumbList needs at least Home + current page`);
    check(items.at(-1)?.item === canonical, `${rel}: last breadcrumb item must be the canonical URL`);
    for (const item of items) check(String(item.item || '').startsWith(`${SITE}/`), `${rel}: breadcrumb URL is not absolute under SITE`);
  }

  if (page.schemaType === 'guide') {
    const article = nodes.find((node) => node['@type'] === 'Article');
    if (!article) fail(`${rel}: guide pages need an Article node`);
    else {
      check(article.headline === page.h1, `${rel}: Article headline does not match H1`);
      check(article.description === page.description, `${rel}: Article description mismatch`);
      check(article.image === `${SITE}/og.png`, `${rel}: Article image must be ${SITE}/og.png`);
      check(article.datePublished === page.updated, `${rel}: Article datePublished mismatch`);
      check(article.dateModified === page.updated, `${rel}: Article dateModified mismatch`);
      check(article.isAccessibleForFree === true, `${rel}: Article should be isAccessibleForFree`);
    }
  }

  if (page.howto?.steps?.length) {
    const howto = nodes.find((node) => node['@type'] === 'HowTo');
    if (!howto) fail(`${rel}: HowTo node missing`);
    else {
      check(howto.step?.length === page.howto.steps.length, `${rel}: HowTo step count mismatch`);
      (howto.step || []).forEach((step, index) => {
        check(step.name === page.howto.steps[index]?.name, `${rel}: HowTo step ${index + 1} name mismatch`);
        check(step.text === page.howto.steps[index]?.text, `${rel}: HowTo step ${index + 1} text mismatch`);
      });
    }
  }

  if (page.faq?.length) {
    const schemaFaq = faqFromSchema(graph);
    const visibleFaq = faqFromHtml(html, 'guide-faq');
    check(schemaFaq.length === page.faq.length, `${rel}: FAQPage count mismatch`);
    check(JSON.stringify(schemaFaq) === JSON.stringify(visibleFaq), `${rel}: FAQPage must mirror the visible FAQ exactly`);
  }
}

function checkInternalLinks(html, rel, label) {
  for (const match of html.matchAll(/\b(href|src)="([^"]*)"/g)) {
    const raw = decodeEntities(match[2]).trim();
    if (!raw) {
      fail(`${label}: empty ${match[1]} attribute`);
      continue;
    }
    if (/^(https?:)?\/\//i.test(raw) || /^(mailto:|data:|javascript:)/i.test(raw)) continue;
    let url;
    try {
      url = new URL(raw, `https://seo-check.invalid/${rel}`);
    } catch {
      fail(`${label}: malformed local URL "${raw}"`);
      continue;
    }
    let target = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (target === '' || target.endsWith('/')) target += 'index.html';
    if (!DEPLOYED.has(target)) {
      fail(`${label}: local link "${raw}" resolves to undeployed file "${target}"`);
      continue;
    }
    if (url.hash) {
      const id = decodeURIComponent(url.hash.slice(1));
      if (target.endsWith('.html') && !read(target).includes(`id="${id}"`)) {
        fail(`${label}: anchor "#${id}" not found in ${target}`);
      }
    }
  }
}

// --- Landing page -----------------------------------------------------------
const landing = read('index.html');
const landingCanonical = `${SITE}/`;
check(canonicalOf(landing) === landingCanonical, `index.html: canonical must be ${landingCanonical} (from site.config.json)`);
check(meta(landing, 'og:url') === landingCanonical, `index.html: og:url must be ${landingCanonical}`);
check(meta(landing, 'og:image') === `${SITE}/og.png`, 'index.html: og:image must point at og.png');
check(meta(landing, 'twitter:image') === `${SITE}/og.png`, 'index.html: twitter:image must point at og.png');
check(meta(landing, 'twitter:card') === 'summary_large_image', 'index.html: twitter:card should be summary_large_image');
check(meta(landing, 'og:image:width') === '1200' && meta(landing, 'og:image:height') === '630', 'index.html: OG image dimensions must be 1200x630');
check(meta(landing, 'og:image:alt') === OG_IMAGE_ALT, 'index.html: og:image:alt mismatch');
check(/^index,follow/.test(meta(landing, 'robots')), 'index.html: robots meta should allow indexing');
check(landing.includes('Made with ❤️🚀 in India'), 'index.html: footer credit line changed');
check(landing.includes('A Product by Fynlo Labs - Rohit Mishra'), 'index.html: footer byline changed');
check(landing.includes('id="troubleshooting"') && landing.includes('xattr -dr com.apple.quarantine'), 'index.html: troubleshooting steps missing');
check(landing.includes('href="guides/"') && landing.includes('href="alternatives/"') && landing.includes('href="privacy/"'), 'index.html: guide/comparison/privacy links missing');
check(!landing.includes('<dt>Mac won'), 'index.html: Mac warning must stay in troubleshooting, not FAQ');
check(landing.includes('<html lang="en">'), 'index.html: missing lang="en"');

const landingGraphs = jsonLdOf(landing);
const landingGraph = landingGraphs[0] || { '@graph': [] };
const landingNodes = landingGraph['@graph'] || [];
const landingTypes = new Set(landingNodes.map((node) => node['@type']));
for (const type of ['Organization', 'Person', 'WebSite', 'WebPage', 'SoftwareApplication', 'FAQPage']) {
  check(landingTypes.has(type), `index.html: JSON-LD missing ${type}`);
}
const software = landingNodes.find((node) => node['@type'] === 'SoftwareApplication');
check(software?.offers?.price === '0', 'index.html: SoftwareApplication offer price should be 0');
check(software?.downloadUrl === 'https://github.com/rohitmishra98/crosssend/releases/latest', 'index.html: SoftwareApplication downloadUrl mismatch');
checkReferences(landingNodes, 'index.html');
const allowedExternalSchemaUrls = new Set([
  'https://schema.org',
  'https://github.com/rohitmishra98',
  'https://github.com/rohitmishra98/crosssend',
  'https://github.com/rohitmishra98/crosssend/releases/latest',
]);
const schemaUrlStrings = [];
const collectSchemaStrings = (value) => {
  if (typeof value === 'string') {
    if (/^https?:\/\//.test(value)) schemaUrlStrings.push(value);
    return;
  }
  if (Array.isArray(value)) value.forEach(collectSchemaStrings);
  else if (value && typeof value === 'object') Object.values(value).forEach(collectSchemaStrings);
};
collectSchemaStrings(landingGraph);
for (const url of schemaUrlStrings) {
  if (!url.startsWith(`${SITE}/`) && !allowedExternalSchemaUrls.has(url)) {
    fail(`index.html: JSON-LD URL "${url}" does not use the configured site origin ${SITE}`);
  }
}
const landingVisibleFaq = faqFromHtml(landing, 'faq');
const landingSchemaFaq = faqFromSchema(landingGraph);
check(landingVisibleFaq.length >= 5, 'index.html: FAQ should have at least 5 questions');
check(JSON.stringify(landingVisibleFaq) === JSON.stringify(landingSchemaFaq), 'index.html: FAQPage JSON-LD must mirror the visible FAQ exactly');
const landingTitle = titleOf(landing);
const landingDescription = meta(landing, 'description');
check(landingTitle.length >= 30 && landingTitle.length <= 70, `index.html: title length ${landingTitle.length} out of 30–70`);
check(landingDescription.length >= 70 && landingDescription.length <= 165, `index.html: description length ${landingDescription.length} out of 70–165`);
checkUnique('title', landingTitle, 'index.html', titleSeen);
checkUnique('description', landingDescription, 'index.html', descriptionSeen);
check(landing.includes(`<meta property="og:title" content="${titleOf(landing).replace(/&/g, '&amp;')}">`) || meta(landing, 'og:title') === landingTitle, 'index.html: og:title mismatch');
check(meta(landing, 'og:description') === landingDescription, 'index.html: og:description mismatch');
check(landing.includes('src="landing.js"'), 'index.html: landing.js script missing');
check(!landing.includes('{{root}}') && !landing.includes('{{cards}}'), 'index.html: template placeholders leaked');
checkInternalLinks(landing, 'index.html', 'index.html');

// --- Generated pages --------------------------------------------------------
for (const page of PAGES) {
  const rel = path.posix.join(page.path, 'index.html');
  if (!exists(rel)) continue;
  const html = read(rel);
  const canonical = `${SITE}/${page.path}`;
  const title = titleOf(html);
  const description = meta(html, 'description');
  const depth = page.path.split('/').filter(Boolean).length;
  const prefix = '../'.repeat(depth);

  check(html.includes('<html lang="en">'), `${rel}: missing lang="en"`);
  check(title === page.title, `${rel}: title mismatch with seo-pages.mjs`);
  check(description === page.description, `${rel}: description mismatch with seo-pages.mjs`);
  check(title.length >= 30 && title.length <= 70, `${rel}: title length ${title.length} out of 30–70`);
  check(description.length >= 70 && description.length <= 165, `${rel}: description length ${description.length} out of 70–165`);
  checkUnique('title', title, rel, titleSeen);
  checkUnique('description', description, rel, descriptionSeen);
  check(canonicalOf(html) === canonical, `${rel}: canonical must be ${canonical}`);
  check(h1Of(html) === page.h1, `${rel}: H1 mismatch with seo-pages.mjs`);
  check(/^index,follow/.test(meta(html, 'robots')), `${rel}: robots meta should allow indexing`);
  check(meta(html, 'og:url') === canonical, `${rel}: og:url mismatch`);
  check(meta(html, 'og:image') === `${SITE}/og.png`, `${rel}: og:image mismatch`);
  check(meta(html, 'og:title') === title, `${rel}: og:title mismatch`);
  check(meta(html, 'og:description') === description, `${rel}: og:description mismatch`);
  check(meta(html, 'twitter:image') === `${SITE}/og.png`, `${rel}: twitter:image mismatch`);
  const expectedOgType = page.schemaType === 'guide' ? 'article' : 'website';
  check(meta(html, 'og:type') === expectedOgType, `${rel}: og:type should be ${expectedOgType}`);
  check(html.includes(`<link rel="stylesheet" href="${prefix}style.css">`), `${rel}: stylesheet path should be ${prefix}style.css`);
  check(html.includes(`<script type="module" src="${prefix}guide.js"></script>`), `${rel}: guide.js path should be ${prefix}guide.js`);
  check(html.includes(`<link rel="canonical" href="${canonical}">`), `${rel}: canonical link missing`);
  check(html.includes(`<time datetime="${page.updated}">`), `${rel}: updated date missing`);
  check(html.includes('Rohit Mishra') && html.includes('Fynlo Labs'), `${rel}: author byline missing`);
  check(html.includes('Made with ❤️🚀 in India') && html.includes('A Product by Fynlo Labs - Rohit Mishra'), `${rel}: footer credit changed`);
  check(!html.includes('{{root}}') && !html.includes('{{cards}}'), `${rel}: template placeholders leaked`);
  check(html.includes('id="theme-toggle"') && html.includes('crosssend-theme'), `${rel}: theme toggle/pre-paint script missing`);

  const graphs = jsonLdOf(html);
  check(graphs.length === 1, `${rel}: expected exactly one JSON-LD block`);
  if (graphs[0]) checkGraph(graphs[0], page, html, rel, canonical);

  if (page.summary) check(html.includes('class="answer"'), `${rel}: direct-answer box missing`);
  if (page.howto?.steps?.length) check(html.includes('<section class="howto"'), `${rel}: visible HowTo section missing`);
  if (page.sources?.length) {
    for (const source of page.sources) {
      check(html.includes(`href="${source.url.replace(/&/g, '&amp;')}"`), `${rel}: source link missing: ${source.url}`);
    }
  }
  if (page.cta) {
    check(html.includes('data-download="mac"') && html.includes('data-download="windows"'), `${rel}: download CTA missing`);
    check(html.includes('https://github.com/rohitmishra98/crosssend/releases/latest/download/CrossSend.dmg'), `${rel}: Mac download URL missing`);
    check(html.includes('https://github.com/rohitmishra98/crosssend/releases/latest/download/CrossSend-Windows.zip'), `${rel}: Windows download URL missing`);
  }
  checkInternalLinks(html, rel, rel);
}

// --- 404.html ---------------------------------------------------------------
const notFound = read('404.html');
check(notFound.includes('noindex'), '404.html: should be noindex');
check(notFound.includes('Page not found'), '404.html: missing message');
checkInternalLinks(notFound, '404.html', '404.html');

// --- sitemap.xml ------------------------------------------------------------
const sitemap = read('sitemap.xml');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decodeEntities(m[1]));
const expectedLocs = [`${SITE}/`, ...PAGES.map((page) => `${SITE}/${page.path}`)];
check(locs.length === expectedLocs.length, `sitemap.xml: expected ${expectedLocs.length} URLs, found ${locs.length}`);
for (const loc of expectedLocs) check(locs.includes(loc), `sitemap.xml: missing ${loc}`);
check(new Set(locs).size === locs.length, 'sitemap.xml: duplicate URLs');
const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]);
check(lastmods.length === locs.length && lastmods.every((date) => date === UPDATED), `sitemap.xml: every URL should have lastmod ${UPDATED}`);
check(sitemap.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">') && sitemap.includes('</urlset>'), 'sitemap.xml: malformed');

// --- robots.txt -------------------------------------------------------------
const robots = read('robots.txt');
check(robots.includes('User-agent: *') && robots.includes('Allow: /'), 'robots.txt: must allow all crawlers');
check(robots.includes(`Sitemap: ${SITE}/sitemap.xml`), 'robots.txt: Sitemap must match site.config.json');
for (const bot of ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended']) {
  check(robots.includes(`User-agent: ${bot}`), `robots.txt: missing AI crawler allowance for ${bot}`);
}
check(!/Disallow:\s*\/\s*$/m.test(robots), 'robots.txt: must not block the whole site');

// --- llms.txt ---------------------------------------------------------------
const llms = read('llms.txt');
check(llms.startsWith('# CrossSend\n'), 'llms.txt: missing title');
check(llms.includes('> CrossSend is a free app'), 'llms.txt: missing summary');
for (const loc of expectedLocs) check(llms.includes(loc), `llms.txt: missing ${loc}`);
check(llms.includes(DOWNLOAD_URLS.mac) && llms.includes(DOWNLOAD_URLS.windows), 'llms.txt: missing download URLs');
check(llms.includes('not end-to-end encrypted') && llms.includes('same Wi-Fi'), 'llms.txt: key limits missing');

// --- OG image ---------------------------------------------------------------
if (exists('og.png')) {
  const png = fs.readFileSync(relFile('og.png'));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  check(png.length > 8 && png.subarray(0, 8).equals(signature), 'og.png: not a PNG file');
  if (png.length > 24) {
    check(png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, 'og.png: must be 1200x630');
  }
  check(png.length > 10_000 && png.length < 1_000_000, `og.png: unexpected size ${png.length} bytes`);
}

// --- Scripts and analytics guardrails --------------------------------------
const guideJs = read('guide.js');
check(guideJs.includes("initAnalytics({ source: 'guide' })"), 'guide.js: must initialise analytics with source guide');
check(guideJs.includes('bindDownloadLinks()'), 'guide.js: must bind download links');
check(guideJs.includes("trackEvent('theme_change'"), 'guide.js: theme change event missing');
check(!guideJs.includes('page_view'), 'guide.js: must not send a manual page_view');
check(!read('landing.js').includes("trackEvent('page_view'"), 'landing.js: must not send a manual page_view');

if (failures.length) {
  console.error(`SEO verification failed with ${failures.length} problem(s):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`SEO verification passed: ${PAGES.length + 1} pages, sitemap, robots.txt, llms.txt, og.png, JSON-LD and internal links for ${SITE}`);
