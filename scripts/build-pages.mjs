// Generates the static SEO/AEO pages, sitemap, robots.txt, llms.txt and 404 page.
// Usage: npm run build:seo   (SITE_URL env overrides site.config.json)
// Output is committed and deployed as static files by scripts/deploy-landing.sh.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, SITE_NAME, OG_IMAGE_ALT, UPDATED, DOWNLOAD_URLS } from './seo-pages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'site.config.json'), 'utf8'));
const SITE = String(process.env.SITE_URL || config.siteUrl || '').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.?[a-z0-9.-]*$/i.test(SITE) || SITE.endsWith('/')) {
  throw new Error(`Invalid siteUrl in site.config.json: "${SITE}" (expected https://host with no path)`);
}

const AUTHOR_NAME = 'Rohit Mishra';
const ORG_NAME = 'Fynlo Labs';
const GITHUB = 'https://github.com/rohitmishra98';
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function esc(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTags(value = '') {
  return String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const abs = (sitePath = '') => `${SITE}/${sitePath}`.replace(/([^:])\/{2,}/g, '$1/');
const canonicalOf = (page) => `${SITE}/${page.path}`;

const ORG_ID = `${SITE}/#organization`;
const PERSON_ID = `${SITE}/#rohit`;
const WEBSITE_ID = `${SITE}/#website`;

const ORG_NODE = {
  '@type': 'Organization',
  '@id': ORG_ID,
  name: ORG_NAME,
  url: `${SITE}/about/`,
  founder: { '@id': PERSON_ID },
};
const PERSON_NODE = {
  '@type': 'Person',
  '@id': PERSON_ID,
  name: AUTHOR_NAME,
  url: GITHUB,
  worksFor: { '@id': ORG_ID },
};
const WEBSITE_NODE = {
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  name: SITE_NAME,
  url: `${SITE}/`,
  inLanguage: 'en',
  publisher: { '@id': ORG_ID },
};

const HUB = PAGES.find((p) => p.path === 'guides/');
const GUIDE_LABELS = Object.fromEntries((HUB?.collection || []).map((item) => [item.path, item.label]));
const EXTRA_CRUMBS = {
  alternatives: 'Compare tools',
  about: 'About',
  privacy: 'Privacy policy',
};

function crumbsFor(page) {
  const crumbs = [{ name: 'Home', path: '' }];
  if (page.path.startsWith('guides/')) {
    crumbs.push({ name: 'Guides', path: 'guides/' });
    if (page.path !== 'guides/') {
      crumbs.push({ name: GUIDE_LABELS[page.path] || page.h1, path: page.path });
    }
  } else {
    const slug = page.path.replace(/\/$/, '');
    crumbs.push({ name: EXTRA_CRUMBS[slug] || page.h1, path: page.path });
  }
  return crumbs;
}

function breadcrumbListSchema(page) {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${canonicalOf(page)}#breadcrumb`,
    itemListElement: crumbsFor(page).map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: abs(crumb.path),
    })),
  };
}

function pageGraph(page) {
  const canon = canonicalOf(page);
  const pageId = `${canon}#webpage`;
  const type =
    page.schemaType === 'collection'
      ? 'CollectionPage'
      : page.schemaType === 'about'
        ? 'AboutPage'
        : 'WebPage';

  const webpage = {
    '@type': type,
    '@id': pageId,
    url: canon,
    name: page.h1,
    description: page.description,
    inLanguage: 'en',
    isPartOf: { '@id': WEBSITE_ID },
    breadcrumb: { '@id': `${canon}#breadcrumb` },
    dateModified: page.updated,
    publisher: { '@id': ORG_ID },
  };

  const graph = [ORG_NODE, PERSON_NODE, WEBSITE_NODE, webpage, breadcrumbListSchema(page)];

  if (page.schemaType === 'collection' && page.collection) {
    webpage.mainEntity = {
      '@type': 'ItemList',
      itemListElement: page.collection.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: abs(item.path),
        name: item.label,
      })),
    };
  }

  if (page.schemaType === 'about') {
    webpage.about = { '@id': PERSON_ID };
    webpage.mainEntity = { '@id': PERSON_ID };
  }

  if (page.schemaType === 'guide') {
    graph.push({
      '@type': 'Article',
      '@id': `${canon}#article`,
      headline: page.h1,
      description: page.description,
      image: `${SITE}/og.png`,
      datePublished: page.updated,
      dateModified: page.updated,
      inLanguage: 'en',
      isAccessibleForFree: true,
      author: { '@id': PERSON_ID },
      publisher: { '@id': ORG_ID },
      mainEntityOfPage: { '@id': pageId },
      about: { '@id': ORG_ID },
    });
  }

  if (page.howto?.steps?.length) {
    graph.push({
      '@type': 'HowTo',
      '@id': `${canon}#howto`,
      name: page.howto.name,
      description: page.summary,
      step: page.howto.steps.map((step) => ({
        '@type': 'HowToStep',
        name: step.name,
        text: step.text,
      })),
    });
  }

  if (page.faq?.length) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${canon}#faq`,
      mainEntity: page.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    });
  }

  return { '@context': 'https://schema.org', '@graph': graph };
}

