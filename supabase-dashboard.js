// === STATE ===
const storageKey = "geniusgrid-dashboard";
const pollMs = 3000;
const recsPollMs = 10000;
const chartRefreshMs = 15000;

const state = {
  config: loadConfig(),
  circuits: [],
  readings: [],
  occupancy: [],
  schedules: [],
  recommendations: [],
  historyReadings: [],
  monthReadings: [],
  todayReadings: [],
  tempReadings: [],
  monthBillingReadings: [],
  pendingRelays: new Set(),
  allRelayPending: false,
  pollTimer: null,
  recsTimer: null,
  chartTimer: null,
  livenessTimer: null,
  range: loadRange(),
  lastMeasuredAt: null,
  powerChart: null,
  energyChart: null,
  tempChart: null,
  demo: false,
};
const autoRelayInFlight = new Set();

const elements = {
  statusDot: q("#statusDot"),
  statusText: q("#statusText"),
  refreshButton: q("#refreshButton"),
  allRelayToggle: q("#allRelayToggle"),
  circuitGrid: q("#circuitGrid"),
  template: q("#circuitCardTemplate"),
  totalPower: q("#totalPower"),
  totalCost: q("#totalCost"),
  totalDaily: q("#totalDaily"),
  totalMonthly: q("#totalMonthly"),
  occupancyState: q("#occupancyState"),
  occupancyFoot: q("#occupancyFoot"),
  heroOccupancy: q("#heroOccupancy"),
  livenessDot: q("#livenessDot"),
  livenessLabel: q("#livenessLabel"),
  livenessAgo: q("#livenessAgo"),
  rangeButtons: document.querySelectorAll(".range-btn"),
  powerCanvas: q("#powerChart"),
  energyCanvas: q("#energyChart"),
  tempCanvas: q("#tempChart"),
  recList: q("#recList"),
};

const idrFormatter = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const numberFormatter = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const intFormatter = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const seriesColors = ["#00d45e", "#50aad0", "#e0c040", "#e04040", "#a080f0", "#00c4a0", "#f08040", "#60b0e0"];

function q(sel) { return document.querySelector(sel); }

function loadConfig() { try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; } }
function saveConfig(cfg) { state.config = { ...state.config, ...cfg }; localStorage.setItem(storageKey, JSON.stringify(state.config)); }
function loadRange() { try { const c = JSON.parse(localStorage.getItem(storageKey)) || {}; return ["1h","24h","7d","30d"].includes(c.range) ? c.range : "1h"; } catch { return "1h"; } }
function normalizeUrl(u) { return u.trim().replace(/\/+$/, ""); }
function hasConfig() { return state.demo || Boolean(state.config.supabaseUrl && state.config.anonKey); }

// === DEMO MODE ===
const DEMO_POWER = { 1: 84.7, 2: 96.2, 3: 73.5, 4: 110.4 };

function _demoTs(msAgo) { return new Date(Date.now() - msAgo).toISOString(); }

function _demoBuildReadings() {
  return [1, 2, 3, 4].map((idx) => {
    const cfg = {
      1: { irms: 0.387, va: 85.1, pf: 0.997, energy: 1247.3, temp: 29.4 },
      2: { irms: 0.439, va: 96.7, pf: 0.995, energy: 983.6,  temp: 30.1 },
      3: { irms: 0.336, va: 73.8, pf: 0.996, energy: 752.8,  temp: 28.7 },
      4: { irms: 0.504, va: 111.0, pf: 0.995, energy: 1531.2, temp: 31.2 },
    }[idx];
    const c = state.circuits.find((c) => c.relay_index === idx);
    const on = c ? c.relay_on : true;
    return {
      relay_index: idx,
      voltage_rms: 219.4,
      current_rms: on ? cfg.irms : 0,
      power_watts: on ? DEMO_POWER[idx] : 0,
      apparent_va: on ? cfg.va : 0,
      power_factor: on ? cfg.pf : 0,
      energy_wh: cfg.energy,
      temperature_c: cfg.temp,
      estimated_cost_idr_per_hour: on ? (DEMO_POWER[idx] / 1000) * 1444.70 : 0,
      measured_at: _demoTs(idx * 3100),
    };
  });
}

function _demoBuildHistory() {
  const out = [];
  const interval = 12000;
  const count = 300;
  const now = Date.now();
  for (let i = count - 1; i >= 0; i--) {
    const t = new Date(now - i * interval).toISOString();
    out.push({ relay_index: 1, power_watts: 83 + Math.sin(i * 0.3) * 2,  energy_wh: 1200 + (count - i) * 0.00028 * interval / 1000, temperature_c: 29 + Math.sin(i * 0.08) * 1.2, measured_at: t });
    out.push({ relay_index: 2, power_watts: 95 + Math.sin(i * 0.4) * 2,  energy_wh:  940 + (count - i) * 0.00032 * interval / 1000, temperature_c: 30 + Math.sin(i * 0.07) * 1.0, measured_at: t });
    out.push({ relay_index: 3, power_watts: 72 + Math.sin(i * 0.2) * 2,  energy_wh:  710 + (count - i) * 0.00024 * interval / 1000, temperature_c: 28 + Math.sin(i * 0.09) * 1.5, measured_at: t });
    out.push({ relay_index: 4, power_watts: 109 + Math.sin(i * 0.5) * 2, energy_wh: 1490 + (count - i) * 0.00037 * interval / 1000, temperature_c: 31 + Math.sin(i * 0.06) * 1.3, measured_at: t });
  }
  return out;
}

function _demoBuildMonthReadings() {
  const out = [];
  const now = Date.now();
  for (let day = 29; day >= 0; day--) {
    for (const hour of [0, 6, 12, 18, 23]) {
      const t = new Date(now - day * 86400000 + hour * 3600000).toISOString();
      const h = (29 - day) * 24 + hour;
      out.push({ relay_index: 1, energy_wh: 800  + h * 0.29, measured_at: t });
      out.push({ relay_index: 2, energy_wh: 600  + h * 0.32, measured_at: t });
      out.push({ relay_index: 3, energy_wh: 450  + h * 0.24, measured_at: t });
      out.push({ relay_index: 4, energy_wh: 1100 + h * 0.37, measured_at: t });
    }
  }
  return out;
}

