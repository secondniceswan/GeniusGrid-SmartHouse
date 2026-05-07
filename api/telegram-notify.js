function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const idr = (n) => {
  const v = Number(n) || 0;
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v);
};

function buildMessage(table, record, dashboardUrl) {
  if (table === "recommendations") {
    const lines = [
      `<b>${escapeHtml(record.title || "Rekomendasi GeniusGrid")}</b>`,
      escapeHtml(record.message || ""),
    ];
    if (record.savings_idr_per_month) {
      lines.push(`💰 Potensi hemat: <b>${escapeHtml(idr(record.savings_idr_per_month))}</b> / bulan`);
    }
    if (dashboardUrl) lines.push(`<a href="${escapeHtml(dashboardUrl)}">Buka Dashboard</a>`);
    return lines.join("\n");
  }
  if (table === "occupancy") {
    const ev = record.event_type;
    const count = record.occupant_count;
    const label = ev === "enter" ? "🚪 Seseorang masuk rumah" : ev === "exit" ? "👋 Seseorang keluar rumah" : "👥 Update kehadiran";
    const lines = [`<b>${label}</b>`, `Jumlah penghuni saat ini: <b>${count ?? 0}</b>`];
    if (dashboardUrl) lines.push(`<a href="${escapeHtml(dashboardUrl)}">Buka Dashboard</a>`);
    return lines.join("\n");
  }
  return null;
}

async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return await new Promise((resolve) => {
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

  try {
    const payload = await readJson(req);
    const token = payload.telegramToken || process.env.TELEGRAM_BOT_TOKEN;
    const chatId = payload.chatId || process.env.TELEGRAM_CHAT_ID;
    const dashboardUrl = payload.dashboardUrl || process.env.DASHBOARD_URL || "";
    const notifyOccupancy = process.env.TELEGRAM_NOTIFY_OCCUPANCY === "true";

    if (!token || !chatId) return res.status(200).json({ skipped: "no_telegram_config" });

    const table = payload.table;
    const record = payload.record;
    if (!record || !table) return res.status(200).json({ skipped: "no_record" });
    if (table === "occupancy" && !notifyOccupancy) return res.status(200).json({ skipped: "occupancy_disabled" });

    const text = buildMessage(table, record, dashboardUrl);
    if (!text) return res.status(200).json({ skipped: "no_message" });

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
    });
    if (!tgRes.ok) {
      const t = await tgRes.text();
      return res.status(502).json({ error: "telegram_failed", detail: t });
    }
    return res.status(200).json({ sent: true });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