function renderFaq(page) {
  if (!page.faq?.length) return '';
  return `
<section class="guide-faq" id="faq" aria-labelledby="faq-title">
  <h2 id="faq-title">Frequently asked questions</h2>
  <dl>
    ${page.faq
      .map(
        (item) => `<div>
      <dt>${esc(item.q)}</dt>
      <dd>${esc(item.a)}</dd>
    </div>`
      )
      .join('\n    ')}
  </dl>
</section>`;
}

function renderHowto(page) {
  if (!page.howto?.steps?.length) return '';
  return `
<section class="howto" aria-labelledby="howto-title">
  <h2 id="howto-title">${esc(page.howto.heading || page.howto.name)}</h2>
  <ol class="steps">
    ${page.howto.steps
      .map(
        (step, index) => `<li>
      <span class="step-num" aria-hidden="true">${index + 1}</span>
      <div>
        <h3>${esc(step.name)}</h3>
        <p>${esc(step.text)}</p>
      </div>
    </li>`
      )
      .join('\n    ')}
  </ol>
</section>`;
}

function renderCards(page, prefix) {
  if (!page.collection?.length) return '';
  return `<div class="guide-cards">
${page.collection
  .map(
    (item) => `  <a class="guide-card" href="${prefix}${item.path}">
    <span class="guide-card-title">${esc(item.label)}</span>
    <span class="guide-card-text">${esc(item.text)}</span>
  </a>`
  )
  .join('\n')}
</div>`;
}

function renderSources(page) {
  if (!page.sources?.length) return '';
  return `
<section class="sources" aria-labelledby="sources-title">
  <h2 id="sources-title">Sources and further reading</h2>
  <ul>
    ${page.sources
      .map((source) => `<li><a href="${esc(source.url)}" rel="noopener">${esc(source.label)}</a></li>`)
      .join('\n    ')}
  </ul>
</section>`;
}

function renderCta() {
  return `
<section class="cta" id="download" aria-labelledby="cta-title">
  <h2 id="cta-title">Send files on your own Wi-Fi</h2>
  <p>Free for Mac (Apple silicon) and Windows. Phones and other computers join from the browser — no phone app needed today.</p>
  <div class="platforms">
    <a class="btn solid" data-download="mac" data-source="guide" href="${DOWNLOAD_URLS.mac}" download="CrossSend.dmg">Mac</a>
    <a class="btn solid" data-download="windows" data-source="guide" href="${DOWNLOAD_URLS.windows}" download="CrossSend-Windows.zip">Windows</a>
  </div>
  <p class="fine">Same Wi-Fi required · No account · No cloud upload · No size cap</p>
</section>`;
}

function renderRelated(page, prefix) {
  if (!page.related?.length) return '';
  return `
<nav class="related" aria-label="Related pages">
  <h2>${page.path.startsWith('guides/') || page.path === 'alternatives/' ? 'Related guides' : 'Related pages'}</h2>
  <ul class="related-links">
    ${page.related
      .map((item) => `<li><a href="${prefix}${item.path}">${esc(item.label)}</a></li>`)
      .join('\n    ')}
  </ul>
</nav>`;
}

function renderHeader(page, prefix) {
  const hasCta = Boolean(page.cta);
  return `<header class="nav">
  <a class="brand" href="${prefix}">CrossSend</a>
  <div class="nav-links">
    <a class="nav-guide" href="${prefix}guides/">Guides</a>
    <a class="nav-guide" href="${prefix}#guide">How to use</a>
    <button id="theme-toggle" class="theme-toggle" type="button" data-theme-toggle aria-pressed="false">Dark</button>
    <a ${hasCta ? 'id="nav-download" ' : ''}class="nav-download" href="${prefix}#download">Download</a>
  </div>
</header>`;
}

function renderFooter(prefix) {
  return `<footer>
  <nav class="footer-links" aria-label="Guides and site">
    <a href="${prefix}guides/">Guides</a>
    <a href="${prefix}guides/iphone-to-windows/">iPhone → Windows</a>
    <a href="${prefix}guides/mac-to-android/">Mac → Android</a>
    <a href="${prefix}guides/iphone-and-android/">Android ↔ iPhone</a>
    <a href="${prefix}guides/airdrop-for-windows/">AirDrop for Windows</a>
    <a href="${prefix}alternatives/">Compare</a>
    <a href="${prefix}about/">About</a>
    <a href="${prefix}privacy/">Privacy</a>
  </nav>
  <p class="credit">Made with ❤️🚀 in India</p>
  <p class="by">A Product by Fynlo Labs - Rohit Mishra</p>
</footer>`;
}