function enterDemoMode() {
  state.demo = true;
  state.circuits = [
    { relay_index: 1, name: "Kipas Kamar 1", relay_on: true,  tariff_idr_per_kwh: 1444.70, circuit_type: "kipas", mode: "manual",   temp_threshold_c: 33, command_nonce: 0 },
    { relay_index: 2, name: "Kipas Kamar 2", relay_on: true,  tariff_idr_per_kwh: 1444.70, circuit_type: "kipas", mode: "schedule", temp_threshold_c: 33, command_nonce: 0 },
    { relay_index: 3, name: "Kipas Ruang Tamu", relay_on: true,  tariff_idr_per_kwh: 1444.70, circuit_type: "kipas", mode: "manual",   temp_threshold_c: 33, command_nonce: 0 },
    { relay_index: 4, name: "Kipas Dapur",   relay_on: false, tariff_idr_per_kwh: 1444.70, circuit_type: "kipas", mode: "manual",   temp_threshold_c: 33, command_nonce: 0 },
  ];
  state.schedules = [
    { id: 1, relay_index: 2, enabled: true, on_time: "09:00:00", off_time: "22:00:00", days_mask: 127 },
  ];
  state.occupancy = [
    { id: 1, occupant_count: 2, event_type: "enter", measured_at: _demoTs(18 * 60 * 1000) },
    { id: 2, occupant_count: 1, event_type: "enter", measured_at: _demoTs(47 * 60 * 1000) },
    { id: 3, occupant_count: 0, event_type: "exit",  measured_at: _demoTs(3 * 3600 * 1000) },
  ];
  const monthData = _demoBuildMonthReadings();
  state.readings            = _demoBuildReadings();
  state.historyReadings     = _demoBuildHistory();
  state.monthReadings       = monthData;
  state.monthBillingReadings = monthData;
  state.todayReadings       = monthData.filter((r) => new Date(r.measured_at) >= new Date(new Date().setHours(0,0,0,0)));
  state.tempReadings        = state.historyReadings.filter((r) => r.temperature_c != null);

  setStatus("ok", "Mode demo aktif");
  renderCircuits();
  renderRecommendations();
  renderAllRelayToggle();
  ensureCharts();
  if (state.powerChart)  { const { labels, datasets } = buildPowerSeries();  state.powerChart.data.labels  = labels; state.powerChart.data.datasets  = datasets; state.powerChart.update("none"); }
  if (state.energyChart) { const { labels, datasets } = buildEnergySeries(); state.energyChart.data.labels = labels; state.energyChart.data.datasets = datasets; state.energyChart.update("none"); }
  if (state.tempChart)   { const { labels, datasets } = buildTempSeries();   state.tempChart.data.labels   = labels; state.tempChart.data.datasets   = datasets; state.tempChart.update("none"); }
}

function setStatus(kind, text) {
  if (!elements.statusDot || !elements.statusText) return;
  elements.statusDot.classList.toggle("ok", kind === "ok");
  elements.statusDot.classList.toggle("syncing", kind === "syncing");
  elements.statusDot.classList.toggle("error", kind === "error");
  elements.statusText.textContent = text;
}

