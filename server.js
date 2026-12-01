// ============================================================================
// NebulaBrowse — secure allowlist web proxy
// Node 18+ (uses the built-in global fetch). Express + express-rate-limit.
//
// Security model, in brief:
//  1. Only http/https URLs, no embedded credentials, ports 80/443 only.
//  2. Destination control: allowlist mode (default) or blocklist mode.
//     There is NO open mode — the proxy can never be unrestricted.
//  3. SSRF protection: every hostname is resolved with dns.lookup and EVERY
//     resolved address is checked against private/loopback/link-local/
//     reserved ranges (including 169.254.0.0/16, the cloud metadata range).
//     Literal IP hostnames are checked the same way, without DNS.
//  4. Redirects are followed manually (max 5) and each hop is re-validated
//     (URL + DNS + allowlist), so a redirect cannot smuggle in a blocked host.
//  5. Responses are capped at 10 MB, upstream fetches time out after 15 s,
//     hop-by-hop headers and set-cookie are stripped, and HTML/CSS are
//     rewritten so links and assets keep flowing through the proxy.
// ============================================================================

const express = require("express");
const rateLimit = require("express-rate-limit");
const dns = require("dns").promises;
const net = require("net");
const path = require("path");

const config = require("./config");

const app = express();
const PORT = process.env.PORT || 3000;
const startedAt = Date.now();

app.disable("x-powered-by");

// ---------------------------------------------------------------------------
// Security headers (set manually — no extra dependency needed)
// ---------------------------------------------------------------------------
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-XSS-Protection", "0");
  next();
});

// ---------------------------------------------------------------------------
// Request logging (method, path, status, ms) — console only
// ---------------------------------------------------------------------------
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(
      `${new Date().toISOString()} ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`
    );
  });
  next();
});

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------
const limitHandler = (message) => (req, res) =>
  res.status(429).json({ error: message });

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: config.GLOBAL_RATE_LIMIT,
    max: config.GLOBAL_RATE_LIMIT, // older express-rate-limit versions use `max`
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: limitHandler("Too many requests. Slow down and try again shortly."),
  })
);

const proxyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: config.PROXY_RATE_LIMIT,
  max: config.PROXY_RATE_LIMIT,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: limitHandler(
    `Proxy rate limit reached (${config.PROXY_RATE_LIMIT} requests/minute). Please wait a moment.`
  ),
});

// ===========================================================================
// IP-range helpers — SSRF protection
// ===========================================================================

function ipv4ToInt(ip) {
  return ip.split(".").reduce((acc, o) => (acc << 8) + parseInt(o, 10), 0) >>> 0;
}

function ipv4InCidr(ip, cidr) {
  const [base, bitsStr] = cidr.split("/");
  const bits = parseInt(bitsStr, 10);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

// IPv4 ranges that must never be proxied: private, loopback, link-local
// (covers the 169.254.169.254 cloud-metadata address), CGNAT, documentation
// and other reserved space, plus multicast/reserved.
const IPV4_BLOCKED_CIDRS = [
  "0.0.0.0/8", // "this network"
  "10.0.0.0/8", // private
  "100.64.0.0/10", // CGNAT / shared address space
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local (cloud metadata lives here)
  "172.16.0.0/12", // private
  "192.0.0.0/24", // IETF protocol assignments
  "192.0.2.0/24", // TEST-NET-1 documentation
  "192.168.0.0/16", // private
  "198.51.100.0/24", // TEST-NET-2 documentation
  "203.0.113.0/24", // TEST-NET-3 documentation
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reserved / future use
];

// Expand an IPv6 address into 8 groups of 16-bit numbers (or null if invalid).
// Handles "::" compression and embedded IPv4 (e.g. ::ffff:192.0.2.1).
function parseIPv6(ip) {
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const expand = (arr) => {
    const out = [];
    for (const part of arr) {
      if (!part) continue;
      if (part.includes(".")) {
        if (net.isIP(part) !== 4) return null;
        const n = ipv4ToInt(part);
        out.push((n >>> 16) & 0xffff, n & 0xffff);
      } else {
        const v = parseInt(part, 16);
        if (Number.isNaN(v) || v < 0 || v > 0xffff) return null;
        out.push(v);
      }
    }
    return out;
  };
  const head = expand(halves[0] ? halves[0].split(":") : []);
  if (head === null) return null;
  if (halves.length === 1) {
    return head.length === 8 ? head : null;
  }
  const tail = expand(halves[1] ? halves[1].split(":") : []);
  if (tail === null) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  return [...head, ...Array(missing).fill(0), ...tail];
}

function isBlockedIPv6(ip) {
  const g = parseIPv6(ip.toLowerCase());
  if (!g) return true; // unparseable -> treat as blocked
  const allZero = g.every((x) => x === 0);
  if (allZero) return true; // ::
  if (g[7] === 1 && g.slice(0, 7).every((x) => x === 0)) return true; // ::1 loopback
  if (g[0] >= 0xfe80 && g[0] <= 0xfebf) return true; // fe80::/10 link-local
  if (g[0] >= 0xfc00 && g[0] <= 0xfdff) return true; // fc00::/7 unique-local
  if (g[0] >= 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) — check the embedded IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    const v4 = `${(g[6] >>> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >>> 8) & 0xff}.${g[7] & 0xff}`;
    return isBlockedIPv4(v4);
  }
  // NAT64 well-known prefix 64:ff9b::/96 — check the embedded IPv4 address.
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0) {
    const v4 = `${(g[6] >>> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >>> 8) & 0xff}.${g[7] & 0xff}`;
    return isBlockedIPv4(v4);
  }
  return false;
}

