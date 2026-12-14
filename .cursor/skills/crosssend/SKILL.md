---
name: crosssend
description: >-
  Product context and working rules for CrossSend (repo folder ferry), the
  same-Wi-Fi file transfer app from iPhone to Windows, Mac, and Android.
  Use when editing this repo, the landing page, Netlify or GitHub Pages
  hosting, the local server, phone join flow, installers, DMG, Windows zip,
  or when the user says CrossSend, Ferry, Fynlo Labs, or iPhone-to-Windows
  sharing.
---

# CrossSend

> **Live status:** repo visibility, host, deploy URL, blockers, and next action live in [STATUS.md](../../../../STATUS.md) at the workspace root. This skill holds product rules; that file holds state.

CrossSend is the product name. The repo folder is still `ferry`. Internal protocol names stay `ferry` (`X-Ferry-Guest`, `FERRY_*`, `~/.ferry`, localStorage `ferry-client` and `ferry-history`, mDNS type `ferry`). Do not rename those unless the user asks for a protocol break.

## Product rules

- Same Wi-Fi is mandatory. Do not add a hotspot, internet relay, or public VPN.
- The computer hosts. A phone browser cannot listen. Phones join the computer’s URL.
- The receiver must accept. No account. No cloud upload. No size cap.
- Phone-to-phone files are relayed through the computer and are not kept.
- Files the computer accepts go to `~/Downloads/CrossSend`.
- Primary story: iPhone to Windows. Also one session with many devices, and any device can send to any other.
- A phone that chose Receive can switch with **Send a file** / **Receive instead**.
- An in-progress upload has **Cancel**.
- History is local metadata only (name, direction, peer, size, time), about 40 entries, per browser origin. Not the file bytes.
- On iPhone, each received file keeps its own **Save** button. A newer file must not replace older unsaved ones.
- Do not claim end-to-end encryption. Transfers are plain HTTP on the LAN.

## Landing page

Root `index.html` and root `style.css` (landing only; app UI is `public/style.css`). Keep it short, in the shape of localsend.org: one headline, platform buttons, four one-line features, three steps, a short FAQ. Do not add long essays.

Footer, verbatim:

```
Made with ❤️🚀 in India
A Product by Fynlo Labs - Rohit Mishra
```

Download links: GitHub Releases on the public `rohitmishra98/crosssend` repo (`releases/latest/download/CrossSend.dmg` and `.../CrossSend-Windows.zip`, set in `downloadUrls` in root `analytics-config.js` and `public/analytics-config.js`). `ferry/downloads/` is gitignored — never commit the binaries. iOS and Android stay “soon”. Firebase config in root `analytics-config.js` and `public/analytics-config.js`. GTM optional. In-app **Feedback** and newsletter popup via `public/engagement.js`.

## Hosting (Netlify)

Personal project. Host **only the marketing site** on Netlify. The LAN transfer server (`server.mjs`, `public/`) is not a website — do not deploy it as a Netlify Function.

Live marketing files: root `index.html`, `style.css`, `landing.js`, `analytics.js`, `analytics-config.js`, `robots.txt`, `sitemap.xml`. Installers live in GitHub Releases, not the repo. GitHub Pages (`https://rohitmishra98.github.io/crossend/`, folder `/`) is the older path; prefer Netlify when (re)hosting.

1. Push the repo (intended GitHub: `rohitmishra98/crossend`) or drag the landing files into [app.netlify.com](https://app.netlify.com) → **Add new site → Deploy manually**.
2. If connecting Git, add `netlify.toml` at the repo root so Netlify does not treat `package.json` as a Node app:

```toml
[build]
  command = "echo 'static landing'"
  publish = "."

[build.environment]
  NODE_VERSION = "20"
```

3. Site settings: **no** Next.js plugin, **no** serverless functions, Node unused except optional `npm` if they add a static build later.
4. Installer URLs are GitHub Releases on the public repo: `https://github.com/rohitmishra98/crosssend/releases/latest/download/CrossSend.dmg` and `.../CrossSend-Windows.zip`. They are already set in `analytics-config.js` and `index.html`; update them only if the repo or asset names change.
5. Custom domain: Netlify → Domain management. Then update `robots.txt`, `sitemap.xml`, and any canonical URLs.

Do not upload `node_modules/`, `dist/`, `.tmp-test/`, or the deprecated `site/` folder.

## Moving to another device

Copy this whole folder (including `.cursor/skills/`). On the new machine: Node 20+, `npm install`, `npm start`. Netlify stays tied to the GitHub repo / Netlify account — no local CLI required. Do not commit secrets in `analytics-config.js` if they ever hold private keys.

## Run and ship

- Dev server: `FERRY_NO_OPEN=1 FERRY_PORT=47832 node server.mjs`
- This computer: `http://127.0.0.1:47832`. Phone: the LAN address printed as “On a phone”.
- Quit any old Ferry.app or CrossSend.app before starting, so only one process owns port 47832.
- Confirm the log says `CrossSend is ready`. A restart that races a kill gets `EADDRINUSE`. On macOS, `xargs` has no `-r`. Kill the listener, wait until `lsof` shows the port free, then start.
- `npm test` needs permission to bind. Tests set `FERRY_HOME` and `FERRY_INBOX` under `.tmp-test`.
- Installers: `scripts/make-installers.sh` (Bun at `~/.bun/bin/bun`). Mac DMG is Apple silicon only. Windows zip must keep `public/` next to `CrossSend.exe`. Outputs: `dist/CrossSend.dmg`, `dist/CrossSend-Windows.zip`, and copies in `downloads/`.
- Rebuild installers only when the user asks. Static files are `Cache-Control: no-store`; phone UI changes need a tab close and a fresh scan. `server.mjs` changes need a restart.
- Do not build an iOS IPA here. No Xcode. Do not wrap the computer page in a webview for the App Store.

## Phone pitfalls already fixed

- `crypto.randomUUID` throws on `http://192.168.x.x`. Use `crypto.getRandomValues`.
- `[hidden] { display: none !important; }` or iOS shows the wrong join step.
- After `readBody`, do not treat `req.destroyed` as a cancelled send.
- One phone is one card: replace guests with the same `clientId` or display name.

## More detail

Protocol, routes, and env vars: [reference.md](reference.md)