function visibleText(page) {
  const parts = [
    page.summary,
    page.body || '',
    ...(page.howto?.steps || []).map((step) => `${step.name} ${step.text}`),
    ...(page.faq || []).map((item) => `${item.q} ${item.a}`),
  ];
  return stripTags(parts.join(' '));
}

function renderJsonLd(graph) {
  return JSON.stringify(graph, null, 2).replace(/</g, '\\u003c');
}

function renderPage(page) {
  const depth = page.path.split('/').filter(Boolean).length;
  const prefix = '../'.repeat(depth);
  const canon = canonicalOf(page);
  const words = visibleText(page).split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 200));
  const crumbs = crumbsFor(page);
  const body = (page.body || '')
    .replaceAll('{{root}}', prefix)
    .replaceAll('{{cards}}', renderCards(page, prefix))
    .replace(/<table>/g, '<div class="table-wrap"><table>')
    .replace(/<\/table>/g, '</table></div>');
  const header = renderHeader(page, prefix);
  const faq = renderFaq(page);
  const cta = page.cta ? renderCta() : '';

  const breadcrumbHtml = `<nav class="breadcrumb" aria-label="Breadcrumb">
  <ol>
    ${crumbs
      .map((crumb, index) =>
        index === crumbs.length - 1
          ? `<li><span aria-current="page">${esc(crumb.name)}</span></li>`
          : `<li><a href="${prefix}${crumb.path}">${esc(crumb.name)}</a></li>`
      )
      .join('\n    ')}
  </ol>
</nav>`;

  const title = esc(page.title);
  const description = esc(page.description);
  const ogType = page.schemaType === 'guide' ? 'article' : 'website';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <meta name="author" content="${AUTHOR_NAME}">
  <meta name="theme-color" content="#084e4a">
  <link rel="canonical" href="${canon}">
  <meta property="og:type" content="${ogType}">
  <meta property="og:site_name" content="CrossSend">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canon}">
  <meta property="og:image" content="${SITE}/og.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(OG_IMAGE_ALT)}">
  <meta property="og:locale" content="en_IN">${ogType === 'article' ? `\n  <meta property="article:modified_time" content="${page.updated}">` : ''}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${SITE}/og.png">
  <script>
    try {
      var savedTheme = localStorage.getItem('crosssend-theme');
      var theme = savedTheme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.documentElement.dataset.theme = theme;
    } catch (e) { document.documentElement.dataset.theme = 'light'; }
  </script>
  <link rel="stylesheet" href="${prefix}style.css">
  <link rel="icon" type="image/svg+xml" href="${prefix}favicon.svg">
  <link rel="icon" href="${prefix}favicon.ico" sizes="any">
  <link rel="apple-touch-icon" href="${prefix}apple-touch-icon.png">
  <script type="application/ld+json">
${renderJsonLd(pageGraph(page))}
  </script>
</head>
<body class="page-body">
  ${header}
  <main class="page">
    <div class="page-inner">
      ${breadcrumbHtml}
      <article>
        <header class="page-header">
          <h1>${esc(page.h1)}</h1>
          <p class="meta">By <a href="${prefix}about/">${AUTHOR_NAME}</a>, ${ORG_NAME} · Updated <time datetime="${page.updated}">${formatDate(page.updated)}</time> · ${minutes} min read</p>
        </header>
        <div class="answer">
          <p><strong>Quick answer:</strong> ${esc(page.summary)}</p>
        </div>
        ${renderHowto(page)}
        <div class="guide-body">
${body}
        </div>
        ${renderSources(page)}
        ${faq}
        ${cta}
        ${renderRelated(page, prefix)}
      </article>
    </div>
  </main>
  ${renderFooter(prefix)}
  <script type="module" src="${prefix}guide.js"></script>
