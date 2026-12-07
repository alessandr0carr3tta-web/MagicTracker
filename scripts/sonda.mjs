// Prova quali nomi di modalità riconosce 17Lands per un set (solo lettura, una richiesta ogni 2 s).
const set = process.env.SONDA_SET || "TRK";
console.log(`SONDA set ${set}`);
const candidates = (process.env.SONDA_FORMATI || "").split(",").map((s) => s.trim()).filter(Boolean);
const HEADERS = { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LimitedTracker/1.0", Referer: "https://www.17lands.com/trophy_decks" };
for (const f of candidates) {
  try {
    const res = await fetch("https://www.17lands.com/api/trophies/", { method: "POST", headers: HEADERS, body: JSON.stringify({ expansion: set, event_type: f }), signal: AbortSignal.timeout(20000) });
    const body = res.ok ? await res.json() : null;
    const rows = Array.isArray(body?.data) ? body.data : [];
    const rec = {};
    for (const r of rows) rec[`${r.wins}-${r.losses}`] = (rec[`${r.wins}-${r.losses}`] ?? 0) + 1;
    console.log(`SONDA ${f}: HTTP ${res.status}, ${rows.length} mazzi ${JSON.stringify(rec)}`);
  } catch (e) { console.log(`SONDA ${f}: errore ${e.message}`); }
  await new Promise((r) => setTimeout(r, 2000));
}
