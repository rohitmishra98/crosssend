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

> **Live status:** repo visibility, host, deploy URL, blockers, and next action live in [STATUS.md](../../../../STATUS.md) at the workspace root. This skill holds product rules; that file holds state. Landing is live on Netlify at `https://crosssend.netlify.app`.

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

Root `index.html` and root `style.css` (landing only; app UI is `public/style.css`). Keep it short, in the shape of localsend.org: one headline, platform buttons, four one-line features, a compact 4-step “How to use CrossSend” guide, a short FAQ, a collapsed Troubleshooting section, and a small updates email form. Do not add long essays.

Guide requirements: step 1 must name both Mac (drag to Applications; first-launch block goes to `#troubleshooting`) and Windows (unzip, keep `public` beside `CrossSend.exe`, click Yes on firewall prompt); step 2 start session/QR; step 3 scan with iPhone Camera / Android Chrome or type the LAN link; step 4 enter name, Send a file / Receive a file, tap device, Accept, Save on iPhone. The “Mac won't open it?” instructions are **not** a FAQ card — they live as numbered steps in the collapsed `#troubleshooting` cards (with phone-can't-connect) and in full in `docs/troubleshooting.md`; keep landing, DMG Read Me, and README in sync with that doc. On the phone join screen (`public/app.js`), use one clear join screen with the 4-step “How to connect” guide, name field, and Send/Receive buttons; never bring back the redundant “Code scanned” step. Host code panel has the matching “Join from your phone” 4-step guide.

Footer, verbatim:

```
Made with ❤️🚀 in India
A Product by Fynlo Labs - Rohit Mishra
```

Download links: GitHub Releases on the public `rohitmishra98/crosssend` repo (`releases/latest/download/CrossSend.dmg` and `.../CrossSend-Windows.zip`, set in `downloadUrls` in root `analytics-config.js` and `public/analytics-config.js`). `ferry/downloads/` is gitignored — never commit the binaries. iOS and Android stay “soon”. Firebase/GA4 config in root `analytics-config.js` and `public/analytics-config.js`; project `crosssend-x`, measurement ID `G-WD2ZR8VRXF`. In-app **Feedback** and **Updates** buttons are manual (no auto-popup) via `public/engagement.js`.

### Analytics, funnel, email list

- GA4 is the free analytics backend (no extra vendor needed). Load gtag directly from `measurementId`; GA4 auto-sends the one `page_view`. Never also log a manual `page_view` — it double-counts.
- Landing events: `landing_ready`, `guide_view` (IntersectionObserver on `#guide`), `troubleshooting_view` (on `#troubleshooting`), `theme_change` (`theme`), `download_click` (`platform`, `source` hero/nav, `file_name`, `link_url`, `transport_type: 'beacon'`), `newsletter_signup`. App events: `app_open` (`role`), `guest_scan`, `guest_join` (`intent`, `platform`), `guest_leave`, `sharing_stopped`, `theme_change`, `newsletter_signup`, `feedback_submit`.
- Actual downloads: GitHub Release asset `download_count` (via API/`npm run analytics`), not GA4. GitHub counts file downloads including self/tests.
- Emails go to Firestore project `crosssend-x`, collection `newsletter_subscribers` (landing form and in-app Updates). Feedback goes to `feedback`. Rules (`firestore.rules.example`) are create-only; view at https://console.firebase.google.com/project/crosssend-x/firestore/data or via `npm run analytics` with a service account. Never make these collections public-readable.
- `scripts/analytics-report.mjs` (`npm run analytics`, optional `--days=28`): prints GitHub downloads with no credentials; with `GOOGLE_APPLICATION_CREDENTIALS` pointing to a Firebase service-account JSON (outside repo) it also prints GA4 unique visitors/event counts and Firestore subscribers count/list; add the service account as GA4 Viewer and set `GA4_PROPERTY_ID` if auto-discovery finds none. Keep service-account JSON out of git.
- Deploy landing with `scripts/deploy-landing.sh` after landing JS/HTML changes. App analytics/UI changes only reach phones after rebuilding installers and publishing a release (ask user before publishing).

