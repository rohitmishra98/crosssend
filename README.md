# CrossSend

Send a file from an iPhone to a Windows PC on the same Wi-Fi. A Mac, a second iPhone, or an Android phone can join that same session and send to any other device in it. The receiver accepts. CrossSend does not upload the file and does not cap the size.

## Landing page and hosting

The marketing site is at the **repo root** (`index.html`). It is live on Netlify at
**https://crosssend.netlify.app/** (`netlify.toml` publishes the root as static files; no Node build).
Deploy with `scripts/deploy-landing.sh`, which builds + verifies the generated guide pages and
stages only the published files so `node_modules/`, `dist/`, `downloads/`, and scripts are never uploaded.

Installers are **GitHub Releases** on the public `rohitmishra98/crosssend` repo. After
`scripts/make-installers.sh`, upload `dist/CrossSend.dmg` and `dist/CrossSend-Windows.zip` to a new
release; `downloadUrls` in `analytics-config.js` already points at `releases/latest/download/`.

GitHub Pages (`https://rohitmishra98.github.io/crosssend/`, folder `/`) still works as a fallback.

Download buttons use real file links with the `download` attribute. The top-right **Download** button picks Mac or Windows from the visitor’s device when it can.

## Onboarding guides

- Landing `#guide` (“How to use CrossSend”): 4 numbered steps (install on Mac/Windows, start session,
  join from phone, send/receive) plus a “First time?” link in the hero and a nav “How to use” link.
- Host app code panel: “Join from your phone” 4-step guide above the QR.
- Phone after scanning: one clear join screen (“How to connect”, name, **Send a file** / **Receive a
  file**). There is no redundant “Code scanned” step. After joining, a one-line tip stays visible.
- The in-app Updates/Feedback buttons stay manual; the newsletter modal no longer auto-opens after 8s.
- Landing `#troubleshooting`: collapsed troubleshooting cards (Mac won't open CrossSend, phone can't
  connect) with numbered steps. The Mac warning is no longer a FAQ card; full implementation notes are in
  [`docs/troubleshooting.md`](docs/troubleshooting.md), mirrored by the DMG Read Me.
- Dark mode on landing and app: follows the OS (`prefers-color-scheme`) by default, with a toggle saved
  per browser (`localStorage` key `crosssend-theme`). See the dark-mode notes in
  [`docs/troubleshooting.md`](docs/troubleshooting.md).

## Stop sharing and leaving a session

- Host **Stop sharing** (two taps to confirm) calls loopback-only `POST /api/shutdown`: the server frees
  its port, stops UDP/mDNS discovery, ends event streams, and exits. The host tab shows "Sharing
  stopped" and tries to close itself (browsers only let a script close tabs it opened, so you may need
  to close that tab manually).
- Phone **Leave session** calls `POST /api/guest/leave`, which removes the phone from the host at once
  and returns the phone to the join screen. Details: [`docs/troubleshooting.md`](docs/troubleshooting.md).

## Firebase analytics, funnel, and email list (free)

Google Analytics 4 is the free analytics backend; no extra vendor is needed. The config lives in
root `analytics-config.js` and `public/analytics-config.js` (same values). The GA4 measurement ID
(`G-WD2ZR8VRXF`) is loaded via gtag; GA4 sends the single automatic `page_view` (do not log a manual
page_view or it double-counts). Firestore project is `crosssend-x`.

Events:
- Landing: `landing_ready`, `guide_view` (when the guide scrolls into view), `troubleshooting_view`,
  `theme_change` (`theme`), `download_click`
  (`platform`, `source` hero/nav, `file_name`, `link_url`; sent with `transport_type: 'beacon'`).
- App (in new builds): `app_open` (`role` host/guest), `guest_scan`, `guest_join` (`intent`,
  `platform`), `guest_leave`, `sharing_stopped`, `theme_change`, plus `newsletter_signup` and
  `feedback_submit`.
