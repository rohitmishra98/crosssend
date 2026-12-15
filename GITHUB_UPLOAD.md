# Publish CrossSend

Repo: **https://github.com/rohitmishra98/crosssend**
Live site: **https://crosssend.netlify.app/** (Netlify, primary)
Older path: `https://rohitmishra98.github.io/crosssend/` (GitHub Pages, deprecated)

## Netlify setup

The marketing site is the **root `index.html`** plus `style.css`, `landing.js`, `analytics.js`,
`analytics-config.js`, `robots.txt`, `sitemap.xml`, `favicon.svg`, `favicon.ico`,
`apple-touch-icon.png`. `netlify.toml` sets `publish = "."` and a no-op build command, so Netlify
never treats this as a Node app.

Deploy from this folder:

```sh
scripts/deploy-landing.sh
```

## Installer URLs

Installers are GitHub Release assets on the public repo — they are **not** served by Netlify and
must never be committed:

- https://github.com/rohitmishra98/crosssend/releases/latest/download/CrossSend.dmg
- https://github.com/rohitmishra98/crosssend/releases/latest/download/CrossSend-Windows.zip

These are set in `downloadUrls` in `analytics-config.js` and `public/analytics-config.js`, and in the
buttons in `index.html`.

## GitHub Pages (optional fallback)

**Settings → Pages → Branch: `main` → Folder: `/ (root)`** serves the same root files from
`https://rohitmishra98.github.io/crosssend/`. Keep it only as a fallback; update `robots.txt`,
`sitemap.xml`, and the canonical link in `index.html` if you ever make it primary again.

## What lives where

| Path | Purpose |
|--------|---------|
| `index.html` | Landing page |
| `style.css`, `landing.js`, `analytics.js`, `analytics-config.js` | Site + Firebase/GA4 analytics |
| `scripts/analytics-report.mjs` | `npm run analytics`: GitHub downloads + optional GA4/Firestore report |
| `robots.txt`, `sitemap.xml` | SEO |
| `public/`, `server.mjs`, `package.json`, `scripts/` | LAN transfer app source |
| `downloads/`, `dist/` | Local installer output, gitignored — never upload to Netlify |
| `site/` | Deprecated older copy, gitignored |