function headers(extra = {}) {
  return {
    apikey: state.config.anonKey,
    Authorization: `Bearer ${state.config.anonKey}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

// === FETCH ===
async function supabaseFetch(path, options = {}) {
  if (!hasConfig()) throw new Error("Supabase belum dikonfigurasi.");
  const res = await fetch(`${state.config.supabaseUrl}${path}`, { ...options, headers: headers(options.headers) });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || `Request gagal: ${res.status}`);
  }
  if (res.status === 204) return null;
  const t = await res.text();
  return t ? JSON.parse(t) : null;
}

// === FORMAT HELPERS ===
function formatWatts(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1000) return `${numberFormatter.format(n / 1000)} kW`;
  return `${numberFormatter.format(n)} W`;
}
function formatWh(v) {
  const wh = Number(v) || 0;
  if (Math.abs(wh) >= 1000) return `${numberFormatter.format(wh / 1000)} kWh`;
  return `${numberFormatter.format(wh)} Wh`;
}
function formatRelative(iso) {
  if (!iso) return "Belum ada data";
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 0) return "baru saja";
  const s = Math.floor(diff / 1000);
  if (s < 5) return "baru saja";
  if (s < 60) return `${s} detik lalu`;
  const m = Math.floor(s / 60); if (m < 60) return `${m} menit lalu`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} jam lalu`;
  return `${Math.floor(h / 24)} hari lalu`;
}
function hourlyCost(p, t) { return ((Number(p) || 0) / 1000) * (Number(t) || 0); }

function latestReadingsByRelay() {
  const map = new Map();
  state.readings.forEach((r) => { if (!map.has(r.relay_index)) map.set(r.relay_index, r); });
  return map;
}

function scheduleByRelay(idx) { return state.schedules.find((s) => s.relay_index === idx) || null; }
function latestHouseTemp() {
  for (const r of state.readings) {
    const t = Number(r?.temperature_c);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

// === RENDER: HERO + LIVENESS ===
function updateHero(latestMap) {
  let totalPower = 0, totalHourly = 0, projectedMonthly = 0, lastTs = null;
  state.circuits.forEach((c) => {
    const r = latestMap.get(c.relay_index);
    totalPower += Number(r?.power_watts) || 0;
    const h = hourlyCost(r?.power_watts, c.tariff_idr_per_kwh);
    totalHourly += h;
    projectedMonthly += h * 24 * 30;
    if (r?.measured_at && (!lastTs || r.measured_at > lastTs)) lastTs = r.measured_at;
  });
  elements.totalPower.textContent = formatWatts(totalPower);
  // Running bill this month (actual from accumulated Wh deltas).
  let runningBill = 0;
  state.circuits.forEach((c) => {
    const monthList = state.monthBillingReadings
      .filter((r) => r.relay_index === c.relay_index)
      .sort((a, b) => new Date(a.measured_at) - new Date(b.measured_at));
    if (monthList.length < 2) return;
    const deltaWh = (Number(monthList[monthList.length - 1].energy_wh) || 0) - (Number(monthList[0].energy_wh) || 0);
    if (deltaWh > 0) runningBill += (deltaWh / 1000) * (Number(c.tariff_idr_per_kwh) || 0);
  });
  elements.totalCost.textContent = `Estimasi ${idrFormatter.format(totalHourly)} / jam`;
  elements.totalMonthly.textContent = idrFormatter.format(runningBill);
  elements.totalDaily.textContent = `Proyeksi akhir bulan: ${idrFormatter.format(projectedMonthly)}`;

  state.lastMeasuredAt = lastTs;
  updateLiveness();

  // occupancy hero
  const latest = state.occupancy[0];
  if (!latest) {
    elements.occupancyState.textContent = "—";
    elements.occupancyFoot.textContent = "Belum ada data sensor";
    elements.heroOccupancy.dataset.empty = "true";
  } else {
    const count = Number(latest.occupant_count) || 0;
    if (count > 0) {
      elements.occupancyState.textContent = "Berisi";
      elements.occupancyFoot.textContent = `${count} orang · ${formatRelative(latest.measured_at)}`;
      elements.heroOccupancy.dataset.empty = "false";
    } else {
      elements.occupancyState.textContent = "Kosong";
      const lastExit = state.occupancy.find((o) => o.event_type === "exit");
      elements.occupancyFoot.textContent = lastExit
        ? `Terakhir keluar ${formatRelative(lastExit.measured_at)}`
        : `Diperbarui ${formatRelative(latest.measured_at)}`;
      elements.heroOccupancy.dataset.empty = "true";
    }
  }
}

function updateLiveness() {
  const ts = state.lastMeasuredAt;
  if (!ts) {
    elements.livenessDot.dataset.state = "offline";
    elements.livenessLabel.textContent = "Offline";
    elements.livenessAgo.textContent = "Belum ada data";
    return;
  }
  const diffSec = (Date.now() - new Date(ts).getTime()) / 1000;
  let label, kind;
  if (diffSec <= 30) { label = "Live"; kind = "live"; }
  else if (diffSec <= 120) { label = "Stale"; kind = "stale"; }
  else { label = "Offline"; kind = "offline"; }
  elements.livenessDot.dataset.state = kind;
  elements.livenessLabel.textContent = label;
  elements.livenessAgo.textContent = formatRelative(ts);
}

function renderRecommendations() {
  const list = elements.recList;
  list.innerHTML = "";
  const templates = [
    {
      id: "fan_morning",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 9h18"/><path d="M8 13h3M8 17h8"/></svg>',
      title: "Kipas Auto Pagi",
      body: "Nyalakan kipas otomatis jam 09:00 sampai 12:00 saat suhu mulai naik.",
    },
    {
      id: "fan_night",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 1 0 20 14.5z"/></svg>',
      title: "Mode Malam",
      body: "Nyalakan kipas jam 20:00 sampai 23:30, lalu mati otomatis.",
    },
    {
      id: "fan_daylong",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
      title: "Mode Siang",
      body: "Jadwalkan kipas aktif jam 10:00 sampai 16:00 setiap hari.",
    },
  ];
  templates.forEach((t) => {
    const item = document.createElement("div");
    item.className = "rec-item";
    item.innerHTML = `
      <div class="rec-icon" aria-hidden="true">${t.icon}</div>
      <div class="rec-body">
        <strong>${t.title}</strong>
        <p>${t.body}</p>
      </div>
      <div class="rec-actions"></div>`;
    const actions = item.querySelector(".rec-actions");
    const apply = document.createElement("button");
    apply.className = "btn btn-primary";
    apply.type = "button";
    apply.textContent = "Terapkan";
    apply.addEventListener("click", () => applyTemplateRecommendation(t.id));
    actions.appendChild(apply);
    list.appendChild(item);
  });
}

// === RENDER: CIRCUIT CARDS ===
const cardRegistry = new Map();

function buildCard(circuit) {
  const card = elements.template.content.firstElementChild.cloneNode(true);
  const toggle = card.querySelector('[data-field="toggle"]');
  toggle.addEventListener("click", () => {
    const entry = cardRegistry.get(circuit.relay_index);
    if (!entry) return;
    if (entry.mode !== "manual") return;
    setRelay(circuit.relay_index, !entry.relayOn);
  });

  const nameEl = card.querySelector('[data-field="name"]');
  nameEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); nameEl.blur(); }
    if (e.key === "Escape") { e.preventDefault(); nameEl.textContent = circuit.name; nameEl.blur(); }
  });
  nameEl.addEventListener("blur", () => {
    const v = nameEl.textContent.trim();
    if (v && v !== (cardRegistry.get(circuit.relay_index)?.name || circuit.name)) {
      updateName(circuit.relay_index, v);
    } else if (!v) {
      nameEl.textContent = cardRegistry.get(circuit.relay_index)?.name || circuit.name;
    }
  });

  card.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => updateMode(circuit.relay_index, btn.dataset.mode));
  });

  const typeSelect = card.querySelector('[data-field="circuitType"]');
  typeSelect.addEventListener("change", () => updateCircuitType(circuit.relay_index, typeSelect.value));

  const thresholdInput = card.querySelector('[data-field="tempThreshold"]');
  thresholdInput.addEventListener("change", () => updateTempThreshold(circuit.relay_index, Number(thresholdInput.value)));

  const tariffForm = card.querySelector(".tariff-form");
  const tariffInput = tariffForm.elements.tariff;
  tariffForm.addEventListener("submit", (e) => {
    e.preventDefault();
    updateTariff(circuit.relay_index, Number(tariffInput.value));
  });

  card.querySelectorAll(".day-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cur = btn.getAttribute("aria-pressed") === "true";
      btn.setAttribute("aria-pressed", cur ? "false" : "true");
    });
  });
  card.querySelector('[data-field="saveSchedule"]').addEventListener("click", () => saveSchedule(circuit.relay_index, card));

  const expandBtn = card.querySelector('[data-field="expandBtn"]');
  const settingsPanel = card.querySelector('[data-field="settingsPanel"]');
  expandBtn.addEventListener("click", () => {
    const expanded = expandBtn.getAttribute("aria-expanded") === "true";
    expandBtn.setAttribute("aria-expanded", String(!expanded));
    settingsPanel.hidden = expanded;
  });

  return { card, toggle, tariffInput, nameEl, typeSelect, thresholdInput };
}

