// Una volta a settimana legge con Firecrawl (1 credito per box, solo HTML) i prezzi dei box
// Cardmarket elencati in config.json e li accoda in data/prezzi-box.json.
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("config.json", "utf8")).prezziBox;
const key = process.env.FIRECRAWL_API_KEY;
const FILE = "data/prezzi-box.json";
const saved = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : { snapshots: [] };

const now = new Date();
const rome = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Rome" }));
const isoDay = ((rome.getDay() + 6) % 7) + 1;
const today = rome.toISOString().slice(0, 10);
const forced = process.env.FORZA_PREZZI === "1";
if (!config.attivo || !key || !config.box.length) {
  console.log("Prezzi box: non configurato (attivo, chiave Firecrawl o elenco box mancanti).");
  process.exit(0);
}
if (!forced && (isoDay !== config.giornoSettimana || saved.last_run === today)) {
  console.log("Prezzi box: non è il giorno del controllo o è già stato fatto oggi.");
  process.exit(0);
}

function prices(html) {
  const out = { from_price: null, trend: null, avg1: null, avg7: null, avg30: null, available: null };
  const text = (s) => s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const euro = (s) => {
    const m = text(s).match(/(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/);
    if (!m) return null;
    const n = Number(m[1].replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  for (const [, dt, dd] of html.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi)) {
    const label = text(dt).toLowerCase();
    if (/articoli disponibili|available items/.test(label)) out.available = Number(text(dd).replace(/[^\d]/g, "")) || null;
    else if (/^(da|from)$/.test(label)) out.from_price = euro(dd);
    else if (/tendenza|price trend/.test(label)) out.trend = euro(dd);
    else if (/30 giorni|30-days|30 days/.test(label)) out.avg30 = euro(dd);
    else if (/7 giorni|7-days|7 days/.test(label)) out.avg7 = euro(dd);
    else if (/1 giorno|1-day|1 day/.test(label)) out.avg1 = euro(dd);
  }
  return out;
}

let ok = 0;
for (const box of config.box) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: box.url, onlyMainContent: false, location: { country: "IT", languages: ["it"] }, formats: ["html"] }),
      signal: AbortSignal.timeout(90000),
    }).catch((e) => ({ ok: false, status: e.message }));
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 30000 * (attempt + 1))); continue; }
    if (!res.ok) { console.log(`${box.set_name} ${box.box_type}: errore ${res.status}`); break; }
    const body = await res.json();
    const snap = prices(String(body.data?.html ?? ""));
    if (snap.trend == null && snap.from_price == null && snap.avg30 == null) { console.log(`${box.set_name} ${box.box_type}: prezzi non trovati`); break; }
    saved.snapshots.push({ watch_id: box.id, captured_at: new Date().toISOString(), ...snap });
    ok++;
    break;
  }
  await new Promise((r) => setTimeout(r, 7000));
}
saved.last_run = today;
fs.writeFileSync(FILE, JSON.stringify(saved, null, 1));
console.log(`Prezzi box: ${ok}/${config.box.length} aggiornati.`);