function isBlockedIPv4(ip) {
  return IPV4_BLOCKED_CIDRS.some((cidr) => ipv4InCidr(ip, cidr));
}

// True when an IP address (v4 or v6) is in any blocked range.
function isBlockedIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIPv4(ip);
  if (version === 6) return isBlockedIPv6(ip);
  return true; // not an IP at all — safest to block
}

// ===========================================================================
// Destination validation
// ===========================================================================

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function hostMatches(host, entry) {
  return host === entry || host.endsWith("." + entry);
}

// Validate a target URL string. Returns a URL object or throws an httpError
// (400 invalid, 403 blocked, 502 unresolvable). Re-run on every redirect hop.
async function validateTarget(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw httpError(400, "That doesn't look like a valid URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw httpError(400, "Only http:// and https:// URLs are allowed.");
  }
  if (url.username || url.password) {
    throw httpError(400, "URLs with embedded usernames or passwords are not allowed.");
  }

  const host = url.hostname.toLowerCase();
  if (!host) {
    throw httpError(400, "The URL must include a hostname.");
  }

  const port = url.port ? parseInt(url.port, 10) : url.protocol === "https:" ? 443 : 80;
  if (port !== 80 && port !== 443) {
    throw httpError(400, "Only ports 80 and 443 are allowed.");
  }

  // Always-blocked hostnames (local names, metadata endpoints).
  if (config.BLOCKED_HOSTS.some((b) => hostMatches(host, b.toLowerCase()))) {
    throw httpError(403, "This destination is blocked by the site owner.");
  }

  // Destination control.
  if (config.ALLOWLIST_MODE === "allowlist") {
    const allowed = config.ALLOWED_HOSTS.some((a) => hostMatches(host, a.toLowerCase()));
    if (!allowed) {
      throw httpError(
        403,
        "This destination is not on the allowlist. The site owner controls which destinations are permitted."
      );
    }
  } else if (config.ALLOWLIST_MODE !== "blocklist") {
    // Any mode other than allowlist/blocklist is a configuration error.
    throw httpError(500, "Proxy is misconfigured (unknown ALLOWLIST_MODE).");
  }

  // SSRF check: literal IPs are checked directly; hostnames are resolved and
  // EVERY resolved address must be public.
  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw httpError(403, "That address is private, loopback or reserved and cannot be proxied.");
    }
  } else {
    let addresses;
    try {
      addresses = await dns.lookup(host, { all: true });
    } catch {
      throw httpError(502, `Could not resolve the hostname "${host}".`);
    }
    if (!addresses || addresses.length === 0) {
      throw httpError(502, `Could not resolve the hostname "${host}".`);
    }
    for (const entry of addresses) {
      if (isBlockedIp(entry.address)) {
        throw httpError(403, "That hostname resolves to a private or reserved address.");
      }
    }
  }

  return url;
}