</body>
</html>
`;
}

function render404() {
  const links = [
    ['guides/', 'All guides'],
    ['guides/iphone-to-windows/', 'iPhone to Windows'],
    ['guides/mac-to-android/', 'Mac to Android'],
    ['guides/iphone-and-android/', 'Android to iPhone'],
    ['guides/airdrop-for-windows/', 'AirDrop for Windows'],
    ['alternatives/', 'Compare tools'],
  ];
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page not found — CrossSend</title>
  <meta name="robots" content="noindex,follow">
  <meta name="theme-color" content="#084e4a">
  <link rel="stylesheet" href="/style.css">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" href="/favicon.ico" sizes="any">
</head>
<body class="page-body">
  <header class="nav">
    <a class="brand" href="/">CrossSend</a>
    <div class="nav-links">
      <a class="nav-guide" href="/guides/">Guides</a>
      <a class="nav-download" href="/#download">Download</a>
    </div>
  </header>
  <main class="page">
    <div class="page-inner">
      <header class="page-header">
        <h1>Page not found</h1>
        <p class="meta">That link does not exist. Try one of these instead:</p>
      </header>
      <div class="guide-body">
        <ul class="related-links">
          ${links.map(([href, label]) => `<li><a href="/${href}">${label}</a></li>`).join('\n          ')}
        </ul>
      </div>
    </div>
  </main>
  <footer>
    <p class="credit">Made with ❤️🚀 in India</p>
    <p class="by">A Product by Fynlo Labs - Rohit Mishra</p>
  </footer>
</body>
</html>
`;
}

function write(relPath, content) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

// --- Pages ------------------------------------------------------------------
for (const page of PAGES) write(path.join(page.path, 'index.html'), renderPage(page));
write('404.html', render404());

// --- sitemap.xml ------------------------------------------------------------
const sitemapPaths = ['', ...PAGES.map((page) => page.path)];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPaths
  .map(
    (p) => `  <url>
    <loc>${abs(p)}</loc>
    <lastmod>${UPDATED}</lastmod>
  </url>`
  )
  .join('\n')}
</urlset>
`;
write('sitemap.xml', sitemap);

// --- robots.txt -------------------------------------------------------------
write(
  'robots.txt',
  `# CrossSend robots.txt
User-agent: *
Allow: /

# Search and answer-engine crawlers are welcome
User-agent: GPTBot
Allow: /
User-agent: OAI-SearchBot
Allow: /
User-agent: ChatGPT-User
Allow: /
User-agent: PerplexityBot
Allow: /
User-agent: ClaudeBot
Allow: /
User-agent: Google-Extended
Allow: /
User-agent: Applebot-Extended
Allow: /

Sitemap: ${SITE}/sitemap.xml
`
);

// --- llms.txt (AEO summary for answer engines) ------------------------------
const llmsLinks = [
  ['Home', ''],
  ['iPhone to Windows file transfer', 'guides/iphone-to-windows/'],
  ['Mac to Android file transfer', 'guides/mac-to-android/'],
  ['Android to iPhone file transfer (both ways)', 'guides/iphone-and-android/'],
  ['Android to Windows file transfer', 'guides/android-to-windows/'],
  ['Mac to Windows file transfer', 'guides/mac-to-windows/'],
  ['Transfer files without internet', 'guides/transfer-files-without-internet/'],
  ['AirDrop for Windows', 'guides/airdrop-for-windows/'],
  ['Compare local file transfer tools', 'alternatives/'],
  ['All guides', 'guides/'],
  ['About CrossSend', 'about/'],
  ['Privacy policy', 'privacy/'],
];
const llms = `# CrossSend

> CrossSend is a free app for sending files between iPhone, Android, Windows, and Mac on the same Wi-Fi — without an account, cloud upload, or size cap. The computer hosts a local session; other devices join from their browser.

## Key pages
${llmsLinks.map(([label, p]) => `- [${label}](${abs(p)}): ${pageNote(p)}`).join('\n')}

## Key facts
- Host: CrossSend desktop app on macOS (Apple silicon) or Windows.
- Guests: iPhone, Android, Mac, and Windows join from a browser on the same Wi-Fi; no phone app is needed (native iPhone and Android apps are coming soon).
- Requirements: same Wi-Fi/LAN; the host computer stays on; the receiver taps Accept for each file.
- Limits: no size cap from CrossSend; no internet relay between different networks; transfers use plain HTTP on the local network (not end-to-end encrypted).
- Files accepted by the host computer are saved to Downloads/CrossSend. Phone-to-phone files are relayed through the host and are not kept.
- No account and no cloud upload. A local transfer history (about 40 entries) stays in the browser.
- Built by Rohit Mishra at Fynlo Labs in India.

## Download
- Mac (Apple silicon): ${DOWNLOAD_URLS.mac}
- Windows: ${DOWNLOAD_URLS.windows}
- GitHub repository: https://github.com/rohitmishra98/crosssend
- Privacy policy: ${abs('privacy/')}
`;
function pageNote(p) {
  const found = PAGES.find((page) => page.path === p);
  if (!found) return 'Free local Wi-Fi file transfer between iPhone, Android, Windows, and Mac. No account, no cloud upload.';
  return found.summary;
}
write('llms.txt', llms);

console.log(`Built ${PAGES.length} pages for ${SITE}`);
console.log(`  guides/: ${PAGES.filter((p) => p.path.startsWith('guides/')).length} pages`);
console.log('  sitemap.xml, robots.txt, llms.txt, 404.html');