## Hosting (Netlify)

Personal project. Host **only the marketing site** on Netlify. The LAN transfer server (`server.mjs`,
`public/`) is not a website — do not deploy it as a Netlify Function.

**Live:** `https://crosssend.netlify.app` — Netlify site slug `crosssend` (team of
rohitmishra9869@gmail.com). SSL is Netlify-managed; custom domain not configured yet. If a real
domain is added, update the canonical link in `index.html`, `robots.txt`, and `sitemap.xml`.

Live marketing files: root `index.html`, `style.css`, `landing.js`, `analytics.js`,
`analytics-config.js`, `robots.txt`, `sitemap.xml`, `favicon.svg`, `favicon.ico`,
`apple-touch-icon.png`. Installers live in GitHub Releases, not the repo.
GitHub Pages (`https://rohitmishra98.github.io/crosssend/`, folder `/`) still exists as a fallback;
Netlify is primary.

### Deploying

```sh
scripts/deploy-landing.sh          # stages landing files, then netlify deploy --prod
```

The script copies only the landing files into `.netlify-stage/` (gitignored) and deploys that
directory, so `node_modules/`, `dist/`, `downloads/` (installer binaries), and `.cursor/` are never
uploaded. Do **not** run `netlify deploy --dir=.` from the repo root.

`netlify.toml` at the root keeps a Git-connected build static, in case the repo is ever linked in the
Netlify UI:

```toml
[build]
  command = "echo 'static landing'"
  publish = "."

[build.environment]
  NODE_VERSION = "20"
```

Site settings: **no** Next.js plugin, **no** serverless functions.

The Netlify CLI on this machine lives outside the repo, at
`~/.local/netlify-cli/node_modules/.bin/netlify` (`NETLIFY_BIN` overrides it in the script). A plain
`npm i -g netlify-cli` fails on a broken `@napi-rs/keyring@2.1.3` tarball; that local install pins
`@napi-rs/keyring@2.1.2` via `overrides`. Auth uses a login ticket:
`netlify login --request "message"` → open the URL → `netlify login --check <ticket-id>`.

Installer URLs are GitHub Releases on the public repo:
`https://github.com/rohitmishra98/crosssend/releases/latest/download/CrossSend.dmg` and
`.../CrossSend-Windows.zip`. They are set in `analytics-config.js`, `public/analytics-config.js`, and
`index.html`; update them only if the repo or asset names change.

Do not upload `node_modules/`, `dist/`, `.tmp-test/`, `downloads/`, or the deprecated `site/` folder.

## Moving to another device

Copy this whole folder (including `.cursor/skills/`). On the new machine: Node 20+, `npm install`, `npm start`. Netlify stays tied to the GitHub repo / Netlify account — no local CLI required. Do not commit secrets in `analytics-config.js` if they ever hold private keys.

## Run and ship

