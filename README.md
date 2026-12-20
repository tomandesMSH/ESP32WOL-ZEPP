# PC Power (ESP32WOL-ZEPP)

A Zepp OS mini-app that turns your PC on and off from your watch, through the
[ESP32WOL](https://github.com/tomandesMSH/ESP32WOL) board and [ntfy](https://ntfy.sh).

Interactive preview of the watch screen: <https://tomandes.eu/ESP32WOL-ZEPP/> (source in `docs/index.html`).

```
app.js              App entry (zml BaseApp)
page/index.js       Watch screen: big Power ON, smaller Power OFF (tap twice), status line
app-side/index.js   Side Service (runs in the Zepp phone app): publishes to ntfy, polls for the reply
setting/index.js    Settings App (in the Zepp phone app): server, topics, token, secret word
shared/ntfy.js      URL/config validation, ntfy parsing, firmware reply matching (no Zepp APIs)
tests/              node --test for shared/ntfy.js
tools/make-icon.mjs Generates the app icon (npm run icon)
docs/index.html     GitHub Pages preview (round + square screens, same layout math as the watch)
app.json            Manifest: round ("r") and square ("s") screens, API 3.0+
```

## How it works

1. You tap **Power ON** (or **Power OFF**, then **Confirm OFF** within 4 s).
2. The watch asks the phone. The Side Service reads the settings and publishes `on` / `off` to the
   command topic (`POST <server>/<command topic>`), prefixed by your secret word if you set one.
   The watch shows **Sent, waiting for ESP…**
3. The Side Service polls the reply topic (`GET <server>/<reply topic>/json?poll=1&since=…`)
   every 2 s for up to 20 s, starting from the server's own publish time.
4. When the ESP's reply arrives the watch vibrates and shows the result.

The ESP32WOL firmware replies in Czech. The app maps its replies like this:

| ESP reply (reply topic) | Watch shows |
| --- | --- |
| `Prikaz 'on' proveden …` | PC is starting |
| `Prikaz 'off' proveden …` | PC is shutting down |
| `PC uz bezi, prikaz 'on' ignorovan.` | PC is already on |
| `PC uz nebezi, prikaz 'off' ignorovan.` | PC is already off |
| `Prikaz '…' ignorovan, rele je prave aktivni.` | ESP is busy, try again |
| `Neznamy prikaz '…'` | ESP rejected it. Check the secret word. |
| nothing within 20 s | No reply from ESP |

Other messages on the reply topic (`ESP online`, `status` answers, the boot check ~60 s after
`on`) are ignored. The app only sends `on` and `off`. `kill` (forced 6 s press) is deliberately
not on the watch.

## Privacy and security

- Settings live only in the Zepp app's `settingsStorage` for this mini-app. The watch never sees
  the topics or token.
- The Side Service talks to **one host only**: the ntfy server you configured. Every URL is
  built in `shared/ntfy.js` from the validated server URL and topic names:
  - the server URL must be plain `http(s)://host[:port][/path]`. Values with a user name, `@`,
    query or fragment are rejected, so the topic and token can't be redirected to another host.
  - topics must match ntfy's own rule (`A-Z a-z 0-9 - _`, max 64).
  - a token is only sent over `https://`. With `http://` and a token set, nothing is sent.
- URLs, topics and the token are never logged.
- No analytics and no other network requests from the app. (The **Zeus CLI** on your computer
  talks to Zepp's servers on its own. That is the developer tool, not this app.)
- Anyone who knows a public ntfy topic name can read and write it. Use a long random topic name,
  ideally with an access token and/or the ESP's secret word (`CFG_COMMAND_TOKEN`).

## Setup

### 1. The ESP

Flash [ESP32WOL](https://github.com/tomandesMSH/ESP32WOL) and note these values from its
configuration. You'll copy them into the app:

| ESP constant | App setting |
| --- | --- |
| `CFG_NTFY_SERVER` | Server URL |
| `CFG_NTFY_TOPIC` | Command topic |
| `CFG_NTFY_DIAG_TOPIC` (empty = `<topic>-status`) | Reply topic (empty = `<command topic>-status`) |
| `CFG_NTFY_AUTH_TOKEN` | Access token |
| `CFG_COMMAND_TOKEN` | Secret word |

Check it works first: `curl -d "status" https://ntfy.sh/<command topic>` should produce a reply on
`https://ntfy.sh/<reply topic>/raw`.

### 2. Install the tools

You need Node.js 18 or newer.

```bash
npm i -g @zeppos/zeus-cli
cd ESP32WOL-ZEPP
npm install
npm test          # optional: tests for the ntfy helpers
```

### 3. Turn on developer mode in the Zepp app

1. In the Zepp app on your phone, go to **Profile → Settings → About**.
2. Tap the Zepp logo 7 times. A **Developer Mode** entry appears under Profile → Settings.
3. Make sure your watch is paired and connected.

### 4. Run it

- **Simulator:** install the Zepp OS Simulator from the Zepp developer docs, start it, then run
  `zeus dev`. Pick a round device (e.g. Balance) and a square one (e.g. GTS 4 or Bip 6) to check
  both layouts.
- **Real watch:** run `zeus preview`, log in to your Zepp developer account when asked, pick your
  device, then scan the QR code with **Zepp app → Profile → Settings → Developer Mode → Scan**.

### 5. Fill in the settings

Zepp app → **Profile → your watch → App Settings → PC Power**. Enter the command topic (and the
others if you changed them on the ESP). The **Status** card at the top says **Ready** when the
settings are valid and shows the result of the last command.

Tokens and the secret word are masked after saving (only the last 4 characters show). To change
one, paste the new value. To clear it, tap **Remove**.

## Errors on the watch

| Message | Meaning |
| --- | --- |
| No command topic. Set it in the Zepp app. | Settings not filled in yet |
| Server URL is invalid. / Command topic is invalid. | Fix the value in the Settings App |
| Use an https:// server when a token is set. | The token is never sent over plain http |
| Access denied. Check the token. | ntfy returned 401/403 |
| ntfy rate limit. Try again later. | ntfy returned 429 |
| No network. Check phone internet. | The phone couldn't reach the ntfy server |
| No reply from ESP | Sent, but no matching reply within 20 s. The ESP is offline, the reply topic is wrong, or the secret word is wrong (the ESP silently ignores a wrong secret word) |
| Phone not reachable. Is the Zepp app open? | The watch couldn't reach the Side Service (Bluetooth, or the Zepp app was closed) |

## Notes

- `appId` in `app.json` is a placeholder. If `zeus preview` complains, create an app in the Zepp
  developer console and paste its ID there.
- `@zeppos/zml` is pinned to `0.0.43`. 0.0.50 has a class field named `set`, which the Bip 6's
  QuickJS compiler rejects with "invalid property name".
- The screen stays on while waiting for the reply, so the result isn't missed.
- With a PC IP configured, the ESP pings the PC before acting, so the reply can take a few
  seconds. Its boot check ~60 s later is outside the 20 s window and is not shown.
- Reply matching is in `classifyReply()` in `shared/ntfy.js`. If you change the firmware's
  messages, update it and the tests.
