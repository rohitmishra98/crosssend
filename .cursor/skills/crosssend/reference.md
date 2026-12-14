# CrossSend reference

## Roles

- Loopback browser is the host. Accept and send APIs are loopback-only.
- A LAN browser is a guest. Guests send `X-Ferry-Guest`. EventSource guests pass `token` in the query.
- Offers: `in` is to the computer (the computer accepts). `out-guest` is to a phone (that phone accepts). Phone-to-phone sets `to` to the other guest id. The computer does not accept those. Outbox files download only with the target guest token.

## Identity

- `~/.ferry/config.json` (or `FERRY_HOME`) stores device id and name.
- Guests are in memory. `POST /api/guests` body is `{ name, clientId }`. Same `clientId` or same name replaces the previous guest.
- `guestPeers()` collapses by `clientId` or name, newest `lastSeen` wins.

## Discovery and env

- UDP broadcast port 47831, JSON v1: id, name, http port.
- HTTP default 47832 on `0.0.0.0`.
- mDNS type `_ferry._tcp` via `bonjour-service`. “Service name is already in use” means another Ferry/CrossSend process is up. HTTP can still serve. Phones do not need mDNS if they open the URL.
- Env: `FERRY_PORT`, `FERRY_NAME`, `FERRY_HOME`, `FERRY_INBOX`, `FERRY_PEERS`, `FERRY_NO_OPEN`, `FERRY_ROOT`.
- Node >= 20. `appRoot()` serves `public/` from beside `process.execPath` when present, else `__dirname`.

## Transfers

- `server.requestTimeout`, `headersTimeout`, and `timeout` are 0. Receive and outbox pipes call `req.setTimeout(0)`.
- Progress publishes about every 250ms.
- The UI locks devices while a send runs (`transferLock` / guest `sending`) and shows percent plus bytes.
- Cancel aborts the prepare `fetch` and the XHR. The server treats an aborted PUT as cancel, deletes the `.partial`, and does not save a short file.
- Guest saves: `GET /api/guest/saves` lists this guest’s outbox. The page keeps one Save link per file. The file is removed after the download stream closes, or after 10 minutes.

## Join flow

1. Send or Receive.
2. Code scanned. On the web, opening the QR URL is the scan. Future iOS/Android apps open the camera here.
3. Name, then Connect.
4. Saved `sessionStorage` key `ferry-guest` (token + intent) skips the wizard.

## What is explicitly out

- Personal Hotspot / “Not on this Wi-Fi”.
- USB camera-roll copy.
- Cross-internet relay.
- A public free VPN.
- Submitting the current browser session as an App Store or Play Store app.
- iOS App Store webviews of a computer URL (Guideline 4.2). A later native LAN app is a separate project. Mac App Store sandbox fights a listening port; the notarized DMG is the desktop ship path.
