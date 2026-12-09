// Controlla su 17Lands i mazzi vincenti (vittorie minime per modalità in config.json) e li
// aggiunge alla coda, divisi tra eventi sealed e draft: data/trofei/<sealed|draft>/<SET>.json.
// Il download delle liste di carte lo fa poi l'agent sul PC di casa.
//
// Quali espansioni controllare lo decide da solo (data/trofei/stato.json):
// - «attive»: hanno trofei degli ultimi GIORNI_ATTIVA giorni → controllate a ogni giro;
// - tutte le altre dell'elenco 17Lands → ricognizione leggera una volta al giorno, a rotazione;
// - «principale»: l'attiva con più mazzi nuovi negli ultimi 7 giorni.
// Di ogni espansione si salvano solo i trofei recenti, così il PC non deve scaricare anni di storico.
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const T = config.trofei;
const GIORNI_ATTIVA = T.giorniAttiva ?? 14;
const GIORNI_SALVA = T.giorniSalva ?? 21;
const STATO_FILE = "data/trofei/stato.json";
const HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LimitedTracker/1.0",
  Referer: "https://www.17lands.com/trophy_decks",
};
// Se 17Lands non dà l'elenco delle espansioni, uso questo (le più recenti per prime).
const ESPANSIONI_RISERVA = ["TRK", "TLA", "SPM", "EOE", "FIN", "TDM", "DFT", "PIO", "FDN", "DSK", "BLB", "MH3", "OTJ", "MKM", "LCI", "WOE", "LTR", "MOM", "SIR", "ONE", "BRO", "DMU", "HBG", "SNC", "NEO", "VOW", "MID", "AFR", "STX", "KHM", "KLR", "ZNR", "AKR", "M21", "IKO", "THB", "ELD"];

const kind = (format) => (/draft/i.test(format) ? "draft" : "sealed");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const formats = Object.entries(T.formati);
const now = Date.now();
const DAY = 86400000;
const rowTime = (row) => {
  const t = Date.parse(String(row?.time ?? "").replace(" ", "T") + "Z");
  return Number.isNaN(t) ? null : t;
};
// Arena Direct: tipo di box (play/collector) in base alle date dell'evento in config.json.
const directEvents = T.arenaDirect?.eventi ?? [];
const directType = (set, time) => {
  const day = String(time ?? "").slice(0, 10);
  return directEvents.find((e) => e.set === set && day >= e.dal && day <= e.al)?.tipo ?? null;
};

const stato = fs.existsSync(STATO_FILE) ? JSON.parse(fs.readFileSync(STATO_FILE, "utf8")) : { espansioni: {}, rotazione: 0 };
stato.espansioni ??= {};
// Primo avvio: Star Trek era già seguita, parte come attiva.
for (const set of T.set ?? []) stato.espansioni[set] ??= { attiva: true };

async function elencoEspansioni() {
  try {
    const res = await fetch("https://www.17lands.com/data/filters", { headers: { Accept: "application/json", "User-Agent": HEADERS["User-Agent"] }, signal: AbortSignal.timeout(20000) });
    if (res.ok) {
      const body = await res.json();
      const list = (Array.isArray(body?.expansions) ? body.expansions : []).map(String).filter((s) => /^[A-Za-z0-9]{2,6}$/.test(s) && !/^(cube|chaos)$/i.test(s));
      if (list.length) return list.map((s) => s.toUpperCase());
    }
  } catch { /* uso l'elenco di riserva */ }
  return ESPANSIONI_RISERVA;
}