- Downloads: GitHub Releases API `download_count` is the source of truth for actual file downloads
  (GA4 counts button clicks only, not completed file transfers). Visits/funnel: GA4 console
  (measurement ID `G-WD2ZR8VRXF`). Full tracking map: [`docs/troubleshooting.md`](docs/troubleshooting.md).

Email + feedback:
- Landing “Get launch updates” form and the in-app Updates button write to Firestore
  `newsletter_subscribers`; feedback goes to `feedback`. Rules in `firestore.rules.example` allow
  create only (no public reads), so read/export from Firebase console or the report script.
- Do not make these collections publicly readable.

Report: `npm run analytics` prints GitHub release download totals immediately with no credentials.
For GA4 unique visitors/events and Firestore subscribers in the terminal, set
`GOOGLE_APPLICATION_CREDENTIALS` to a Firebase service-account JSON, add the service-account email
as a Viewer on the GA4 property, and set `GA4_PROPERTY_ID` if auto-discovery finds none (optional
`--days=28`). Without credentials, use:
`https://analytics.google.com/analytics/web/` and
`https://console.firebase.google.com/project/crosssend-x/firestore/data`. Keep service-account JSON
outside the repo.

## SEO and AEO

Search/AEO pages are generated from `scripts/seo-pages.mjs` and committed under `guides/` (hub +
7 guides: iPhone to Windows, Mac to Android, Android ↔ iPhone, Android to Windows, Mac to Windows,
transfer without internet, AirDrop for Windows), `alternatives/`, `about/`, and `privacy/`.
`scripts/build-pages.mjs` also writes `sitemap.xml`, `robots.txt` (allows search + AI crawlers),
`llms.txt`, and `404.html`, using the origin in `site.config.json` (currently
`https://crosssend.netlify.app`) for canonical/OG URLs. Assets stay relative so the GitHub Pages
fallback keeps working.

```sh
npm run build:seo    # regenerate pages after editing scripts/seo-pages.mjs or site.config.json
npm run verify:seo   # canonical/OG, JSON-LD graphs, FAQ schema mirror, internal links/anchors,
                     # sitemap, robots, llms.txt, og.png (1200x630), published-file guardrails
npm test
```

Each guide page has a direct Quick answer, a 4-step HowTo, comparison tables, an FAQ, honest
limits (same Wi-Fi, plain HTTP on the LAN, computer hosts, no phone apps yet), official source
links, and download CTAs. JSON-LD covers Organization, Person, WebSite, WebPage, BreadcrumbList,
Article, HowTo, and FAQPage. The landing page adds SoftwareApplication, OG/Twitter
`summary_large_image`, and a 6-question FAQPage that mirrors the visible FAQ. Guide pages use
`guide.js` (`initAnalytics({ source: 'guide' })`, download CTAs report source `guide`, theme toggle).

`og.png` is rendered from `scripts/og-card.html` with headless Chrome (command in the HTML
comment). Never hand-edit generated pages. `scripts/deploy-landing.sh` runs build + verify before
staging only the published files (root assets + `guides/`, `alternatives/`, `about/`, `privacy/`).

**Adding a custom domain:** register it, set `siteUrl` in `site.config.json`, replace
`https://crosssend.netlify.app` in `index.html` (canonical, OG/Twitter, JSON-LD URLs), run
`npm run build:seo && npm run verify:seo`, add the domain + HTTPS in Netlify, redeploy, then submit
`sitemap.xml` in Google Search Console and Bing Webmaster Tools. Ranking also depends on backlinks
and time; the pages are the technical/content foundation, not a guaranteed #1.

## Run from source

