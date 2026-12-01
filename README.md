# NebulaBrowse — Browse beyond

A complete, working full-stack web proxy with a polished, browser-like
interface. Dark purple / black / blue theme, tabbed browsing, quick links,
recent sites, built-in tools (calculator, notes, Pomodoro timer, unit
converter) and a settings page with themes and accent colors.

**No games section** — this build intentionally ships without one.

## Features

- **Homepage** — large search/URL bar, quick links, recently visited sites
  (stored only on your device).
- **Browser** — real tabs (open / switch / close), back, forward, reload and
  home buttons, per-tab history, loading spinner and friendly error pages.
- **Apps & Tools** — Calculator, Notes (saved in localStorage), Pomodoro
  timer (25 / 5 min), Unit converter (length, temperature, weight).
- **Settings** — three themes (Dark Nebula, Light, Midnight Blue), four
  accent colors, search engine picker (DuckDuckGo / Google / Bing),
  animated-background toggle, clear-history button, live proxy status.
- **Secure proxy backend** — allowlist or blocklist destination control,
  SSRF protection (DNS resolution checked against private / loopback /
  link-local / reserved ranges, including the 169.254.169.254 cloud-metadata
  address), redirect re-validation, 15 s timeout, 10 MB response cap,
  rate limiting, HTML/CSS link rewriting so proxied pages keep working.

## Quick start (local)

Requirements: **Node.js 18+** and npm.

```bash
cd nebula-browse
npm install
npm start
```

Then open **http://localhost:3000** in your browser.

The server prints its mode and allowed-host count on startup. The port can
be changed with the `PORT` environment variable:

```bash
PORT=8080 npm start
```

## How the proxy works

`GET /api/proxy?url=<encoded target>` fetches the target server-side and
returns it through your own origin:

1. The URL is validated (http/https only, no embedded credentials,
   ports 80/443 only).
2. The hostname is checked against the allowlist/blocklist in `config.js`.
3. The hostname is resolved with DNS and **every** resolved address is
   checked against private/loopback/link-local/reserved ranges. Literal IP
   hostnames are checked the same way. Blocked destinations get a 403.
4. The fetch follows at most 5 redirects, re-validating each hop.
5. HTML responses have `href` / `src` / `action` / `poster` / `srcset` and
   CSS `url(...)` references rewritten to `/api/proxy?url=...`, and any
   `<base>` tag is removed, so links and assets keep flowing through the
   proxy. CSS is rewritten the same way; images, JS and fonts pass through
   unchanged. Cookies from upstream sites are stripped.
6. Errors come back as clean JSON (`400` invalid URL, `403` blocked
   destination, `404` upstream not found, `413` too large, `429` rate
   limited, `502` upstream error / timeout). When a real browser (the
   in-app iframe) asks, the error is a friendly HTML page instead.

Other endpoints:

| Endpoint | What it does |
| --- | --- |
| `GET /api/health` | `{ status, mode, uptime }` |
| `GET /api/config` | Public info only: mode, allowlist size, search engines |

## Configuring destinations (for the site owner)

Edit **`config.js`** and restart the server:

```js
ALLOWLIST_MODE: "allowlist",   // "allowlist" (recommended) or "blocklist"
ALLOWED_HOSTS: [
  "en.wikipedia.org",
  "www.github.com",
  // ... add hosts here. Subdomains are included automatically.
],
BLOCKED_HOSTS: [
  "localhost",                 // always blocked, in every mode
],
```

- **Allowlist mode (default):** only the listed hosts (and their
  subdomains) can be proxied. Everything else is rejected with 403.
- **Blocklist mode:** everything is proxied except `BLOCKED_HOSTS`.
- There is **no open mode** — the proxy cannot be configured to allow
  arbitrary destinations without a list.

Rate limits and fetch limits live in `config.js` too
(`PROXY_RATE_LIMIT`, `GLOBAL_RATE_LIMIT`, `FETCH_TIMEOUT_MS`,
`MAX_RESPONSE_BYTES`, `MAX_REDIRECTS`).

## Deploying

### Render (free tier)

1. Push this folder to a Git repo.
2. In Render: **New → Web Service**, connect the repo.
3. Build command: `npm install` · Start command: `npm start`.
4. Render sets `PORT` automatically — the server reads it.

### Railway

1. `railway init` in the project folder, then `railway up`.
2. Railway sets `PORT` automatically.

### Any VPS (Ubuntu)

```bash
# install Node 18+
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

cd nebula-browse
npm install --omit=dev
PORT=3000 nohup node server.js > nebula.log 2>&1 &
```

Put it behind a reverse proxy (nginx / Caddy) with HTTPS in front for
production use, and keep the allowlist tight.

## Known limitations (honest notes)

- **JavaScript-heavy single-page apps** (e.g. Google Search results,
  YouTube, social feeds) may only partially work: the proxy rewrites HTML
  and CSS links, but client-side code that builds URLs at runtime or talks
  to APIs over `fetch`/`XMLHttpRequest` can bypass the rewriting. Light,
  server-rendered pages (Wikipedia, MDN, news articles, documentation)
  work best. DuckDuckGo's lightweight HTML endpoint is the default search
  engine for exactly this reason.
- **Logins and accounts do not carry over.** Upstream cookies are stripped
  and every request is anonymous, so sites that require sign-in will ask
  you to sign in again — and then won't stay signed in.
- **POST forms** are proxied as GET fetches of the form's action URL; the
  submitted data is not forwarded.
- **No WebSockets** and no streaming media through the proxy.
- **Some sites actively block proxies** (bot protection, strict CSP or
  `X-Frame-Options` on their own assets) and will refuse to load.
- **The proxy does not make browsing anonymous.** The server operator can
  see which allowed destinations are requested; rate limits and the
  allowlist exist to keep the service safe and lawful. Use it only for
  destinations you are allowed to visit.

## Project structure

```
nebula-browse/
├── package.json          # express + express-rate-limit
├── config.js             # owner settings: mode, allowlist, limits
├── server.js             # Express backend + secure proxy
├── public/
│   ├── index.html        # single-page app (Home / Browser / Apps / Settings)
│   ├── css/style.css     # themes, glassmorphism, responsive layout
│   └── js/
│       ├── app.js        # views, tabs, history, settings, starfield
│       └── tools.js      # calculator, notes, pomodoro, converter
└── README.md
```

## License

MIT — original code and branding. "NebulaBrowse" is an original name and
design; it is not affiliated with any existing proxy project.
