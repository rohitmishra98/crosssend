# Upload CrossSend to GitHub (manual)

Repo: **https://github.com/rohitmishra98/crossend**  
Live site: **https://rohitmishra98.github.io/crossend/**

## GitHub Pages setup

**Settings → Pages → Branch: `main` (or `master`) → Folder: `/ (root)`**

The landing page is **`index.html` at the repo root**, not inside `site/`.

## Upload these files and folders

From `~/Desktop/personal-projects/ferry`:

| Upload | Purpose |
|--------|---------|
| `index.html` | Landing page |
| `style.css`, `landing.js`, `analytics.js`, `analytics-config.js` | Site + Firebase |
| `robots.txt`, `sitemap.xml`, `.nojekyll` | SEO / Pages |
| **`downloads/`** with `.dmg` and `.zip` | Installers |
| `public/`, `server.mjs`, `package.json`, `scripts/`, `README.md`, … | App source |

**Skip:** `node_modules/`, `dist/`, `.tmp-test/`, old **`site/`** folder (deprecated), `.cursor/`

## Download URLs after publish

- https://rohitmishra98.github.io/crossend/downloads/CrossSend.dmg  
- https://rohitmishra98.github.io/crossend/downloads/CrossSend-Windows.zip  

The CrossSend **desktop app** UI stays in `public/` when you run the server locally; GitHub Pages only serves the root marketing files.