function updateCard(entry, circuit, reading) {
  const { card } = entry;
  const relayOn = Boolean(circuit.relay_on);
  const mode = circuit.mode || "manual";
  const cost = hourlyCost(reading.power_watts, circuit.tariff_idr_per_kwh);
  const houseTemp = latestHouseTemp();
  const pending = state.pendingRelays.has(circuit.relay_index);
  const type = circuit.circuit_type || "lainnya";

  card.querySelector(".card-kicker").querySelector('[data-field="kickerRelay"]').textContent = `Relay ${circuit.relay_index}`;
  const badge = card.querySelector('[data-field="typeBadge"]');
  badge.textContent = type.charAt(0).toUpperCase() + type.slice(1);
  badge.dataset.type = type;

  if (document.activeElement !== entry.nameEl) {
    entry.nameEl.textContent = circuit.name || `Rangkaian ${circuit.relay_index}`;
  }
  card.querySelector('[data-field="power"]').textContent = formatWatts(reading.power_watts);
  card.querySelector('[data-field="energy"]').textContent = formatWh(reading.energy_wh);
  card.querySelector('[data-field="cost"]').textContent = idrFormatter.format(cost);
  const tempEl = card.querySelector('[data-field="temp"]');
  tempEl.textContent = houseTemp != null ? `${numberFormatter.format(houseTemp)} °C` : "—";
  card.querySelector('[data-field="time"]').textContent = reading.measured_at
    ? `Pembacaan terakhir ${formatRelative(reading.measured_at)}`
    : "Belum ada data sensor";

  const toggle = entry.toggle;
  const labelEl = toggle.querySelector(".toggle-label");
  labelEl.textContent = pending ? (relayOn ? "Mematikan" : "Menyalakan") : (relayOn ? "ON" : "OFF");
  toggle.classList.toggle("on", relayOn);
  toggle.classList.toggle("pending", pending);
  toggle.disabled = pending || mode !== "manual";
  toggle.setAttribute("aria-pressed", relayOn ? "true" : "false");

  card.querySelectorAll(".mode-btn").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.mode === mode ? "true" : "false");
  });
  const hint = card.querySelector('[data-field="modeHint"]');
  hint.textContent = mode === "manual"
    ? "Kontrol manual aktif. Toggle relay sesuai keinginan."
    : mode === "schedule" ? "Dikontrol jadwal otomatis."
    : "Dikontrol logika otomatis (kehadiran & standby).";

  const schedCard = card.querySelector('[data-field="scheduleCard"]');
  schedCard.hidden = mode !== "schedule";
  if (mode === "schedule") populateSchedule(card, circuit.relay_index);

  if (document.activeElement !== entry.typeSelect) {
    entry.typeSelect.value = type;
  }
  const thresholdSlot = card.querySelector('[data-field="thresholdSlot"]');
  thresholdSlot.hidden = type !== "kipas";
  if (document.activeElement !== entry.thresholdInput) {
    entry.thresholdInput.value = circuit.temp_threshold_c || 33.0;
  }

  if (document.activeElement !== entry.tariffInput) {
    entry.tariffInput.value = Number(circuit.tariff_idr_per_kwh || 0).toFixed(2);
  }

  entry.relayOn = relayOn;
  entry.mode = mode;
  entry.name = circuit.name;
}

function populateSchedule(card, relayIndex) {
  const sched = scheduleByRelay(relayIndex) || { enabled: false, on_time: null, off_time: null, days_mask: 127 };
  const enabled = card.querySelector('[data-field="scheduleEnabled"]');
  const on = card.querySelector('[data-field="onTime"]');
  const off = card.querySelector('[data-field="offTime"]');
  if (document.activeElement !== enabled) enabled.checked = !!sched.enabled;
  if (document.activeElement !== on) on.value = (sched.on_time || "").slice(0, 5);
  if (document.activeElement !== off) off.value = (sched.off_time || "").slice(0, 5);
  const mask = Number(sched.days_mask) || 0;
  card.querySelectorAll(".day-btn").forEach((btn) => {
    if (document.activeElement === btn) return;
    const bit = Number(btn.dataset.day);
    btn.setAttribute("aria-pressed", (mask >> bit) & 1 ? "true" : "false");
  });
}

function renderCircuits() {
  const latestMap = latestReadingsByRelay();
  updateHero(latestMap);

  if (state.circuits.length === 0) {
    cardRegistry.clear();
    elements.circuitGrid.innerHTML = `<div class="empty-state">Belum ada rangkaian terdaftar.</div>`;
    return;
  }
  const desired = new Set(state.circuits.map((c) => c.relay_index));
  for (const k of Array.from(cardRegistry.keys())) {
    if (!desired.has(k)) { cardRegistry.get(k).card.remove(); cardRegistry.delete(k); }
  }
  if (elements.circuitGrid.querySelector(".empty-state")) elements.circuitGrid.textContent = "";

  state.circuits.forEach((circuit, idx) => {
    const reading = latestMap.get(circuit.relay_index) || {};
    let entry = cardRegistry.get(circuit.relay_index);
    if (!entry) { entry = buildCard(circuit); cardRegistry.set(circuit.relay_index, entry); }
    updateCard(entry, circuit, reading);
    const expected = elements.circuitGrid.children[idx];
    if (expected !== entry.card) elements.circuitGrid.insertBefore(entry.card, expected || null);
  });
  renderAllRelayToggle();
}

// === DATA LOAD ===
let loadSeq = 0;
async function loadData() {
  if (state.demo) { renderCircuits(); return; }
  if (!hasConfig()) { renderCircuits(); return; }
  const mySeq = ++loadSeq;
  setStatus("syncing", "Sinkronisasi");
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayStartIso = encodeURIComponent(todayStart.toISOString());
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const monthStartIso = encodeURIComponent(monthStart.toISOString());
  const [circuits, readings, occupancy, todayReadings, monthBillingReadings] = await Promise.all([
    supabaseFetch("/rest/v1/circuits?select=*&order=relay_index.asc"),
    supabaseFetch("/rest/v1/power_readings?select=*&order=measured_at.desc&limit=300"),
    supabaseFetch("/rest/v1/occupancy?select=*&order=measured_at.desc&limit=50"),
    supabaseFetch(`/rest/v1/power_readings?select=relay_index,energy_wh,measured_at&measured_at=gte.${todayStartIso}&order=measured_at.asc&limit=20000`),
    supabaseFetch(`/rest/v1/power_readings?select=relay_index,energy_wh,measured_at&measured_at=gte.${monthStartIso}&order=measured_at.asc&limit=50000`),
  ]);
  if (mySeq !== loadSeq) return;
  state.circuits = circuits || [];
  state.readings = readings || [];
  state.occupancy = occupancy || [];
  state.todayReadings = todayReadings || [];
  state.monthBillingReadings = monthBillingReadings || [];
  await applyAutoFanControl();
  renderCircuits();
  setStatus("ok", "Terhubung");
}