// ===========================================================================
// Upstream fetch (manual redirects, timeout, size cap)
// ===========================================================================

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

async function fetchUpstream(startUrl) {
  let url = startUrl;
  let response = null;

  for (let hop = 0; hop <= config.MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.FETCH_TIMEOUT_MS);
    try {
      response = await fetch(url.toString(), {
        method: "GET",
        redirect: "manual", // we validate every redirect hop ourselves
        signal: controller.signal,
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
    } catch (err) {
      if (err.name === "AbortError") {
        throw httpError(502, "The site took too long to respond (15 second timeout).");
      }
      throw httpError(502, `Could not reach the site: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) break; // redirect with nowhere to go — treat as final
      if (hop === config.MAX_REDIRECTS) {
        throw httpError(502, "Too many redirects (over 5).");
      }
      // Re-validate the redirect target from scratch (URL + DNS + allowlist).
      url = await validateTarget(new URL(location, url).toString());
      continue;
    }
    break;
  }

  return { response, finalUrl: url };
}

// Read a response body with a hard size cap (aborts early on oversize bodies).
async function readBodyCapped(response) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > config.MAX_RESPONSE_BYTES) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw httpError(413, "The page is too large to proxy (over 10 MB).");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err && err.status) throw err;
    throw httpError(502, "Failed while reading the site's response.");
  }
  return Buffer.concat(chunks);
}

// ===========================================================================
// HTML / CSS rewriting — keep proxied pages working through the proxy
// ===========================================================================

// Resolve a possibly-relative URL against the page's base URL and return the
// proxied form ("/api/proxy?url=..."), or null when it must be left alone
// (fragments, data: URIs, javascript:, mailto:, already-proxied URLs).
function toProxyUrl(raw, base) {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  if (
    value.startsWith("#") ||
    value.startsWith("data:") ||
    value.startsWith("javascript:") ||
    value.startsWith("mailto:") ||
    value.startsWith("tel:") ||
    value.startsWith("/api/proxy?url=")
  ) {
    return null;
  }
  try {
    const absolute = new URL(value, base);
    if (absolute.protocol !== "http:" && absolute.protocol !== "https:") return null;
    return "/api/proxy?url=" + encodeURIComponent(absolute.toString());
  } catch {
    return null;
  }
}

// Rewrite url(...) references inside a CSS string.
function rewriteCssUrls(css, base) {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, quote, url) => {
    const proxied = toProxyUrl(url, base);
    return proxied ? `url(${quote}${proxied}${quote})` : match;
  });
}

function rewriteHtml(html, base) {
  let out = html;
  // A <base> tag would defeat the rewriting, so drop it.
  out = out.replace(/<base\b[^>]*>/gi, "");
  // href / src / action / poster attributes (quoted AND unquoted values —
  // real-world HTML often omits the quotes, e.g. <script src=/s.js>).
  out = out.replace(
    /((?:href|src|action|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, prefix, dq, sq, uq) => {
      const value = dq !== undefined ? dq : sq !== undefined ? sq : uq;
      const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : "";
      const proxied = toProxyUrl(value, base);
      return proxied ? `${prefix}${quote}${proxied}${quote}` : match;
    }
  );
  // srcset attributes ("url 1x, url 2x, ...").
  out = out.replace(/srcset\s*=\s*(["'])(.*?)\1/gi, (match, quote, value) => {
    const rewritten = value
      .split(",")
      .map((part) => {
        const [u, ...desc] = part.trim().split(/\s+/);
        const proxied = toProxyUrl(u, base);
        return proxied ? [proxied, ...desc].join(" ") : part.trim();
      })
      .join(", ");
    return `srcset=${quote}${rewritten}${quote}`;
  });
  // <style> blocks.
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (match, open, css, close) => {
    return open + rewriteCssUrls(css, base) + close;
  });
  // Inline style="..." attributes.
  out = out.replace(/style\s*=\s*(["'])(.*?)\1/gi, (match, quote, value) => {
    return `style=${quote}${rewriteCssUrls(value, base)}${quote}`;
  });
  return out;
}

// ===========================================================================
// Error responses — JSON for API callers, a friendly HTML page for browsers
// (the iframe sends Accept: text/html, so it gets the readable page).
// ===========================================================================

function sendError(req, res, status, message) {
  const accept = req.headers.accept || "";
  const wantsHtml = accept.includes("text/html") && !accept.includes("*/*");
  if (wantsHtml) {
    return res.status(status).type("text/html; charset=utf-8").send(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>NebulaBrowse — Error</title>` +
        `<style>body{margin:0;background:#0a0618;color:#f1eefc;font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center}div{max-width:520px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#a79fc7;line-height:1.6}code{background:#1b1238;padding:2px 8px;border-radius:6px}</style></head>` +
        `<body><div><h1>Couldn't load that page</h1><p id="proxy-error-message"></p></div>` +
        `<script>document.getElementById('proxy-error-message').textContent = ${JSON.stringify(message)};</script>` +
        `</body></html>`
    );
  }
  return res.status(status).json({ error: message });
}

// ===========================================================================
// Public API
// ===========================================================================

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    mode: config.ALLOWLIST_MODE,
    uptime: Math.round(process.uptime()),
  });
});

