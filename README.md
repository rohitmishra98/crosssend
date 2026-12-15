# CrossSend

Send a file from an iPhone to a Windows PC on the same Wi-Fi. A Mac, a second iPhone, or an Android phone can join that same session and send to any other device in it. The receiver accepts. CrossSend does not upload the file and does not cap the size.

## Landing page and hosting

The marketing site is at the **repo root** (`index.html`). It is live on Netlify at
**https://crosssend.netlify.app/** (`netlify.toml` publishes the root as static files; no Node build).
Deploy with `scripts/deploy-landing.sh`, which stages only the landing files so `node_modules/`,
`dist/`, and `downloads/` are never uploaded.

Installers are **GitHub Releases** on the public `rohitmishra98/crosssend` repo. After
`scripts/make-installers.sh`, upload `dist/CrossSend.dmg` and `dist/CrossSend-Windows.zip` to a new
release; `downloadUrls` in `analytics-config.js` already points at `releases/latest/download/`.

GitHub Pages (`https://rohitmishra98.github.io/crosssend/`, folder `/`) still works as a fallback.

Download buttons use real file links with the `download` attribute. The top-right **Download** button picks Mac or Windows from the visitor’s device when it can.

## Firebase analytics (free)

Google Tag Manager is **optional**. Firebase Analytics covers page views, app opens, `download_click` (mac/windows), newsletter, and feedback events.

1. Create a Firebase project → add a **Web** app → copy the config object.
2. Paste into root `analytics-config.js` and `public/analytics-config.js` (same values).
3. Enable **Analytics** and create a **Firestore** database.
4. Deploy rules from `firestore.rules.example` (create-only for `newsletter_subscribers` and `feedback`).
5. Optional: set `gtmContainerId` in those config files if you still want GTM.

Until config is filled in, the site and app work; events and email storage are skipped.

## SEO

The landing page includes title, description, Open Graph, JSON-LD, `robots.txt`, and `sitemap.xml`. Ranking still depends on links and content; the intro line mentions iPhone↔Windows/Android search phrases without stuffing keywords.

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

**macOS first launch:** builds are ad-hoc signed, not notarized, so another Mac shows an
"unverified developer" warning. Use System Settings → Privacy & Security → **Open Anyway**, or run
`xattr -dr com.apple.quarantine /Applications/CrossSend.app`. To ship a warning-free build, sign with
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
4. After publishing a release, `scripts/deploy-landing.sh` and check the landing FAQ/links on
   https://crosssend.netlify.app. A final real-device pass (phone + Windows PC on the same Wi-Fi) is
   still the only proof that a specific router/network allows client-to-client traffic.

## iPhone and Android

Both phones open the CrossSend address from the computer. Each phone shows the computer and the other phones. Tap who should receive, choose the file, and that device accepts it. The computer passes a phone-to-phone file through and does not keep it.

A phone that joined to receive can switch to **Send a file**.

## Two computers

Run CrossSend on both. They find each other on the same Wi-Fi. If a guest network blocks device-to-device traffic, use a home Wi-Fi or type the other computer's address into **Add a computer**.

USB copy off an iPhone camera roll, and sending to someone on a different network, are not in this version.