async function applyAutoFanControl() {
  if (state.demo || !hasConfig()) return;
  const latestMap = latestReadingsByRelay();
  const jobs = [];

  for (const circuit of state.circuits) {
    if (circuit.mode !== "auto") continue;
    if (circuit.circuit_type !== "kipas") continue;
    if (autoRelayInFlight.has(circuit.relay_index)) continue;

    const reading = latestMap.get(circuit.relay_index);
    const temp = Number(reading?.temperature_c);
    if (!Number.isFinite(temp)) continue;

    const threshold = Number(circuit.temp_threshold_c) || 33;
    const desiredOn = temp >= threshold;
    const currentOn = Boolean(circuit.relay_on);
    if (desiredOn === currentOn) continue;

    autoRelayInFlight.add(circuit.relay_index);
    jobs.push((async () => {
      try {
        await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${circuit.relay_index}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ relay_on: desiredOn, command_nonce: Date.now() }),
        });
      } finally {
        autoRelayInFlight.delete(circuit.relay_index);
      }
    })());
  }

  if (jobs.length) {
    setStatus("syncing", "Auto kipas menyesuaikan suhu");
    await Promise.allSettled(jobs);
  }
}

async function loadRecsAndSchedules() {
  if (state.demo) { renderRecommendations(); return; }
  if (!hasConfig()) return;
  try {
    const schedules = await supabaseFetch("/rest/v1/schedules?select=*");
    state.schedules = schedules || [];
    renderRecommendations();
    // Refresh schedule sub-cards in any open card.
    cardRegistry.forEach((entry) => {
      if (entry.mode === "schedule") populateSchedule(entry.card, Number(entry.card.querySelector(".card-kicker").textContent.replace(/\D/g, "")));
    });
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function refresh() {
  try { await loadData(); } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

// === MUTATIONS ===
async function setRelay(relayIndex, relayOn) {
  if (state.demo) {
    const c = state.circuits.find((c) => c.relay_index === relayIndex);
    if (c) {
      c.relay_on = relayOn;
      const r = state.readings.find((r) => r.relay_index === relayIndex);
      if (r) { r.power_watts = relayOn ? DEMO_POWER[relayIndex] : 0; r.current_rms = relayOn ? r.current_rms || 0.4 : 0; }
    }
    renderCircuits();
    return;
  }
  state.pendingRelays.add(relayIndex);
  renderCircuits();
  try {
    setStatus("syncing", "Mengirim perintah");
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${relayIndex}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ relay_on: relayOn, command_nonce: Date.now() }),
    });
    await loadData();
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
  finally { state.pendingRelays.delete(relayIndex); renderCircuits(); }
}

async function setAllRelays(relayOn) {
  if (state.demo) {
    state.circuits.forEach((c) => {
      c.relay_on = relayOn;
      const r = state.readings.find((r) => r.relay_index === c.relay_index);
      if (r) { r.power_watts = relayOn ? DEMO_POWER[c.relay_index] : 0; }
    });
    renderCircuits();
    renderAllRelayToggle();
    return;
  }
  state.allRelayPending = true;
  state.circuits.forEach((c) => state.pendingRelays.add(c.relay_index));
  renderCircuits();
  renderAllRelayToggle();
  try {
    setStatus("syncing", "Menyimpan");
    const targets = state.circuits.slice();
    const results = await Promise.allSettled(targets.map((c) =>
      supabaseFetch(`/rest/v1/circuits?relay_index=eq.${c.relay_index}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ relay_on: relayOn, command_nonce: Date.now() }),
      })));
    const failed = results.filter((r) => r.status === "rejected").length;
    try { await loadData(); } catch {}
    setStatus(failed ? "error" : "ok", failed ? `Sebagian relay gagal (${failed}/${targets.length})` : "Terhubung");
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
  finally { state.pendingRelays.clear(); state.allRelayPending = false; renderCircuits(); renderAllRelayToggle(); }
}

async function updateTariff(relayIndex, tariff) {
  if (!Number.isFinite(tariff) || tariff < 0) { setStatus("error", "Tarif tidak valid"); return; }
  if (state.demo) { const c = state.circuits.find((c) => c.relay_index === relayIndex); if (c) c.tariff_idr_per_kwh = tariff; renderCircuits(); return; }
  try {
    setStatus("syncing", "Menyimpan tarif");
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${relayIndex}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ tariff_idr_per_kwh: tariff }),
    });
    await loadData();
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function updateName(relayIndex, name) {
  if (state.demo) { const c = state.circuits.find((c) => c.relay_index === relayIndex); if (c) c.name = name; renderCircuits(); return; }
  try {
    setStatus("syncing", "Menyimpan nama");
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${relayIndex}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ name }),
    });
    await loadData();
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function updateMode(relayIndex, mode) {
  if (!["manual", "schedule", "auto"].includes(mode)) return;
  if (state.demo) { const c = state.circuits.find((c) => c.relay_index === relayIndex); if (c) c.mode = mode; renderCircuits(); return; }
  try {
    setStatus("syncing", "Mengubah mode");
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${relayIndex}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ mode }),
    });
    await loadData();
    await loadRecsAndSchedules();
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function updateCircuitType(relayIndex, type) {
  if (state.demo) { const c = state.circuits.find((c) => c.relay_index === relayIndex); if (c) c.circuit_type = type; renderCircuits(); return; }
  try {
    setStatus("syncing", "Menyimpan tipe");
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${relayIndex}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ circuit_type: type }),
    });
    await loadData();
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function updateTempThreshold(relayIndex, threshold) {
  if (state.demo) { const c = state.circuits.find((c) => c.relay_index === relayIndex); if (c) c.temp_threshold_c = threshold; renderCircuits(); return; }
  try {
    setStatus("syncing", "Menyimpan threshold");
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${relayIndex}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ temp_threshold_c: threshold }),
    });
    await loadData();
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function saveSchedule(relayIndex, card) {
  if (state.demo) {
    const enabled = card.querySelector('[data-field="scheduleEnabled"]').checked;
    const onTime  = card.querySelector('[data-field="onTime"]').value  || null;
    const offTime = card.querySelector('[data-field="offTime"]').value || null;
    let mask = 0;
    card.querySelectorAll(".day-btn").forEach((btn) => { if (btn.getAttribute("aria-pressed") === "true") mask |= (1 << Number(btn.dataset.day)); });
    const existing = state.schedules.find((s) => s.relay_index === relayIndex);
    if (existing) { Object.assign(existing, { enabled, on_time: onTime ? onTime + ":00" : null, off_time: offTime ? offTime + ":00" : null, days_mask: mask }); }
    else { state.schedules.push({ id: Date.now(), relay_index: relayIndex, enabled, on_time: onTime ? onTime + ":00" : null, off_time: offTime ? offTime + ":00" : null, days_mask: mask }); }
    renderCircuits();
    setStatus("ok", "Jadwal tersimpan (demo)");
    return;
  }
  const enabled = card.querySelector('[data-field="scheduleEnabled"]').checked;
  const onTime = card.querySelector('[data-field="onTime"]').value || null;
  const offTime = card.querySelector('[data-field="offTime"]').value || null;
  let mask = 0;
  card.querySelectorAll(".day-btn").forEach((btn) => {
    if (btn.getAttribute("aria-pressed") === "true") mask |= (1 << Number(btn.dataset.day));
  });
  try {
    setStatus("syncing", "Menyimpan jadwal");
    const exists = scheduleByRelay(relayIndex);
    const body = { enabled, on_time: onTime, off_time: offTime, days_mask: mask };
    if (exists) {
      await supabaseFetch(`/rest/v1/schedules?relay_index=eq.${relayIndex}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(body),
      });
    } else {
      await supabaseFetch(`/rest/v1/schedules`, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ relay_index: relayIndex, ...body }),
      });
    }
    await loadRecsAndSchedules();
    setStatus("ok", "Jadwal tersimpan");
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

