const PRESENT_GAP_MS = 60 * 60 * 1000;
const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Jakarta";

async function sb(url, key, path, options = {}) {
  const res = await fetch(`${url}${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  if (res.status === 204) return null;
  const t = await res.text();
  return t ? JSON.parse(t) : null;
}

function buildOccupancyTimeline(events) {
  const sorted = events.slice().sort((a, b) => new Date(a.measured_at) - new Date(b.measured_at));
  const intervals = [];
  let presentSince = null;
  let lastTs = null;
  for (const e of sorted) {
    const ts = new Date(e.measured_at).getTime();
    const count = Number(e.occupant_count) || 0;
    const occupied = e.event_type === "enter" || (e.event_type === "present" && count > 0);
    const vacated = e.event_type === "exit" || (e.event_type === "present" && count === 0);
    if (occupied && presentSince == null) presentSince = ts;
    if (vacated && presentSince != null) { intervals.push([presentSince, ts]); presentSince = null; }
    lastTs = ts;
  }
  if (presentSince != null && lastTs != null) intervals.push([presentSince, lastTs]);
  return intervals;
}

function isOccupiedAt(intervals, ts) {
  for (const [a, b] of intervals) if (ts >= a && ts <= b + PRESENT_GAP_MS) return true;
  return false;
}

function hourInTimeZone(isoLike, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(isoLike));
  const hourPart = parts.find((p) => p.type === "hour");
  return hourPart ? Number(hourPart.value) : 0;
}

function mostCommonHour(times, timeZone) {
  if (!times.length) return null;
  const buckets = new Array(24).fill(0);
  times.forEach((t) => buckets[hourInTimeZone(t, timeZone)]++);
  let best = 0, bestIdx = 0;
  buckets.forEach((v, i) => { if (v > best) { best = v; bestIdx = i; } });
  return bestIdx;
}

function pad2(n) { return String(n).padStart(2, "0"); }

async function notifyTelegram(req, rec, cfg) {
  if (!cfg.telegramToken || !cfg.chatId) return;
  try {
    const proto = req.headers["x-forwarded-proto"] || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    if (!host) return;
    await fetch(`${proto}://${host}/api/telegram-notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        table: "recommendations", record: rec,
        telegramToken: cfg.telegramToken,
        chatId: cfg.chatId,
        dashboardUrl: cfg.dashboardUrl || "",
      }),
    });
  } catch {}
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  const body = await readBody(req);
  const url = body.supabaseUrl;
  const key = body.anonKey;
  if (!url || !key) return res.status(400).json({ error: "supabaseUrl and anonKey required in body" });
  const cfg = { telegramToken: body.telegramToken || null, chatId: body.chatId || null, dashboardUrl: body.dashboardUrl || "" };

  try {
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();

    const [circuits, readings, occupancy, existingRecs] = await Promise.all([
      sb(url, key, "/rest/v1/circuits?select=*"),
      sb(url, key, `/rest/v1/power_readings?select=relay_index,power_watts,relay_on,measured_at&measured_at=gte.${encodeURIComponent(since)}&order=measured_at.asc&limit=50000`),
      sb(url, key, `/rest/v1/occupancy?select=*&measured_at=gte.${encodeURIComponent(since)}&order=measured_at.asc&limit=10000`),
      sb(url, key, `/rest/v1/recommendations?select=relay_index,kind,created_at,dismissed_at&kind=eq.schedule_suggestion&dismissed_at=is.null&created_at=gte.${encodeURIComponent(sevenDaysAgo)}`),
    ]);

    const intervals = buildOccupancyTimeline(occupancy || []);
    const recentSuggestionRelays = new Set((existingRecs || []).map((r) => r.relay_index));

    const toInsert = [];
    let skipped = 0;

    for (const circuit of circuits || []) {
      if (recentSuggestionRelays.has(circuit.relay_index)) { skipped++; continue; }

      const circuitReadings = (readings || []).filter((r) => r.relay_index === circuit.relay_index);
      if (circuitReadings.length < 10) { skipped++; continue; }

      let wastedHours = 0;
      let wastedPowerSum = 0;
      let wastedSamples = 0;
      const exitTimes = [];
      const enterTimes = [];

      for (let i = 1; i < circuitReadings.length; i++) {
        const cur = circuitReadings[i];
        const prev = circuitReadings[i - 1];
        const ts = new Date(cur.measured_at).getTime();
        const dtH = (ts - new Date(prev.measured_at).getTime()) / 3600000;
        if (dtH <= 0 || dtH > 1) continue;
        if (!cur.relay_on) continue;
        const occupied = isOccupiedAt(intervals, ts);
        if (!occupied) {
          wastedHours += dtH;
          wastedPowerSum += Number(cur.power_watts) || 0;
          wastedSamples++;
        }
      }

      (occupancy || []).forEach((e) => {
        if (e.event_type === "exit") exitTimes.push(e.measured_at);
        if (e.event_type === "enter") enterTimes.push(e.measured_at);
      });

      if (wastedHours <= 5) { skipped++; continue; }

      const avgPower = wastedSamples ? wastedPowerSum / wastedSamples : 0;
      const wastedPerDay = wastedHours / 30;
      const tariff = Number(circuit.tariff_idr_per_kwh) || 0;
      const savings = Math.round((avgPower * wastedPerDay * 30 / 1000) * tariff);

      const exitH = mostCommonHour(exitTimes, APP_TIMEZONE);
      const enterH = mostCommonHour(enterTimes, APP_TIMEZONE);
      const offTime = exitH != null ? `${pad2(exitH)}:00:00` : "08:00:00";
      const onTime = enterH != null ? `${pad2(enterH)}:00:00` : "17:00:00";

      const title = `Jadwalkan ${circuit.name || `Relay ${circuit.relay_index}`}`;
      const message = `Perangkat ini menyala saat rumah kosong selama sekitar ${wastedHours.toFixed(1)} jam dalam 30 hari terakhir. Coba aktifkan jadwal mati ${offTime.slice(0, 5)} dan nyala ${onTime.slice(0, 5)}.`;

      toInsert.push({
        relay_index: circuit.relay_index,
        kind: "schedule_suggestion",
        title,
        message,
        savings_idr_per_month: savings,
        payload: { on_time: onTime, off_time: offTime, days_mask: 127, avg_power_w: Math.round(avgPower), wasted_hours_30d: Number(wastedHours.toFixed(2)) },
      });
    }

    let inserted = 0;
    if (toInsert.length) {
      const created = await sb(url, key, "/rest/v1/recommendations", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(toInsert),
      });
      inserted = (created || []).length;
      for (const rec of created || []) await notifyTelegram(req, rec, cfg);
    }

    return res.status(200).json({ inserted, skipped });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