let failures = 0;
let requests = 0;
async function trofei(set, format) {
  requests++;
  const res = await fetch("https://www.17lands.com/api/trophies/", {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ expansion: set, event_type: format }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  return Array.isArray(body.data) ? body.data : [];
}

/** Controlla tutte le modalità di un'espansione e salva i trofei recenti nuovi. */
async function controlla(set) {
  const files = {};
  const load = (k) => {
    if (!files[k]) {
      const file = `data/trofei/${k}/${set}.json`;
      const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { entries: [] };
      files[k] = { file, saved, known: new Set(saved.entries.map((e) => `${e.format}:${e.row.aggregate_id}:${e.row.deck_index ?? 0}`)), added: 0 };
    }
    return files[k];
  };
  let ultimo = null;
  let ok = 0;
  for (const [format, minWins] of formats) {
    try {
      const rows = await trofei(set, format);
      ok++;
      for (const row of rows) {
        const t = rowTime(row);
        if (t && (!ultimo || t > ultimo)) ultimo = t;
        if (!row.aggregate_id || row.wins < minWins) continue;
        if (t && now - t > GIORNI_SALVA * DAY) continue;
        const target = load(kind(format));
        const id = `${format}:${row.aggregate_id}:${row.deck_index ?? 0}`;
        if (target.known.has(id)) continue;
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
  for (const f of Object.values(files)) {
    for (const e of f.saved.entries) {
      if (e.format === "ArenaDirect_Sealed" && !e.arena_direct) {
        const tipo = directType(set, e.row.time);
        if (tipo) { e.arena_direct = tipo; f.retagged = true; }
      }
    }
  }
  let added = 0;
  for (const [k, f] of Object.entries(files)) {
    added += f.added;
    if (!f.added && !f.retagged && fs.existsSync(f.file)) continue;
    f.saved.updated_at = new Date().toISOString();
    fs.mkdirSync(`data/trofei/${k}`, { recursive: true });
    fs.writeFileSync(f.file, JSON.stringify(f.saved, null, 1));
    console.log(`${set} ${k}: ${f.added} mazzi nuovi (totale ${f.saved.entries.length})`);
  }
  const s = (stato.espansioni[set] ??= {});
  s.ultimo_controllo = new Date().toISOString();
  if (ultimo) s.ultimo_trofeo = new Date(ultimo).toISOString();
  // Se 17Lands non ha risposto a nessuna richiesta, lo stato resta com'era.
  if (ok) s.attiva = !!s.ultimo_trofeo && now - Date.parse(s.ultimo_trofeo) <= GIORNI_ATTIVA * DAY;
  return added;
}

// 1) Le attive a ogni giro.
const attive = Object.entries(stato.espansioni).filter(([, s]) => s.attiva).map(([set]) => set);
for (const set of attive) await controlla(set);

// 2) Ricognizione: ogni espansione non attiva una volta al giorno, divisa sui giri della giornata.
const elenco = (await elencoEspansioni()).filter((s) => !stato.espansioni[s]?.attiva);
const daRivedere = elenco.filter((s) => {
  const last = Date.parse(stato.espansioni[s]?.ultimo_controllo ?? "");
  return Number.isNaN(last) || now - last > 20 * 3600000;
});
const quote = Math.max(1, Math.ceil(elenco.length / 12)); // i giri reali sono circa uno ogni 2 ore
for (const set of daRivedere.slice(0, quote)) {
  const added = await controlla(set);
  if (stato.espansioni[set]?.attiva) console.log(`${set}: nuova espansione attiva (${added} mazzi recenti)`);
}

// 3) Principale: l'attiva con più mazzi nuovi negli ultimi 7 giorni.
let principale = stato.principale ?? null;
let best = -1;
for (const [set, s] of Object.entries(stato.espansioni)) {
  let n = 0;
  for (const k of ["sealed", "draft"]) {
    const file = `data/trofei/${k}/${set}.json`;
    if (!fs.existsSync(file)) continue;
    for (const e of JSON.parse(fs.readFileSync(file, "utf8")).entries) if (now - Date.parse(e.first_seen) <= 7 * DAY) n++;
  }
  s.nuovi_7_giorni = n;
  if (s.attiva && n > best) { best = n; principale = set; }
}
stato.principale = principale;
stato.aggiornato = new Date().toISOString();
fs.mkdirSync("data/trofei", { recursive: true });
fs.writeFileSync(STATO_FILE, JSON.stringify(stato, null, 1));
console.log(`Attive: ${Object.entries(stato.espansioni).filter(([, s]) => s.attiva).map(([k]) => k).join(", ") || "nessuna"} · principale ${principale ?? "—"} · ${requests} richieste`);
if (failures) console.log(`Richieste non riuscite: ${failures}`);