async function applyTemplateRecommendation(templateId) {
  if (state.demo) {
    const target = state.circuits[0];
    if (!target) return;
    const map = { fan_morning: { on_time: "09:00:00", off_time: "12:00:00", days_mask: 127 }, fan_night: { on_time: "20:00:00", off_time: "23:30:00", days_mask: 127 }, fan_daylong: { on_time: "10:00:00", off_time: "16:00:00", days_mask: 127 } };
    const payload = map[templateId]; if (!payload) return;
    const existing = state.schedules.find((s) => s.relay_index === target.relay_index);
    if (existing) Object.assign(existing, { enabled: true, ...payload });
    else state.schedules.push({ id: Date.now(), relay_index: target.relay_index, enabled: true, ...payload });
    target.mode = "schedule";
    renderCircuits();
    setStatus("ok", "Rekomendasi diterapkan (demo)");
    return;
  }
  const target = state.circuits.find((c) => c.circuit_type === "kipas") || state.circuits[0];
  if (!target) {
    setStatus("error", "Tidak ada rangkaian untuk diterapkan");
    return;
  }
  const map = {
    fan_morning: { on_time: "09:00:00", off_time: "12:00:00", days_mask: 127 },
    fan_night: { on_time: "20:00:00", off_time: "23:30:00", days_mask: 127 },
    fan_daylong: { on_time: "10:00:00", off_time: "16:00:00", days_mask: 127 },
  };
  const payload = map[templateId];
  if (!payload) return;

  try {
    setStatus("syncing", "Menerapkan rekomendasi");
    const exists = scheduleByRelay(target.relay_index);
    const body = {
      enabled: true,
      on_time: payload.on_time,
      off_time: payload.off_time,
      days_mask: payload.days_mask,
    };
    if (exists) {
      await supabaseFetch(`/rest/v1/schedules?relay_index=eq.${target.relay_index}`, {
        method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(body),
      });
    } else {
      await supabaseFetch(`/rest/v1/schedules`, {
        method: "POST", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ relay_index: target.relay_index, ...body }),
      });
    }
    await supabaseFetch(`/rest/v1/circuits?relay_index=eq.${target.relay_index}`, {
      method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ mode: "schedule" }),
    });
    await loadData();
    await loadRecsAndSchedules();
    setStatus("ok", "Rekomendasi diterapkan");
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

function renderAllRelayToggle() {
  const btn = elements.allRelayToggle;
  if (!btn) return;
  const allOn = state.circuits.length > 0 && state.circuits.every((c) => Boolean(c.relay_on));
  btn.textContent = state.allRelayPending ? "Memproses..." : (allOn ? "Semua ON" : "Semua OFF");
  btn.disabled = state.allRelayPending || state.circuits.length === 0;
  btn.setAttribute("aria-pressed", allOn ? "true" : "false");
}

async function refreshRecommendationsAnalysis() {
  renderRecommendations();
}

// === CHARTS ===
function rangeHours() { return state.range === "30d" ? 24 * 30 : state.range === "7d" ? 24 * 7 : state.range === "24h" ? 24 : 1; }
function rangeBuckets() { return state.range === "30d" ? 60 : state.range === "7d" ? 56 : state.range === "24h" ? 48 : 60; }

async function fetchHistory() {
  if (state.demo || !hasConfig()) return;
  const hours = rangeHours();
  const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const limit = hours >= 24 ? 10000 : 1500;
  const path = `/rest/v1/power_readings?select=relay_index,power_watts,energy_wh,measured_at&measured_at=gte.${encodeURIComponent(since)}&order=measured_at.asc&limit=${limit}`;
  state.historyReadings = (await supabaseFetch(path)) || [];
}

async function fetchMonth() {
  if (state.demo || !hasConfig()) return;
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const path = `/rest/v1/power_readings?select=relay_index,energy_wh,measured_at&measured_at=gte.${encodeURIComponent(since)}&order=measured_at.asc&limit=20000`;
  state.monthReadings = (await supabaseFetch(path)) || [];
}

async function fetchTemp() {
  if (state.demo || !hasConfig()) return;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const path = `/rest/v1/power_readings?select=relay_index,temperature_c,measured_at&measured_at=gte.${encodeURIComponent(since)}&temperature_c=not.is.null&order=measured_at.asc&limit=5000`;
  state.tempReadings = (await supabaseFetch(path)) || [];
}

function colorFor(i) { return seriesColors[i % seriesColors.length]; }

