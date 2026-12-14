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

- Mac, Apple silicon: `dist/CrossSend.dmg`
- Windows: `dist/CrossSend-Windows.zip` (unzip and keep `public` next to `CrossSend.exe`)

iOS and Android apps are not in this build. Phones join from the browser.

## iPhone and Android

Both phones open the CrossSend address from the computer. Each phone shows the computer and the other phones. Tap who should receive, choose the file, and that device accepts it. The computer passes a phone-to-phone file through and does not keep it.

A phone that joined to receive can switch to **Send a file**.

## Two computers

Run CrossSend on both. They find each other on the same Wi-Fi. If a guest network blocks device-to-device traffic, use a home Wi-Fi or type the other computer's address into **Add a computer**.

USB copy off an iPhone camera roll, and sending to someone on a different network, are not in this version.
