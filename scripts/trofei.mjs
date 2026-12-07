// Controlla su 17Lands i mazzi vincenti (vittorie minime per modalità in config.json) e li
// aggiunge alla coda, divisi tra eventi sealed e draft: data/trofei/<sealed|draft>/<SET>.json.
// Il download delle liste di carte lo fa poi l'agent sul PC di casa.
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LimitedTracker/1.0",
  Referer: "https://www.17lands.com/trophy_decks",
};
const kind = (format) => (/draft/i.test(format) ? "draft" : "sealed");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const formats = Object.entries(config.trofei.formati);
// Arena Direct: tipo di box (play/collector) in base alle date dell'evento in config.json.
const directEvents = config.trofei.arenaDirect?.eventi ?? [];
const directType = (set, time) => {
  const day = String(time ?? "").slice(0, 10);
  return directEvents.find((e) => e.set === set && day >= e.dal && day <= e.al)?.tipo ?? null;
};

let failures = 0;
for (const set of config.trofei.set) {
  const files = {};
  const load = (k) => {
    if (!files[k]) {
      const file = `data/trofei/${k}/${set}.json`;
      const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { entries: [] };
      files[k] = { file, saved, known: new Set(saved.entries.map((e) => `${e.format}:${e.row.aggregate_id}:${e.row.deck_index ?? 0}`)), added: 0 };
    }
    return files[k];
  };
  for (const [format, minWins] of formats) {
    const target = load(kind(format));
    try {
      const res = await fetch("https://www.17lands.com/api/trophies/", {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ expansion: set, event_type: format }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      for (const row of Array.isArray(body.data) ? body.data : []) {
        const id = `${format}:${row.aggregate_id}:${row.deck_index ?? 0}`;
        if (!row.aggregate_id || row.wins < minWins || target.known.has(id)) continue;
        target.known.add(id);
        const extra = format === "ArenaDirect_Sealed" ? { arena_direct: directType(set, row.time) } : {};
        target.saved.entries.push({ row, format, tipo: kind(format), ...extra, first_seen: new Date().toISOString() });
        target.added++;
      }
    } catch (e) {
      failures++;
      console.log(`${set} ${format}: ${e.message}`);
    }
    await sleep(3000); // una richiesta alla volta, con calma
  }
  // Riassegna il tipo agli Arena Direct già salvati (es. dopo aver aggiunto un evento in config).
  for (const f of Object.values(files)) {
    for (const e of f.saved.entries) {
      if (e.format === "ArenaDirect_Sealed" && !e.arena_direct) e.arena_direct = directType(set, e.row.time);
    }
  }
  for (const [k, f] of Object.entries(files)) {
    f.saved.updated_at = new Date().toISOString();
    fs.mkdirSync(`data/trofei/${k}`, { recursive: true });
    fs.writeFileSync(f.file, JSON.stringify(f.saved, null, 1));
    console.log(`${set} ${k}: ${f.added} mazzi nuovi (totale ${f.saved.entries.length})`);
  }
}
if (failures) console.log(`Richieste non riuscite: ${failures}`);