function buildPowerSeries() {
  const hours = rangeHours();
  const buckets = rangeBuckets();
  const bucketMs = (hours * 3600 * 1000) / buckets;
  const start = Date.now() - hours * 3600 * 1000;
  const labels = [];
  for (let i = 0; i < buckets; i++) labels.push(new Date(start + (i + 0.5) * bucketMs));

  const byCircuit = new Map();
  state.circuits.forEach((c) => byCircuit.set(c.relay_index, { sums: new Array(buckets).fill(0), counts: new Array(buckets).fill(0) }));
  state.historyReadings.forEach((r) => {
    const slot = byCircuit.get(r.relay_index); if (!slot) return;
    const idx = Math.floor((new Date(r.measured_at).getTime() - start) / bucketMs);
    if (idx < 0 || idx >= buckets) return;
    slot.sums[idx] += Number(r.power_watts) || 0; slot.counts[idx] += 1;
  });
  const datasets = state.circuits.map((c, i) => {
    const slot = byCircuit.get(c.relay_index);
    return {
      label: c.name || `Relay ${c.relay_index}`,
      data: slot.sums.map((s, j) => slot.counts[j] ? s / slot.counts[j] : null),
      borderColor: colorFor(i), backgroundColor: colorFor(i) + "33",
      tension: 0.3, spanGaps: true, pointRadius: 0, borderWidth: 2,
    };
  });
  return { labels, datasets };
}

function buildEnergySeries() {
  const pad2 = (n) => String(n).padStart(2, "0");
  const dayKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const days = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (let i = 29; i >= 0; i--) { const d = new Date(today); d.setDate(d.getDate() - i); days.push(d); }
  const labels = days.map((d) => d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" }));
  const dayKeys = days.map(dayKey);
  const dayKeySet = new Set(dayKeys);

  const perCircuit = new Map();
  state.circuits.forEach((c) => perCircuit.set(c.relay_index, []));
  state.monthReadings.forEach((r) => { const l = perCircuit.get(r.relay_index); if (l) l.push(r); });

  const datasets = state.circuits.map((c, i) => {
    const list = perCircuit.get(c.relay_index) || [];
    list.sort((a, b) => new Date(a.measured_at) - new Date(b.measured_at));
    const totals = new Map(dayKeys.map((k) => [k, 0]));
    for (let j = 1; j < list.length; j++) {
      const delta = (Number(list[j].energy_wh) || 0) - (Number(list[j - 1].energy_wh) || 0);
      if (delta <= 0) continue;
      const k = dayKey(new Date(list[j].measured_at));
      if (!dayKeySet.has(k)) continue;
      totals.set(k, totals.get(k) + delta);
    }
    return {
      label: c.name || `Relay ${c.relay_index}`,
      data: dayKeys.map((k) => (totals.get(k) || 0) / 1000),
      backgroundColor: colorFor(i), borderRadius: 6, borderSkipped: false,
    };
  });
  return { labels, datasets };
}

function buildTempSeries() {
  const buckets = 48;
  const bucketMs = (24 * 3600 * 1000) / buckets;
  const start = Date.now() - 24 * 3600 * 1000;
  const labels = [];
  for (let i = 0; i < buckets; i++) labels.push(new Date(start + (i + 0.5) * bucketMs));

  const byCircuit = new Map();
  state.circuits.forEach((c) => byCircuit.set(c.relay_index, { sums: new Array(buckets).fill(0), counts: new Array(buckets).fill(0) }));
  state.tempReadings.forEach((r) => {
    if (r.temperature_c == null) return;
    const slot = byCircuit.get(r.relay_index); if (!slot) return;
    const idx = Math.floor((new Date(r.measured_at).getTime() - start) / bucketMs);
    if (idx < 0 || idx >= buckets) return;
    slot.sums[idx] += Number(r.temperature_c); slot.counts[idx] += 1;
  });
  const datasets = state.circuits.map((c, i) => {
    const slot = byCircuit.get(c.relay_index);
    return {
      label: c.name || `Relay ${c.relay_index}`,
      data: slot.sums.map((s, j) => slot.counts[j] ? s / slot.counts[j] : null),
      borderColor: colorFor(i), backgroundColor: colorFor(i) + "22",
      tension: 0.3, spanGaps: true, pointRadius: 0, borderWidth: 2,
    };
  });
  return { labels, datasets };
}

function ensureCharts() {
  if (typeof Chart === "undefined") return;
  Chart.defaults.color = "#6a9878";
  Chart.defaults.borderColor = "rgba(255,255,255,0.06)";
  Chart.defaults.font.family = "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif";

  if (!state.powerChart) {
    state.powerChart = new Chart(elements.powerCanvas, {
      type: "line", data: { labels: [], datasets: [] },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: { duration: 250 }, interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 12, boxHeight: 12, usePointStyle: true } },
          tooltip: { callbacks: {
            title: (items) => items.length ? new Date(items[0].parsed.x).toLocaleString("id-ID", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" }) : "",
            label: (ctx) => `${ctx.dataset.label}: ${numberFormatter.format(ctx.parsed.y || 0)} W`,
          }},
        },
        scales: {
          x: { type: "time", time: { tooltipFormat: "HH:mm", displayFormats: { minute: "HH:mm", hour: "HH:mm", day: "dd MMM" } },
               grid: { color: "rgba(255,255,255,0.04)" }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } },
          y: { beginAtZero: true, grid: { color: "rgba(255,255,255,0.06)" }, ticks: { callback: (v) => `${intFormatter.format(v)} W` } },
        },
      },
    });
  }
  if (!state.energyChart) {
    state.energyChart = new Chart(elements.energyCanvas, {
      type: "bar", data: { labels: [], datasets: [] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 12, boxHeight: 12, usePointStyle: true } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${numberFormatter.format(ctx.parsed.y || 0)} kWh` } },
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 10 } },
          y: { stacked: true, beginAtZero: true, grid: { color: "rgba(255,255,255,0.06)" },
               ticks: { callback: (v) => `${numberFormatter.format(v)} kWh` } },
        },
      },
    });
  }
  if (!state.tempChart && elements.tempCanvas) {
    state.tempChart = new Chart(elements.tempCanvas, {
      type: "line", data: { labels: [], datasets: [] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${numberFormatter.format(ctx.parsed.y || 0)} °C` } },
        },
        scales: {
          x: { type: "time", time: { displayFormats: { hour: "HH:mm" } }, grid: { color: "rgba(255,255,255,0.04)" }, ticks: { maxTicksLimit: 6 } },
          y: { grid: { color: "rgba(255,255,255,0.06)" }, ticks: { callback: (v) => `${numberFormatter.format(v)}°` } },
        },
      },
    });
  }
}

