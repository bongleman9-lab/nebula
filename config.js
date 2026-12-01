// NebulaBrowse — owner configuration.
//
// This is the ONLY file the site owner needs to edit to control where the
// proxy is allowed to go. There is deliberately no "open" mode: the proxy
// always enforces either an allowlist or a blocklist, so it can never become
// an unrestricted open proxy.

module.exports = {
  // Destination control mode:
  //   "allowlist" — ONLY hosts in ALLOWED_HOSTS (and their subdomains) are proxied. (default, recommended)
  //   "blocklist" — everything is proxied EXCEPT hosts in BLOCKED_HOSTS.
  // "open" is NOT a supported mode.
  ALLOWLIST_MODE: "allowlist",

  // Hosts that may be proxied in allowlist mode. A host entry also permits
  // its subdomains (e.g. "wikipedia.org" permits "en.wikipedia.org").
  // Add or remove entries here, then restart the server.
  ALLOWED_HOSTS: [
    // Reference / encyclopaedia
    "en.wikipedia.org",
    "www.wikipedia.org",
    "wikipedia.org",
    // Search engines (used by the in-app search box)
    "www.duckduckgo.com",
    "html.duckduckgo.com",
    "duckduckgo.com",
    "www.google.com",
    "www.bing.com",
    "bing.com",
    // Developer resources
    "www.github.com",
    "github.com",
    "raw.githubusercontent.com",
    "www.stackoverflow.com",
    "stackoverflow.com",
    "www.mozilla.org",
    "developer.mozilla.org",
    // News
    "www.bbc.com",
    "www.nytimes.com",
    // Maps / open data
    "www.openstreetmap.org",
    "openstreetmap.org",
    // Archives / reading
    "www.archive.org",
    "archive.org",
    // General-purpose demo / test target
    "example.com",
    "www.example.com",
  ],

  // Hosts that are ALWAYS blocked, in every mode. This covers local names,
  // cloud metadata endpoints and anything else that must never be reachable.
  BLOCKED_HOSTS: [
    "localhost",
    "metadata.google.internal",
    "metadata",
    "instance-data",
  ],

  // Search engines offered in the UI. The key is the value stored in
  // settings; "searchUrl" is prefixed to the URL-encoded query.
  SEARCH_ENGINES: {
    duckduckgo: {
      label: "DuckDuckGo",
      searchUrl: "https://html.duckduckgo.com/html/?q=",
    },
    google: {
      label: "Google",
      searchUrl: "https://www.google.com/search?q=",
    },
    bing: {
      label: "Bing",
      searchUrl: "https://www.bing.com/search?q=",
    },
  },

  // Safety limits for the proxy fetcher.
  MAX_REDIRECTS: 5, // maximum redirects followed per request
  FETCH_TIMEOUT_MS: 15000, // abort upstream fetch after 15 s
  MAX_RESPONSE_BYTES: 10 * 1024 * 1024, // refuse upstream bodies over 10 MB

  // Rate limits (per IP, per minute).
  PROXY_RATE_LIMIT: 60, // requests to /api/proxy
  GLOBAL_RATE_LIMIT: 300, // requests to the whole site
};