app.get("/api/config", (req, res) => {
  // Public info only — never secrets. The allowlist itself is not exposed,
  // only its size, so the endpoint can't be used to enumerate destinations.
  res.json({
    mode: config.ALLOWLIST_MODE,
    allowlistCount: config.ALLOWED_HOSTS.length,
    searchEngines: Object.fromEntries(
      Object.entries(config.SEARCH_ENGINES).map(([key, value]) => [key, value.label])
    ),
  });
});

// ---------------------------------------------------------------------------
// The proxy endpoint. app.all so that simple POST forms keep working
// (the posted body is ignored; the target is fetched with GET).
// ---------------------------------------------------------------------------
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "set-cookie", // never leak upstream cookies to the visitor
  "content-encoding", // fetch already decompressed the body
  "content-length", // recomputed for the (possibly rewritten) body
]);

app.all("/api/proxy", proxyLimiter, async (req, res) => {
  try {
    const target = req.query.url;
    if (!target || typeof target !== "string") {
      throw httpError(400, "Missing ?url= parameter. Give the full address to open, e.g. ?url=https://example.com");
    }

    const startUrl = await validateTarget(target);
    const { response, finalUrl } = await fetchUpstream(startUrl);

    if (response.status === 404) {
      throw httpError(404, "The site says that page doesn't exist (404).");
    }
    if (response.status >= 400) {
      throw httpError(502, `The site answered with an error (${response.status}).`);
    }

    const contentType = response.headers.get("content-type") || "application/octet-stream";
    const body = await readBodyCapped(response);

    // Forward safe headers only.
    response.headers.forEach((value, name) => {
      if (!HOP_BY_HOP.has(name.toLowerCase())) {
        res.setHeader(name, value);
      }
    });
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (contentType.includes("text/html")) {
      const rewritten = rewriteHtml(body.toString("utf8"), finalUrl.toString());
      return res.status(response.status).type("text/html; charset=utf-8").send(rewritten);
    }
    if (contentType.includes("text/css")) {
      const rewritten = rewriteCssUrls(body.toString("utf8"), finalUrl.toString());
      return res.status(response.status).type("text/css; charset=utf-8").send(rewritten);
    }

    // Images, JS, fonts and everything else pass through untouched.
    return res.status(response.status).type(contentType).send(body);
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    const message = err && err.message ? err.message : "Something went wrong on the proxy.";
    if (status >= 500) console.error("Proxy error:", err);
    return sendError(req, res, status, message);
  }
});

// ---------------------------------------------------------------------------
// Static frontend + fallback
// ---------------------------------------------------------------------------
app.use(express.static(path.join(__dirname, "public")));

app.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`NebulaBrowse running at http://localhost:${PORT}`);
    console.log(`Mode: ${config.ALLOWLIST_MODE} (${config.ALLOWED_HOSTS.length} allowed hosts)`);
  });
}

// Exported for tests and tooling. Running `node server.js` still starts the
// server normally (see the require.main guard above).
module.exports = {
  app,
  isBlockedIp,
  isBlockedIPv4,
  isBlockedIPv6,
  validateTarget,
  rewriteHtml,
  rewriteCssUrls,
  toProxyUrl,
};
