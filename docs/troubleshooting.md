# CrossSend troubleshooting — implementation notes

User-facing summaries live in three places and must stay in sync: the collapsed
**Troubleshooting** section on the landing (`index.html` → `#troubleshooting`),
the DMG `Read Me First.txt` (`scripts/ReadMe-Mac.txt`), and the "macOS first
launch" note in `README.md`. This file is the full version.

## Mac won't open CrossSend

The Mac build is ad-hoc signed (no Apple Developer ID in the build keychain),
so Gatekeeper shows an “Apple could not verify “CrossSend” is free of malware
that may harm your Mac or compromise your privacy” (older macOS: “unverified
developer” / damaged-app style) warning on first launch of a downloaded copy,
and the downloaded DMG/app carries the `com.apple.quarantine` attribute. This
is the expected result for any ad-hoc-signed, non-notarized build — rebuilding
does not remove it; only a Developer ID signature plus notarization does.

Steps, in order:

1. Drag `CrossSend.app` to **Applications** and try launching it once. The
   warning is what registers the blocked launch that macOS records.
2. Open **System Settings → Privacy & Security**.
3. Under Security, tap **Open Anyway** for CrossSend, then confirm **Open**.
4. Terminal alternative (use when there is no Open Anyway button, or to script
   it): quit CrossSend first so nothing is running from the quarantined copy,
   then run:

   ```sh
   xattr -dr com.apple.quarantine /Applications/CrossSend.app
   ```

   `-d` deletes the attribute recursively (`-r`) from the app bundle. Reopen
   CrossSend from Applications afterwards.

Why this exists: `scripts/make-installers.sh` only gets a stable signature when
`SIGN_IDENTITY` (and optionally `NOTARY_PROFILE`) is set. Only a Developer ID
signature **plus notarization** removes the warning for testers — there is no
landing-page wording that substitutes for that.

## Phone can't connect

1. Phone and computer must be on the **same Wi-Fi** — not a Guest network
   (client isolation blocks device-to-device traffic) and not mobile data.
2. Windows: click **Yes** on the first-run firewall prompt, or allow
   `CrossSend.exe` on a Private network. Declining it means phones cannot open
   the join address at all.
3. If the QR/link does not open, type the **alternate address** listed under
   the QR code on the host page (`/api/session` returns `addresses`; the join
   URL prefers the default-route adapter and skips 169.254/virtual adapters).
4. Close the stale phone tab and scan again. If the host session ended
   (**Stop sharing** was used, see below), relaunch CrossSend on the computer
   and scan the new code — old links hit a closed port by design.

## Stop sharing (host) and Leave session (guest)

- Host **Stop sharing** button (`public/app.js` → `#stop-sharing`, two-tap arm
  so a single tap cannot kill a session) calls `POST /api/shutdown`.
  `server.mjs` rejects non-loopback callers with 403, replies
  `{ ok: true, stopping: true }`, then after 250 ms runs `shutdownServer()`:
  clears the discovery/expire timers, closes the UDP socket (47831), unpublishes
  and destroys mDNS (`bonjour.destroy()`), ends all SSE clients, stops the HTTP
  server (`47832` by default, higher only if it was busy at boot) with
  `closeAllConnections()`, and exits the process with code 0. Exiting — not just
  closing the listener — is deliberate: a surviving headless process is how the
  port silently stays consumed. Verify on macOS with `lsof -i :47832` (empty =
  free) or by relaunching and checking the log says `CrossSend is ready` on the
  expected port.
- The host tab then shows a **Sharing stopped** screen and attempts
  `window.close()`. Browsers only allow a script to close a tab it opened; the
  app tab is opened by the OS (`open`/`start`), so `window.close()` is a
  best-effort no-op there and the stopped screen tells the user to close the tab
  themselves. There is no server-side way to close a user's browser tab.
- A phone **Leave session** button calls `POST /api/guest/leave` with the guest
  token. The server deletes the guest and ends its SSE stream immediately, so
  the host drops the phone card at once instead of waiting for the ~8 s
  freshness window in `guestPeers()`. The phone clears `sessionStorage`
  (`ferry-guest`), stops its poll/ping timers, and returns to the join screen.

## Dark mode (landing + app)

- `<html data-theme="light|dark">` drives CSS variables in root `style.css` and
  `public/style.css` (`:root[data-theme="dark"]` overrides the light palette;
  `color-scheme` follows the theme so scrollbars/form controls match).
- An inline script in both `index.html` and `public/index.html` runs before the
  stylesheet paints: it reads `localStorage` key `crosssend-theme`, else falls
  back to `prefers-color-scheme`, else light. No saved choice = follow the OS.
- Toggle buttons (landing nav `#theme-toggle`, app header) flip and persist the
  choice, update the `theme-color` meta, and fire GA4 `theme_change`. The QR
  image keeps a white background in both themes so phone cameras can scan it.

## Where downloads and visits are tracked

- **Actual file downloads:** GitHub Release asset `download_count` on the public
  `rohitmishra98/crosssend` repo. Quickest check, no credentials:

  ```sh
  npm run analytics            # GitHub totals (includes your own test downloads)
  ```

  GA4 `download_click` counts button clicks only, not completed transfers.
- **Visits and funnel:** GA4 property for measurement ID `G-WD2ZR8VRXF` at
  <https://analytics.google.com/analytics/web/> — `page_view` (auto-sent once by
  gtag; never log it manually or it double-counts), `landing_ready`,
  `guide_view`, `troubleshooting_view`, `download_click`, `theme_change`, and in
  the app `app_open`, `guest_scan`, `guest_join`, `guest_leave`,
  `sharing_stopped`, `newsletter_signup`, `feedback_submit`.
  `npm run analytics` also prints GA4 unique visitors/events when
  `GOOGLE_APPLICATION_CREDENTIALS` points at a Firebase service-account JSON
  (kept outside the repo) whose email is a Viewer on the GA4 property.
- **Email list / feedback:** Firestore project `crosssend-x` →
  `newsletter_subscribers` and `feedback` collections (create-only rules), at
  <https://console.firebase.google.com/project/crosssend-x/firestore/data> or via
  the same analytics script with the service account.
