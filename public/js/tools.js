// ============================================================================
// NebulaBrowse — built-in tools (no games)
// Calculator, Notes (localStorage), Pomodoro timer, Unit converter.
// Each render function mounts its tool into a container element.
// ============================================================================

(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // ---------------------------------------------------------------------------
  // Calculator — buttons + keyboard, evaluated through a sanitized expression
  // ---------------------------------------------------------------------------
  function renderCalculator(root) {
    root.innerHTML = `
      <div class="calc-display" id="calc-display" aria-live="polite">0</div>
      <div class="calc-grid">
        <button data-k="C">C</button><button data-k="(">(</button><button data-k=")">)</button><button data-k="/" class="op">&divide;</button>
        <button data-k="7">7</button><button data-k="8">8</button><button data-k="9">9</button><button data-k="*" class="op">&times;</button>
        <button data-k="4">4</button><button data-k="5">5</button><button data-k="6">6</button><button data-k="-" class="op">&minus;</button>
        <button data-k="1">1</button><button data-k="2">2</button><button data-k="3">3</button><button data-k="+" class="op">+</button>
        <button data-k="0">0</button><button data-k=".">.</button><button data-k="DEL">&#9003;</button><button data-k="=" class="eq">=</button>
      </div>
      <p class="muted small" style="margin-top:12px">Tip: you can also type on your keyboard while this is open.</p>`;

    const display = $("#calc-display", root);
    let expr = "";
    let justEvaluated = false;

    function show(value) {
      display.textContent = value;
    }
    function evaluate() {
      // Only digits, operators, parens, dots and % may reach the evaluator.
      if (!/^[0-9+\-*/().\s%]+$/.test(expr) || !expr) return;
      try {
        const value = Function('"use strict"; return (' + expr.replace(/%/g, "/100") + ")")();
        if (typeof value !== "number" || !isFinite(value)) throw new Error("bad result");
        expr = String(Math.round(value * 1e10) / 1e10);
        justEvaluated = true;
        show(expr);
      } catch {
        show("Error");
        expr = "";
      }
    }
    function press(key) {
      if (key === "C") { expr = ""; show("0"); return; }
      if (key === "DEL") { expr = expr.slice(0, -1); show(expr || "0"); return; }
      if (key === "=") { evaluate(); return; }
      if (justEvaluated && /[0-9.]/.test(key)) { expr = ""; justEvaluated = false; }
      if (justEvaluated && /[+\-*/]/.test(key)) justEvaluated = false;
      expr += key;
      show(expr);
    }

    $$("button[data-k]", root).forEach((b) =>
      b.addEventListener("click", () => press(b.dataset.k))
    );

    function onKey(e) {
      if (/^[0-9+\-*/().%]$/.test(e.key)) { press(e.key === "*" ? "*" : e.key); e.preventDefault(); }
      else if (e.key === "Enter" || e.key === "=") { press("="); e.preventDefault(); }
      else if (e.key === "Backspace") { press("DEL"); e.preventDefault(); }
      else if (e.key.toLowerCase() === "c" && !e.metaKey && !e.ctrlKey) { press("C"); }
    }
    document.addEventListener("keydown", onKey);
    // Remove the listener when the modal closes (the modal body is emptied).
    const observer = new MutationObserver(() => {
      if (!root.isConnected) {
        document.removeEventListener("keydown", onKey);
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // ---------------------------------------------------------------------------
  // Notes — localStorage CRUD
  // ---------------------------------------------------------------------------
  const NOTES_KEY = "nebula.notes";
  function loadNotes() {
    try {
      return JSON.parse(localStorage.getItem(NOTES_KEY) || "[]");
    } catch {
      return [];
    }
  }
  function saveNotes(notes) {
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
  }

  function renderNotes(root) {
    root.innerHTML = `
      <div class="notes-layout">
        <div>
          <div class="notes-actions" style="margin-bottom:8px">
            <button class="btn primary small" id="note-new" style="width:100%">+ New note</button>
          </div>
          <div class="notes-list" id="note-list"></div>
        </div>
        <div class="notes-editor">
          <input id="note-title" type="text" placeholder="Title" aria-label="Note title">
          <textarea id="note-body" placeholder="Write your note here..." aria-label="Note body"></textarea>
          <div class="notes-actions">
            <button class="btn primary small" id="note-save">Save</button>
            <button class="btn ghost small" id="note-delete">Delete</button>
          </div>
        </div>
      </div>`;

    let notes = loadNotes();
    let selectedId = notes.length ? notes[0].id : null;

    const listEl = $("#note-list", root);
    const titleEl = $("#note-title", root);
    const bodyEl = $("#note-body", root);

    function renderList() {
      if (!notes.length) {
        listEl.innerHTML = `<p class="muted small">No notes yet.</p>`;
        return;
      }
      listEl.innerHTML = notes
        .map(
          (n) => `
        <button class="note-item ${n.id === selectedId ? "selected" : ""}" data-id="${n.id}">
          ${escapeHtml(n.title || "Untitled")}
          <span class="note-date">${new Date(n.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
        </button>`
        )
        .join("");
      $$(".note-item", listEl).forEach((b) =>
        b.addEventListener("click", () => {
          selectedId = parseInt(b.dataset.id, 10);
          loadSelected();
        })
      );
    }

    function loadSelected() {
      const note = notes.find((n) => n.id === selectedId);
      titleEl.value = note ? note.title : "";
      bodyEl.value = note ? note.body : "";
      renderList();
    }

    function saveCurrent() {
      const title = titleEl.value.trim();
      const body = bodyEl.value;
      if (!title && !body.trim()) return;
      const now = Date.now();
      if (selectedId == null) {
        selectedId = now;
        notes.unshift({ id: selectedId, title, body, updated: now });
      } else {
        const note = notes.find((n) => n.id === selectedId);
        if (note) {
          note.title = title;
          note.body = body;
          note.updated = now;
        }
      }
      saveNotes(notes);
      renderList();
    }

    $("#note-new", root).addEventListener("click", () => {
      selectedId = null;
      titleEl.value = "";
      bodyEl.value = "";
      titleEl.focus();
      renderList();
    });
    $("#note-save", root).addEventListener("click", saveCurrent);
    $("#note-delete", root).addEventListener("click", () => {
      if (selectedId == null) return;
      notes = notes.filter((n) => n.id !== selectedId);
      saveNotes(notes);
      selectedId = notes.length ? notes[0].id : null;
      loadSelected();
    });

    loadSelected();
  }

  // ---------------------------------------------------------------------------
  // Pomodoro — 25 min focus / 5 min break, start / pause / reset
  // ---------------------------------------------------------------------------
  let pomoTimer = null;

  function renderPomodoro(root) {
    root.innerHTML = `
      <p class="pomo-mode" id="pomo-mode">Focus time — work for 25 minutes</p>
      <div class="pomo-display" id="pomo-display">25:00</div>
      <div class="pomo-bar"><div id="pomo-fill" style="width:0%"></div></div>
      <div class="pomo-actions">
        <button class="btn primary" id="pomo-toggle">Start</button>
        <button class="btn" id="pomo-reset">Reset</button>
        <button class="btn ghost" id="pomo-switch">Switch to break</button>
      </div>
      <p class="muted small" style="text-align:center;margin-top:14px">Completed sessions: <span id="pomo-count">0</span></p>`;

    const FOCUS = 25 * 60;
    const BREAK = 5 * 60;
    let mode = "focus";
    let total = FOCUS;
    let remaining = FOCUS;
    let running = false;
    let sessions = 0;

    const display = $("#pomo-display", root);
    const fill = $("#pomo-fill", root);
    const modeEl = $("#pomo-mode", root);
    const toggleBtn = $("#pomo-toggle", root);
    const countEl = $("#pomo-count", root);

    function fmt(s) {
      const m = Math.floor(s / 60);
      const sec = s % 60;
      return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
    }
    function paint() {
      display.textContent = fmt(remaining);
      fill.style.width = `${((total - remaining) / total) * 100}%`;
      modeEl.textContent =
        mode === "focus" ? "Focus time — work for 25 minutes" : "Break time — rest for 5 minutes";
      toggleBtn.textContent = running ? "Pause" : "Start";
      $("#pomo-switch", root).textContent = mode === "focus" ? "Switch to break" : "Switch to focus";
      countEl.textContent = String(sessions);
    }
    function tick() {
      remaining -= 1;
      if (remaining <= 0) {
        stop();
        if (mode === "focus") sessions += 1;
        mode = mode === "focus" ? "break" : "focus";
        total = mode === "focus" ? FOCUS : BREAK;
        remaining = total;
        paint();
        return;
      }
      paint();
    }
    function start() {
      if (running) return;
      running = true;
      pomoTimer = setInterval(tick, 1000);
      paint();
    }
    function stop() {
      running = false;
      if (pomoTimer) clearInterval(pomoTimer);
      pomoTimer = null;
      paint();
    }

    toggleBtn.addEventListener("click", () => (running ? stop() : start()));
    $("#pomo-reset", root).addEventListener("click", () => {
      stop();
      total = mode === "focus" ? FOCUS : BREAK;
      remaining = total;
      paint();
    });
    $("#pomo-switch", root).addEventListener("click", () => {
      stop();
      mode = mode === "focus" ? "break" : "focus";
      total = mode === "focus" ? FOCUS : BREAK;
      remaining = total;
      paint();
    });

    paint();
  }

  function stopPomodoro() {
    if (pomoTimer) {
      clearInterval(pomoTimer);
      pomoTimer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Unit converter — length, temperature, weight
  // ---------------------------------------------------------------------------
  const UNITS = {
    length: {
      label: "Length",
      base: "m",
      units: { m: ["Metres", 1], km: ["Kilometres", 1000], mi: ["Miles", 1609.344], ft: ["Feet", 0.3048], cm: ["Centimetres", 0.01] },
    },
    temperature: {
      label: "Temperature",
      base: "C",
      units: { C: ["Celsius", null], F: ["Fahrenheit", null], K: ["Kelvin", null] },
    },
    weight: {
      label: "Weight",
      base: "kg",
      units: { kg: ["Kilograms", 1], g: ["Grams", 0.001], lb: ["Pounds", 0.45359237], oz: ["Ounces", 0.0283495231] },
    },
  };

  function convert(category, value, from, to) {
    if (category === "temperature") {
      let c;
      if (from === "C") c = value;
      else if (from === "F") c = ((value - 32) * 5) / 9;
      else c = value - 273.15;
      if (to === "C") return c;
      if (to === "F") return c * (9 / 5) + 32;
      return c + 273.15;
    }
    const def = UNITS[category].units;
    const inBase = value * def[from][1];
    return inBase / def[to][1];
  }

  function renderConverter(root) {
    root.innerHTML = `
      <div class="choice-row" id="conv-cats" style="margin-bottom:16px" role="group" aria-label="Category">
        ${Object.entries(UNITS).map(([key, u]) => `<button class="choice" data-cat="${key}">${u.label}</button>`).join("")}
      </div>
      <div class="conv-row">
        <input id="conv-value" type="number" value="1" step="any" aria-label="Value to convert">
        <select id="conv-from" class="select" aria-label="From unit"></select>
        <span aria-hidden="true">&rarr;</span>
        <select id="conv-to" class="select" aria-label="To unit"></select>
      </div>
      <div class="conv-result" id="conv-result" aria-live="polite"></div>`;

    let category = "length";
    const valueEl = $("#conv-value", root);
    const fromEl = $("#conv-from", root);
    const toEl = $("#conv-to", root);
    const resultEl = $("#conv-result", root);

    function fillUnits() {
      const def = UNITS[category].units;
      const options = Object.entries(def)
        .map(([key, [label]]) => `<option value="${key}">${label} (${key})</option>`)
        .join("");
      fromEl.innerHTML = options;
      toEl.innerHTML = options;
      fromEl.value = UNITS[category].base;
      toEl.value = Object.keys(def).find((k) => k !== UNITS[category].base) || UNITS[category].base;
    }
    function compute() {
      const v = parseFloat(valueEl.value);
      if (Number.isNaN(v)) {
        resultEl.textContent = "Enter a number to convert.";
        return;
      }
      const out = convert(category, v, fromEl.value, toEl.value);
      const rounded = Math.round(out * 10000) / 10000;
      const fromLabel = UNITS[category].units[fromEl.value][0];
      const toLabel = UNITS[category].units[toEl.value][0];
      resultEl.textContent = `${v} ${fromLabel} = ${rounded} ${toLabel}`;
    }
    function selectCategory(cat) {
      category = cat;
      $$("#conv-cats .choice", root).forEach((b) =>
        b.classList.toggle("selected", b.dataset.cat === cat)
      );
      fillUnits();
      compute();
    }

    $$("#conv-cats .choice", root).forEach((b) =>
      b.addEventListener("click", () => selectCategory(b.dataset.cat))
    );
    [valueEl, fromEl, toEl].forEach((el) => el.addEventListener("input", compute));

    selectCategory("length");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  window.NebulaTools = {
    renderCalculator,
    renderNotes,
    renderPomodoro,
    renderConverter,
    stopPomodoro,
  };
})();
