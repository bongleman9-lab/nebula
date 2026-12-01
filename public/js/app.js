// ============================================================================
// NebulaBrowse — frontend app logic
// Single-page app: Home / Browser (tabs + history) / Apps / Settings.
// All settings and recent history live in localStorage on this device only.
// No games section by design.
// ============================================================================

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Settings (persisted)
  // ---------------------------------------------------------------------------
  const SETTINGS_KEY = "nebula.settings";
  const RECENT_KEY = "nebula.recent";
  const MAX_RECENT = 8;

  const defaults = { theme: "dark", accent: "purple", engine: "duckduckgo", animations: true };
  let settings = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (saved) settings = { ...defaults, ...saved };
  } catch { /* corrupted storage — fall back to defaults */ }

  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  function applySettings() {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.accent = settings.accent;
    document.body.classList.toggle("no-anim", !settings.animations);
    const animToggle = document.getElementById("anim-toggle");
    if (animToggle) animToggle.checked = settings.animations;
    document.querySelectorAll("#theme-picker .choice").forEach((b) =>
      b.classList.toggle("selected", b.dataset.theme === settings.theme)
    );
    document.querySelectorAll("#accent-picker .choice").forEach((b) =>
      b.classList.toggle("selected", b.dataset.accent === settings.accent)
    );
    const engineSelects = [
      document.getElementById("engine-select"),
      document.getElementById("settings-engine"),
    ];
    engineSelects.forEach((s) => {
      if (s) s.value = settings.engine;
    });
  }

  // ---------------------------------------------------------------------------
  // Search engines (populated from the server so the list stays in sync)
  // ---------------------------------------------------------------------------
  const ENGINES = {
    duckduckgo: { label: "DuckDuckGo", searchUrl: "https://html.duckduckgo.com/html/?q=" },
    google: { label: "Google", searchUrl: "https://www.google.com/search?q=" },
    bing: { label: "Bing", searchUrl: "https://www.bing.com/search?q=" },
  };

  async function loadEngineList() {
    try {
      const res = await fetch("/api/config");
      const data = await res.json();
      if (data.searchEngines) {
        for (const [key, label] of Object.entries(data.searchEngines)) {
          if (ENGINES[key]) ENGINES[key].label = label;
        }
      }
    } catch { /* offline / server down — fall back to built-in list */ }
    const selects = [document.getElementById("engine-select"), document.getElementById("settings-engine")];
    selects.forEach((sel) => {
      if (!sel) return;
      sel.innerHTML = Object.entries(ENGINES)
        .map(([key, e]) => `<option value="${key}">${e.label}</option>`)
        .join("");
      sel.value = settings.engine;
    });
  }

  // Turn raw input into a destination URL: a URL/domain goes direct,
  // anything else becomes a search with the selected engine.
  function resolveInput(raw) {
    const q = (raw || "").trim();
    if (!q) return null;
    if (/^https?:\/\//i.test(q)) return q;
    // Looks like a domain (has a dot, no spaces): treat as a URL.
    if (/^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(q)) return "https://" + q;
    const engine = ENGINES[settings.engine] || ENGINES.duckduckgo;
    return engine.searchUrl + encodeURIComponent(q);
  }

  function proxyUrl(target) {
    return "/api/proxy?url=" + encodeURIComponent(target);
  }

  function hostnameOf(url) {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }

  // ---------------------------------------------------------------------------
  // Starfield background (lightweight canvas, disabled by the animations toggle)
  // ---------------------------------------------------------------------------
  function initStarfield() {
    const canvas = document.getElementById("stars");
    const ctx = canvas.getContext("2d");
    let stars = [];
    let raf = null;

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      stars = Array.from({ length: Math.min(160, Math.floor((canvas.width * canvas.height) / 12000)) }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: Math.random() * 1.4 + 0.3,
        speed: Math.random() * 0.15 + 0.03,
        twinkle: Math.random() * Math.PI * 2,
      }));
    }

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const s of stars) {
        s.y += s.speed;
        if (s.y > canvas.height) s.y = 0;
        s.twinkle += 0.02;
        const alpha = 0.35 + Math.abs(Math.sin(s.twinkle)) * 0.55;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#c4b5fd";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (settings.animations) raf = requestAnimationFrame(draw);
    }

    resize();
    window.addEventListener("resize", resize);
    draw();
    // Restart the loop if animations get re-enabled.
    document.addEventListener("nebula:animations", () => {
      if (settings.animations && !raf) draw();
      if (!settings.animations && raf) {
        cancelAnimationFrame(raf);
        raf = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // View switching
  // ---------------------------------------------------------------------------
  function showView(name) {
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
    if (name === "settings") refreshProxyStatus();
    if (name === "home") renderRecent();
    window.scrollTo({ top: 0 });
  }

  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      showView(el.dataset.nav);
    });
  });

  // ---------------------------------------------------------------------------
  // Quick links + recently visited
  // ---------------------------------------------------------------------------
  const QUICK_LINKS = [
    { name: "Wikipedia", host: "en.wikipedia.org", url: "https://en.wikipedia.org" },
    { name: "GitHub", host: "github.com", url: "https://github.com" },
    { name: "BBC News", host: "bbc.com", url: "https://www.bbc.com" },
    { name: "MDN Web Docs", host: "developer.mozilla.org", url: "https://developer.mozilla.org" },
    { name: "Stack Overflow", host: "stackoverflow.com", url: "https://stackoverflow.com" },
    { name: "OpenStreetMap", host: "openstreetmap.org", url: "https://www.openstreetmap.org" },
    { name: "Internet Archive", host: "archive.org", url: "https://archive.org" },
    { name: "DuckDuckGo", host: "duckduckgo.com", url: "https://duckduckgo.com" },
  ];

  function avatarFor(host) {
    const letter = (host || "?").replace(/^www\./, "").charAt(0).toUpperCase();
    return `<span class="avatar" aria-hidden="true">${letter}</span>`;
  }

  function renderQuickLinks() {
    document.getElementById("quick-links").innerHTML = QUICK_LINKS.map(
      (l) => `
      <button class="quick-card" data-open="${l.url}">
        ${avatarFor(l.host)}
        <span><span class="quick-name">${l.name}</span><span class="quick-host">${l.host}</span></span>
      </button>`
    ).join("");
  }

  function getRecent() {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function addRecent(url, title) {
    if (!url) return;
    const list = getRecent().filter((r) => r.url !== url);
    list.unshift({ url, title: title || hostnameOf(url), at: Date.now() });
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
    renderRecent();
  }

  function renderRecent() {
    const list = getRecent();
    const box = document.getElementById("recent-list");
    const empty = document.getElementById("recent-empty");
    empty.style.display = list.length ? "none" : "";
    box.innerHTML = list
      .map((r) => {
        const host = hostnameOf(r.url);
        const when = new Date(r.at).toLocaleString(undefined, {
          month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
        });
        return `
        <button class="quick-card" data-open="${r.url.replace(/"/g, "&quot;")}">
          ${avatarFor(host)}
          <span><span class="quick-name">${escapeHtml(r.title || host)}</span>
          <span class="quick-host">${escapeHtml(host)}</span>
          <span class="recent-time">${escapeHtml(when)}</span></span>
        </button>`;
      })
      .join("");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function clearRecent() {
    localStorage.removeItem(RECENT_KEY);
    renderRecent();
  }

  document.getElementById("clear-recent").addEventListener("click", clearRecent);
  document.getElementById("settings-clear-history").addEventListener("click", clearRecent);

  // Delegated clicks for anything that should open a site in the browser.
  document.addEventListener("click", (e) => {
    const opener = e.target.closest("[data-open]");
    if (opener) {
      e.preventDefault();
      openSite(opener.dataset.open);
    }
  });

  // ---------------------------------------------------------------------------
  // Browser — tabs, history, toolbar, iframe
  // ---------------------------------------------------------------------------
  const frame = document.getElementById("frame");
  const addressBar = document.getElementById("address-bar");
  const loadingOverlay = document.getElementById("frame-loading");
  const errorOverlay = document.getElementById("frame-error");
  const homeOverlay = document.getElementById("frame-home");
  const tabsBox = document.getElementById("tabs");

  let tabs = [];
  let activeTabId = null;
  let tabSeq = 0;

  function activeTab() {
    return tabs.find((t) => t.id === activeTabId) || null;
  }

  function createTab(url) {
    const tab = {
      id: ++tabSeq,
      title: "New Tab",
      url: null,
      history: [],
      hIndex: -1,
      navMode: "new", // "new" | "back" | "forward" | "reload"
    };
    tabs.push(tab);
    activeTabId = tab.id;
    renderTabs();
    if (url) navigate(tab, url, true);
    else showTabHome(tab);
    updateToolbar();
    return tab;
  }

  function renderTabs() {
    tabsBox.innerHTML = tabs
      .map(
        (t) => `
      <div class="tab ${t.id === activeTabId ? "active" : ""}" role="tab" data-tab="${t.id}">
        <span>${escapeHtml(t.title)}</span>
        <button class="tab-close" data-close="${t.id}" title="Close tab" aria-label="Close tab">&times;</button>
      </div>`
      )
      .join("");
  }

  tabsBox.addEventListener("click", (e) => {
    const closeBtn = e.target.closest("[data-close]");
    if (closeBtn) {
      e.stopPropagation();
      closeTab(parseInt(closeBtn.dataset.close, 10));
      return;
    }
    const tabEl = e.target.closest("[data-tab]");
    if (tabEl) switchTab(parseInt(tabEl.dataset.tab, 10));
  });

  function switchTab(id) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    activeTabId = id;
    renderTabs();
    if (tab.url) {
      hideOverlays();
      if (frame.getAttribute("src") !== proxyUrl(tab.url)) {
        frame.src = proxyUrl(tab.url);
        loadingOverlay.classList.remove("hidden");
      }
      addressBar.value = tab.url;
    } else {
      showTabHome(tab);
    }
    updateToolbar();
  }

  function closeTab(id) {
    const idx = tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const wasActive = tabs[idx].id === activeTabId;
    tabs.splice(idx, 1);
    if (tabs.length === 0) {
      createTab();
      return;
    }
    if (wasActive) {
      const next = tabs[Math.min(idx, tabs.length - 1)];
      switchTab(next.id);
    } else {
      renderTabs();
    }
  }

  function showTabHome(tab) {
    hideOverlays();
    homeOverlay.classList.remove("hidden");
    frame.removeAttribute("src");
    addressBar.value = "";
    tab.title = "New Tab";
    renderTabs();
    updateToolbar();
  }

  function hideOverlays() {
    loadingOverlay.classList.add("hidden");
    errorOverlay.classList.add("hidden");
    homeOverlay.classList.add("hidden");
  }

  function navigate(tab, url, push) {
    tab.navMode = push ? "new" : "reload";
    tab.url = url;
    tab.title = hostnameOf(url);
    addressBar.value = url;
    hideOverlays();
    loadingOverlay.classList.remove("hidden");
    frame.src = proxyUrl(url);
    renderTabs();
    updateToolbar();
  }

  // Open a site in the browser view (creates a tab if none exists, reuses the
  // active "New Tab" if it is empty, otherwise opens a fresh tab).
  function openSite(url) {
    showView("browser");
    let tab = activeTab();
    if (!tab || (tab.url && tab.url !== url)) {
      tab = createTab();
    }
    navigate(tab, url, true);
  }

  function updateToolbar() {
    const tab = activeTab();
    document.getElementById("btn-back").disabled = !tab || tab.hIndex <= 0;
    document.getElementById("btn-forward").disabled = !tab || tab.hIndex >= tab.history.length - 1;
    document.getElementById("btn-reload").disabled = !tab || !tab.url;
  }

  // Iframe load: hide the spinner, sync the address bar with where the frame
  // actually is (same-origin, so this is readable), push history for new
  // navigations, and surface proxy error pages nicely.
  frame.addEventListener("load", () => {
    const tab = activeTab();
    if (!tab) return;
    loadingOverlay.classList.add("hidden");
    if (!tab.url) return; // still on the new-tab page

    let currentUrl = tab.url;
    let pageTitle = null;
    try {
      const loc = frame.contentWindow.location.href;
      const m = loc.match(/[?&]url=([^&]+)/);
      if (m) currentUrl = decodeURIComponent(m[1]);
      pageTitle = frame.contentDocument ? frame.contentDocument.title : null;
    } catch {
      /* cross-origin edge case — keep the tab's own URL */
    }

    // The proxy returns a titled error page for iframe requests.
    if (pageTitle === "NebulaBrowse — Error") {
      let msg = "The site could not be loaded.";
      try {
        const el = frame.contentDocument.getElementById("proxy-error-message");
        if (el && el.textContent) msg = el.textContent;
      } catch { /* ignore */ }
      document.getElementById("frame-error-msg").textContent = msg;
      errorOverlay.classList.remove("hidden");
      return;
    }

    tab.url = currentUrl;
    if (pageTitle && pageTitle !== "NebulaBrowse — Error") {
      tab.title = pageTitle.length > 32 ? pageTitle.slice(0, 32) + "…" : pageTitle;
    } else {
      tab.title = hostnameOf(currentUrl);
    }
    addressBar.value = currentUrl;

    if (tab.navMode === "new") {
      // Drop any "forward" history, then push.
      tab.history = tab.history.slice(0, tab.hIndex + 1);
      if (tab.history[tab.hIndex] !== currentUrl) {
        tab.history.push(currentUrl);
        tab.hIndex = tab.history.length - 1;
      }
      addRecent(currentUrl, tab.title);
    }
    tab.navMode = null;
    renderTabs();
    updateToolbar();
  });

  // Toolbar actions.
  document.getElementById("btn-back").addEventListener("click", () => {
    const tab = activeTab();
    if (!tab || tab.hIndex <= 0) return;
    tab.hIndex -= 1;
    tab.navMode = "back";
    tab.url = tab.history[tab.hIndex];
    addressBar.value = tab.url;
    hideOverlays();
    loadingOverlay.classList.remove("hidden");
    frame.src = proxyUrl(tab.url);
    updateToolbar();
  });

  document.getElementById("btn-forward").addEventListener("click", () => {
    const tab = activeTab();
    if (!tab || tab.hIndex >= tab.history.length - 1) return;
    tab.hIndex += 1;
    tab.navMode = "forward";
    tab.url = tab.history[tab.hIndex];
    addressBar.value = tab.url;
    hideOverlays();
    loadingOverlay.classList.remove("hidden");
    frame.src = proxyUrl(tab.url);
    updateToolbar();
  });

  document.getElementById("btn-reload").addEventListener("click", () => {
    const tab = activeTab();
    if (!tab || !tab.url) return;
    tab.navMode = "reload";
    hideOverlays();
    loadingOverlay.classList.remove("hidden");
    try {
      frame.contentWindow.location.reload();
    } catch {
      frame.src = proxyUrl(tab.url);
    }
  });

  document.getElementById("btn-home").addEventListener("click", () => {
    const tab = activeTab();
    if (tab) showTabHome(tab);
  });

  document.getElementById("new-tab").addEventListener("click", () => createTab());

  document.getElementById("frame-error-home").addEventListener("click", () => {
    const tab = activeTab();
    if (tab) showTabHome(tab);
  });

  function goFromAddressBar() {
    const url = resolveInput(addressBar.value);
    if (!url) return;
    const tab = activeTab() || createTab();
    navigate(tab, url, true);
  }

  document.getElementById("btn-go").addEventListener("click", goFromAddressBar);
  addressBar.addEventListener("keydown", (e) => {
    if (e.key === "Enter") goFromAddressBar();
  });

  // Homepage search.
  document.getElementById("search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = resolveInput(document.getElementById("search-input").value);
    if (url) openSite(url);
  });

  // New-tab search.
  document.getElementById("newtab-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = resolveInput(document.getElementById("newtab-input").value);
    const tab = activeTab();
    if (url && tab) navigate(tab, url, true);
  });

  // ---------------------------------------------------------------------------
  // Apps & tools modal
  // ---------------------------------------------------------------------------
  const modal = document.getElementById("modal");
  const modalTitle = document.getElementById("modal-title");
  const modalBody = document.getElementById("modal-body");

  function openTool(name) {
    const titles = {
      calculator: "Calculator",
      notes: "Notes",
      pomodoro: "Pomodoro Timer",
      converter: "Unit Converter",
    };
    modalTitle.textContent = titles[name] || "Tool";
    modalBody.innerHTML = "";
    const render = {
      calculator: window.NebulaTools.renderCalculator,
      notes: window.NebulaTools.renderNotes,
      pomodoro: window.NebulaTools.renderPomodoro,
      converter: window.NebulaTools.renderConverter,
    }[name];
    if (render) render(modalBody);
    modal.classList.remove("hidden");
  }

  function closeModal() {
    modal.classList.add("hidden");
    modalBody.innerHTML = "";
    if (window.NebulaTools.stopPomodoro) window.NebulaTools.stopPomodoro();
  }

  document.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => openTool(btn.dataset.tool));
  });
  document.getElementById("modal-close").addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) closeModal();
  });

  // ---------------------------------------------------------------------------
  // Settings wiring
  // ---------------------------------------------------------------------------
  document.querySelectorAll("#theme-picker .choice").forEach((btn) => {
    btn.addEventListener("click", () => {
      settings.theme = btn.dataset.theme;
      saveSettings();
      applySettings();
    });
  });

  document.querySelectorAll("#accent-picker .choice").forEach((btn) => {
    btn.addEventListener("click", () => {
      settings.accent = btn.dataset.accent;
      saveSettings();
      applySettings();
    });
  });

  document.getElementById("anim-toggle").addEventListener("change", (e) => {
    settings.animations = e.target.checked;
    saveSettings();
    applySettings();
    document.dispatchEvent(new Event("nebula:animations"));
  });

  function onEngineChange(value) {
    if (!ENGINES[value]) return;
    settings.engine = value;
    saveSettings();
    applySettings();
  }
  document.getElementById("engine-select").addEventListener("change", (e) => onEngineChange(e.target.value));
  document.getElementById("settings-engine").addEventListener("change", (e) => onEngineChange(e.target.value));

  async function refreshProxyStatus() {
    const box = document.getElementById("proxy-status");
    try {
      const [health, cfg] = await Promise.all([
        fetch("/api/health").then((r) => r.json()),
        fetch("/api/config").then((r) => r.json()),
      ]);
      const mins = Math.floor((health.uptime || 0) / 60);
      box.innerHTML =
        `<span class="status-dot"></span> Proxy online — ${escapeHtml(cfg.mode)} mode, ` +
        `${cfg.allowlistCount} allowed hosts, uptime ${mins} min`;
    } catch {
      box.innerHTML = `<span class="status-dot bad"></span> Proxy unreachable — is the server running?`;
    }
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  applySettings();
  loadEngineList();
  renderQuickLinks();
  renderRecent();
  initStarfield();
  createTab(); // start with one empty tab
})();