- Dev server: `FERRY_NO_OPEN=1 FERRY_PORT=47832 node server.mjs`
- This computer: `http://127.0.0.1:47832`. Phone: the LAN address printed as “On a phone”.
- Quit any old Ferry.app or CrossSend.app before starting, so only one process owns port 47832.
- Confirm the log says `CrossSend is ready`. A restart that races a kill gets `EADDRINUSE`. On macOS, `xargs` has no `-r`. Kill the listener, wait until `lsof` shows the port free, then start.
- `npm test` needs permission to bind. Tests set `FERRY_HOME` and `FERRY_INBOX` under `.tmp-test`.
- Installers: `scripts/make-installers.sh` (Bun at `~/.bun/bin/bun`). Mac DMG is Apple silicon only. Windows zip must keep `public/` next to `CrossSend.exe`. Outputs: `dist/CrossSend.dmg`, `dist/CrossSend-Windows.zip`, and copies in `downloads/`.
- App icon source: `assets/icon.svg` (same teal/arrow mark as landing favicon) → `assets/AppIcon.icns` (macOS `CFBundleIconFile=AppIcon`), `assets/CrossSend.ico` (Windows exe + favicons), `assets/apple-touch-icon.png`; web copies in `public/favicon.*` and repo root. `scripts/make-installers.sh` cleans `dist/dmg-root` and old `Ferry*` artifacts — never leave a second app in the DMG.
- Windows exe icon: Bun only accepts `--windows-icon` when compiling on Windows, so the release Windows zip is built by `.github/workflows/build-installers.yml` on `windows-latest` (also runs `npm test`, boots the compiled exe, checks `/api/session` + favicon, uploads artifact). Local mac cross-compile is a fallback without the embedded exe icon. Download the artifact (`gh run download`) into `dist/CrossSend-Windows.zip` before verifying/publishing.
- macOS Gatekeeper: builds are ad-hoc signed unless `SIGN_IDENTITY` (+ optional `NOTARY_PROFILE`) is set, so other Macs warn on first launch. Testers use System Settings → Privacy & Security → Open Anyway, or `xattr -dr com.apple.quarantine /Applications/CrossSend.app`; DMG includes `Read Me First.txt`, the landing `#troubleshooting` cards carry the steps, and `docs/troubleshooting.md` is the full implementation note. Only a Developer ID + notarization removes the warning.
- Stop sharing / leave: host **Stop sharing** (two-tap arm in `public/app.js`) posts loopback-only `POST /api/shutdown` — server replies, then closes HTTP + UDP + mDNS, ends SSE, and **exits the process** so the port is truly free; the tab shows “Sharing stopped” and tries `window.close()` (best-effort only: browsers won’t close tabs they didn’t open). Guest **Leave session** posts `POST /api/guest/leave` (token invalidated server-side, SSE ended), then returns to the join screen. Smoke test spawns a third server and asserts exit + closed port + LAN 403.
- Dark mode: landing and app both use `<html data-theme>` CSS variables; an inline pre-paint script in `index.html` and `public/index.html` reads `localStorage` `crosssend-theme`, else `prefers-color-scheme`. Toggles live in the landing nav and app header; keep the QR on a white background in both themes.
- Windows Firewall: server binds `0.0.0.0`; on first `win32` run it elevates once via PowerShell (`New-NetFirewallRule -DisplayName CrossSend -Program <exe> -Profile Any`) and stores `~/.ferry/firewall-rule.txt`; `FERRY_NO_FIREWALL=1` skips it. Join URL prefers the default-route adapter, ignores 169.254 and virtual adapters; host page lists alternate URLs and firewall hint. Windows zip ships `Read Me.txt`.
- Landing `#guide` guide, host QR guide panel, and the single-screen phone join guide (Send/Receive buttons, no “Code scanned” step). No auto newsletter popup.
- Verify: `npm test` (smoke + LAN join URL/QR/host-API/favicon/guide markers), `npm run verify:installers` (DMG contents/icon/codesign/boot/join URL + zip layout/PE), Windows CI job, `npm run analytics`, then redeploy landing if copy changed. Do not publish a public release without asking.
- Rebuild installers only when the user asks. Static files are `Cache-Control: no-store`; phone UI changes need a tab close and a fresh scan. `server.mjs` changes need a restart.
- Do not build an iOS IPA here. No Xcode. Do not wrap the computer page in a webview for the App Store.

## Phone pitfalls already fixed

- `crypto.randomUUID` throws on `http://192.168.x.x`. Use `crypto.getRandomValues`.
- `[hidden] { display: none !important; }` or iOS shows the wrong join step.
- After `readBody`, do not treat `req.destroyed` as a cancelled send.
- One phone is one card: replace guests with the same `clientId` or display name.

## More detail

Protocol, routes, and env vars: [reference.md](reference.md)