Install [Node.js 20](https://nodejs.org) or newer, then:

```bash
npm install
npm start
```

On a Mac you can double-click `start.command`. On Windows, copy this folder to the PC and double-click `start.bat`. Leave that window open.

CrossSend opens in the browser. On a phone, join the same Wi-Fi and open the address shown under **On a phone**.

Files accepted on the computer land in `Downloads/CrossSend`. A phone keeps a **Save** button for every file it receives.

Windows Firewall may ask the first time. Allow the app on private networks, or the phone cannot open the address.

## Installers

- Mac, Apple silicon: `dist/CrossSend.dmg` — build with `scripts/make-installers.sh` (Bun at
  `~/.bun/bin/bun`). Contains one `CrossSend.app`, the app icon (`assets/AppIcon.icns`), an
  Applications shortcut, and `Read Me First.txt`.
- Windows: `dist/CrossSend-Windows.zip` — unzip and keep `public` next to `CrossSend.exe`. The
  release zip is built by `.github/workflows/build-installers.yml` on a Windows runner so Bun embeds
  `assets/CrossSend.ico` (Bun only accepts `--windows-icon` when compiling on Windows); the runner
  also runs the smoke test and boots the compiled exe. Local `make-installers.sh` cross-compiles a
  fallback zip with the default Bun icon for quick testing.

The app icon matches the landing favicon. Source: `assets/icon.svg`; generated: `assets/AppIcon.icns`,
`assets/CrossSend.ico`, `assets/apple-touch-icon.png`, copied to `public/favicon.*` and the repo root.

**macOS first launch:** builds are ad-hoc signed, not notarized, so a downloaded copy shows
Apple's "could not verify CrossSend is free of malware" Gatekeeper warning (older macOS:
"unverified developer"). Try opening it once, then use System Settings → Privacy & Security →
**Open Anyway**, or run
`xattr -dr com.apple.quarantine /Applications/CrossSend.app` — step-by-step notes, including why the
warning appears, are in [`docs/troubleshooting.md`](docs/troubleshooting.md). To ship a warning-free build, sign with
a Developer ID (`SIGN_IDENTITY=... NOTARY_PROFILE=... scripts/make-installers.sh`).

**Windows Firewall:** the first run of `CrossSend.exe` raises a UAC prompt and adds an inbound
firewall rule for `CrossSend.exe` (one time). If you decline, allow CrossSend.exe when Windows
prompts, or run it as administrator once. Phones join the QR/link shown in the browser
(`http://<lan-ip>:47832`); the server prefers the default-route Wi-Fi/Ethernet adapter and ignores
169.254.x.x and virtual adapters when choosing the link.

iOS and Android apps are not in this build. Phones join from the browser.

## Verify a build

1. `npm test` — two-server smoke test: discovery, accept/decline, computer↔computer, phone joins,
   phone↔phone relay, one-card-per-phone, QR + LAN join URL reachable over the LAN interface, guest
   cannot reach host APIs, favicon served.
2. `scripts/make-installers.sh` then `npm run verify:installers` — checks the DMG (exactly one
   `CrossSend.app`, no `Ferry.app`, icon + `Info.plist`, codesign, launches the bundled binary and
   fetches the join URL) and the Windows zip (layout, no dev/secret files, PE exe).
3. The GitHub Actions Windows job runs `npm test` on Windows, compiles the exe with the icon, boots
   it, and checks `/api/session` returns host + QR + favicon before uploading the zip artifact.
4. After publishing a release, `scripts/deploy-landing.sh` and check the landing guide/FAQ/links on
   https://crosssend.netlify.app. `npm run analytics` shows GitHub download counts and (with a
   service-account JSON) GA4 visitors, funnel events, and email subscribers. A final real-device
   pass (phone + Windows PC on the same Wi-Fi) is still the only proof that a specific router/network
   allows client-to-client traffic.

## iPhone and Android

Both phones open the CrossSend address from the computer. Each phone shows the computer and the other phones. Tap who should receive, choose the file, and that device accepts it. The computer passes a phone-to-phone file through and does not keep it.

A phone that joined to receive can switch to **Send a file**.

## Two computers

Run CrossSend on both. They find each other on the same Wi-Fi. If a guest network blocks device-to-device traffic, use a home Wi-Fi or type the other computer's address into **Add a computer**.

USB copy off an iPhone camera roll, and sending to someone on a different network, are not in this version.