async function refreshCharts() {
  if ((!state.demo && !hasConfig()) || typeof Chart === "undefined") return;
  try {
    ensureCharts();
    await Promise.all([fetchHistory(), fetchMonth(), fetchTemp()]);
    if (state.powerChart) { const { labels, datasets } = buildPowerSeries(); state.powerChart.data.labels = labels; state.powerChart.data.datasets = datasets; state.powerChart.update("none"); }
    if (state.energyChart) { const { labels, datasets } = buildEnergySeries(); state.energyChart.data.labels = labels; state.energyChart.data.datasets = datasets; state.energyChart.update("none"); }
    if (state.tempChart) { const { labels, datasets } = buildTempSeries(); state.tempChart.data.labels = labels; state.tempChart.data.datasets = datasets; state.tempChart.update("none"); }
  } catch (e) { setStatus("error", e.message.slice(0, 160)); }
}

function setRange(range) {
  state.range = ["1h", "24h", "7d", "30d"].includes(range) ? range : "1h";
  saveConfig({ range: state.range });
  elements.rangeButtons.forEach((b) => b.setAttribute("aria-pressed", b.dataset.range === state.range ? "true" : "false"));
  refreshCharts();
}

// === EVENTS ===
function startPolling() {
  window.clearInterval(state.pollTimer);
  state.pollTimer = window.setInterval(refresh, pollMs);
  window.clearInterval(state.recsTimer);
  state.recsTimer = window.setInterval(loadRecsAndSchedules, recsPollMs);
  window.clearInterval(state.chartTimer);
  state.chartTimer = window.setInterval(refreshCharts, chartRefreshMs);
  window.clearInterval(state.livenessTimer);
  state.livenessTimer = window.setInterval(updateLiveness, 1000);
}

elements.refreshButton.addEventListener("click", () => { refresh(); loadRecsAndSchedules(); refreshCharts(); });
elements.allRelayToggle.addEventListener("click", () => {
  const allOn = state.circuits.length > 0 && state.circuits.every((c) => Boolean(c.relay_on));
  setAllRelays(!allOn);
});
elements.rangeButtons.forEach((b) => {
  b.addEventListener("click", () => setRange(b.dataset.range));
  b.setAttribute("aria-pressed", b.dataset.range === state.range ? "true" : "false");
});

// === ANALYSIS BUTTON ===
const runAnalysisBtn = document.getElementById("runAnalysisBtn");

async function runAnalysis() {
  if (state.demo) {
    runAnalysisBtn.disabled = true;
    runAnalysisBtn.textContent = "Menganalisa…";
    setStatus("syncing", "Menganalisa histori daya");
    await new Promise((r) => setTimeout(r, 1200));
    setStatus("ok", "Demo: 3 rekomendasi terdeteksi dari histori simulasi");
    runAnalysisBtn.disabled = false;
    runAnalysisBtn.textContent = "Analisa";
    return;
  }
  if (!hasConfig()) return;
  runAnalysisBtn.disabled = true;
  runAnalysisBtn.textContent = "Menganalisa…";
  setStatus("syncing", "Menganalisa histori daya");
  try {
    const cfg = state.config;
    const res = await fetch("/api/recommendations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supabaseUrl:   cfg.supabaseUrl,
        anonKey:       cfg.anonKey,
        telegramToken: cfg.telegramToken || null,
        chatId:        cfg.chatId        || null,
        dashboardUrl:  cfg.dashboardUrl  || "",
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    setStatus("ok", `Analisa selesai — ${data.inserted} rekomendasi baru`);
    await loadRecsAndSchedules();
  } catch (e) {
    setStatus("error", e.message.slice(0, 160));
  } finally {
    runAnalysisBtn.disabled = false;
    runAnalysisBtn.textContent = "Analisa";
  }
}

runAnalysisBtn.addEventListener("click", runAnalysis);

// === SETUP MODAL (BYOC) ===
const setupOverlay  = document.getElementById("setupOverlay");
const setupForm     = document.getElementById("setupForm");
const setupClose    = document.getElementById("setupClose");
const setupButton   = document.getElementById("setupButton");
const setupError    = document.getElementById("setupError");

function openSetup() {
  if (hasConfig()) {
    document.getElementById("cfgSupabaseUrl").value    = state.config.supabaseUrl    || "";
    document.getElementById("cfgAnonKey").value        = state.config.anonKey        || "";
    document.getElementById("cfgTelegramToken").value  = state.config.telegramToken  || "";
    document.getElementById("cfgChatId").value         = state.config.chatId         || "";
    document.getElementById("cfgDashboardUrl").value   = state.config.dashboardUrl   || "";
  }
  setupError.hidden = true;
  setupOverlay.hidden = false;
  document.getElementById("cfgSupabaseUrl").focus();
}

function closeSetup() { setupOverlay.hidden = true; }

setupButton.addEventListener("click", openSetup);
setupClose.addEventListener("click", closeSetup);
setupOverlay.addEventListener("click", (e) => { if (e.target === setupOverlay) closeSetup(); });

setupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const url   = document.getElementById("cfgSupabaseUrl").value.trim();
  const key   = document.getElementById("cfgAnonKey").value.trim();
  const token = document.getElementById("cfgTelegramToken").value.trim();
  const chat  = document.getElementById("cfgChatId").value.trim();
  const dash  = document.getElementById("cfgDashboardUrl").value.trim();

  if (!url || !key) {
    setupError.hidden = false;
    setupError.textContent = "Supabase URL dan Anon Key wajib diisi.";
    return;
  }
  setupError.hidden = true;
  saveConfig({
    supabaseUrl:    normalizeUrl(url),
    anonKey:        key,
    telegramToken:  token || null,
    chatId:         chat  || null,
    dashboardUrl:   dash  || null,
  });
  closeSetup();
  runAnalysisBtn.disabled = false;
  refresh();
  loadRecsAndSchedules();
  refreshCharts();
  renderAllRelayToggle();
  startPolling();
});

// === INIT ===
const demoButton = document.getElementById("demoButton");
if (demoButton) {
  demoButton.addEventListener("click", () => {
    if (state.demo) { location.reload(); return; }
    enterDemoMode();
    demoButton.textContent = "Keluar Demo";
    demoButton.classList.add("active");
  });
}

// Spotlight tracking for circuit cards
elements.circuitGrid.addEventListener("mousemove", (e) => {
  const card = e.target.closest(".circuit-card");
  if (!card) return;
  const rect = card.getBoundingClientRect();
  card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
  card.style.setProperty("--my", `${e.clientY - rect.top}px`);
});

renderCircuits();
if (hasConfig()) {
  runAnalysisBtn.disabled = false;
  refresh();
  loadRecsAndSchedules();
  refreshCharts();
  renderAllRelayToggle();
  startPolling();
}
