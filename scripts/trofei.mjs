// Controlla su 17Lands i mazzi da 6-7 vittorie (4 nei Trad Sealed) e li aggiunge alla coda
// data/trofei/<SET>.json. Il download delle liste di carte lo fa poi l'agent sul PC.
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LimitedTracker/1.0",
  Referer: "https://www.17lands.com/trophy_decks",
};
const isBo3 = (format) => /^Trad|TradSealed$|TradDraft$/.test(format);
const minBo1 = Number(config.trofei.vittorieMinime ?? 6);
const minBo3 = Number(config.trofei.vittorieMinimeBo3 ?? 4);
const eligible = (format, wins) => wins >= (isBo3(format) ? minBo3 : minBo1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
for (const set of config.trofei.set) {
  const file = `data/trofei/${set}.json`;
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { entries: [] };
  const known = new Set(saved.entries.map((e) => `${e.format}:${e.row.aggregate_id}:${e.row.deck_index ?? 0}`));
  let added = 0;
  for (const format of config.trofei.formati) {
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
        if (!row.aggregate_id || !eligible(format, row.wins) || known.has(id)) continue;
        known.add(id);
        saved.entries.push({ row, format, first_seen: new Date().toISOString() });
        added++;
      }
    } catch (e) {
      failures++;
      console.log(`${set} ${format}: ${e.message}`);
    }
    await sleep(3000); // una richiesta alla volta, con calma
  }
  saved.updated_at = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(saved, null, 1));
  console.log(`${set}: ${added} mazzi nuovi (totale ${saved.entries.length})`);
}
if (failures) console.log(`Richieste non riuscite: ${failures}`);
