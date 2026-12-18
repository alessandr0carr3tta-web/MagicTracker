// Controlla su 17Lands i mazzi vincenti (vittorie minime per modalità in config.json) e li
// aggiunge alla coda, divisi tra eventi sealed e draft: data/trofei/<sealed|draft>/<SET>.json.
// Il download delle liste di carte lo fa poi l'agent sul PC di casa.
//
// Quali espansioni controllare lo decide da solo (data/trofei/stato.json):
// - «attive»: hanno trofei degli ultimi GIORNI_ATTIVA giorni → controllate a ogni giro;
// - tutte le altre dell'elenco 17Lands → ricognizione leggera una volta al giorno, a rotazione;
// - «principale»: l'attiva con più mazzi nuovi negli ultimi 7 giorni.
// - «in preparazione»: espansioni con un evento Limited nel calendario ufficiale di MTG Arena
//   (scripts/calendario.mjs) che inizia entro GIORNI_ANTICIPO giorni o è in corso → controllate a
//   ogni giro e salvate con TUTTI i trofei che 17Lands ha, anche vecchi, così i dati sono pronti.
// Di ogni altra espansione si salvano solo i trofei recenti, così il PC non deve scaricare anni di storico.
import fs from "node:fs";
import { leggiCalendario } from "./calendario.mjs";

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const T = config.trofei;
const GIORNI_ATTIVA = T.giorniAttiva ?? 14;
const GIORNI_SALVA = T.giorniSalva ?? 21;
const GIORNI_ANTICIPO = T.giorniAnticipo ?? 7;
const GIORNI_DOPO = T.giorniDopo ?? 2;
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
// Arena Direct: tipo di box (play/collector) in base alle date dell'evento (config.json + calendario).
const directEvents = [...(T.arenaDirect?.eventi ?? [])];
const directType = (set, time) => {
  const day = String(time ?? "").slice(0, 10);
  return directEvents.find((e) => e.set === set && day >= e.dal && day <= e.al)?.tipo ?? null;
};

const stato = fs.existsSync(STATO_FILE) ? JSON.parse(fs.readFileSync(STATO_FILE, "utf8")) : { espansioni: {}, rotazione: 0 };
stato.espansioni ??= {};
// Primo avvio: Star Trek era già seguita, parte come attiva.
for (const set of T.set ?? []) stato.espansioni[set] ??= { attiva: true };

let filtri = null;
async function filtri17() {
  if (filtri) return filtri;
  filtri = {};
  try {
    const res = await fetch("https://www.17lands.com/data/filters", { headers: { Accept: "application/json", "User-Agent": HEADERS["User-Agent"] }, signal: AbortSignal.timeout(20000) });
    if (res.ok) filtri = await res.json();
  } catch { /* uso l'elenco di riserva */ }
  return filtri;
}
async function elencoEspansioni() {
  const body = await filtri17();
  const list = (Array.isArray(body?.expansions) ? body.expansions : []).map(String).filter((s) => /^[A-Za-z0-9]{2,6}$/.test(s) && !/^(cube|chaos)$/i.test(s));
  return list.length ? list.map((s) => s.toUpperCase()) : ESPANSIONI_RISERVA;
}

// 0) Calendario ufficiale: lo rileggo ogni 6 ore (più gli eventi scritti a mano in config.json).
const oggi = new Date(now).toISOString().slice(0, 10);
const giorniTra = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
if (!stato.calendario_letto || now - Date.parse(stato.calendario_letto) > 6 * 3600000) {
  try {
    const codici17 = new Set([...(await elencoEspansioni()), ...ESPANSIONI_RISERVA]);
    const { eventi } = await leggiCalendario({ codici17, nomiExtra: T.nomiEspansioni, oggi: new Date(now) });
    if (eventi.length) {
      stato.calendario = eventi.filter((e) => giorniTra(oggi, e.al) <= 30);
      stato.calendario_letto = new Date(now).toISOString();
      console.log(`Calendario: ${eventi.length} eventi Limited letti`);
    } else console.log("Calendario: nessun evento trovato, tengo quello di prima");
  } catch (e) {
    console.log(`Calendario non letto: ${e.message}`);
  }
}
const calendario = [...(stato.calendario ?? []), ...(T.calendario ?? [])];
for (const e of calendario) {
  if (e.tipo_direct && !directEvents.some((d) => d.set === e.set && d.dal === e.dal)) directEvents.push({ set: e.set, tipo: e.tipo_direct, dal: e.dal, al: e.al });
}
// In preparazione: evento che parte entro GIORNI_ANTICIPO giorni, in corso o finito da GIORNI_DOPO giorni.
const inPreparazione = (set) =>
  calendario.some((e) => e.set === set && giorniTra(e.dal, oggi) <= GIORNI_ANTICIPO && giorniTra(oggi, e.al) <= GIORNI_DOPO);
// Eventi in corso secondo 17Lands (stessa fonte usata per i dati di gioco).
const live17 = new Set(Object.keys((await filtri17())?.live_formats_by_expansion ?? {}).map((s) => s.toUpperCase()));
stato.in_preparazione = [...new Set(calendario.filter((e) => inPreparazione(e.set)).map((e) => e.set))];
for (const set of [...stato.in_preparazione, ...live17]) {
  if (!/^[A-Z0-9]{2,6}$/.test(set)) continue;
  const s = (stato.espansioni[set] ??= {});
  if (!s.attiva) console.log(`${set}: in calendario/in corso → controllata a ogni giro`);
  s.attiva = true;
}
stato.prossimi_eventi = calendario
  .filter((e) => giorniTra(e.al, oggi) >= 0 && giorniTra(e.dal, oggi) <= 45)
  .map(({ set, evento, sezione, dal, al }) => ({ set, evento, sezione, dal, al }));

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
  const preparazione = inPreparazione(set);
  for (const [format, minWins] of formats) {
    try {
      const rows = await trofei(set, format);
      ok++;
      for (const row of rows) {
        const t = rowTime(row);
        if (t && (!ultimo || t > ultimo)) ultimo = t;
        if (!row.aggregate_id || row.wins < minWins) continue;
        if (!preparazione && t && now - t > GIORNI_SALVA * DAY) continue;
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
  if (ok) s.attiva = preparazione || live17.has(set) || (!!s.ultimo_trofeo && now - Date.parse(s.ultimo_trofeo) <= GIORNI_ATTIVA * DAY);
  if (preparazione) s.preparazione = new Date().toISOString();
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
    // Contano solo i trofei davvero recenti: lo storico scaricato in preparazione non sposta la principale.
    for (const e of JSON.parse(fs.readFileSync(file, "utf8")).entries) {
      const t = rowTime(e.row);
      if (now - Date.parse(e.first_seen) <= 7 * DAY && (!t || now - t <= 7 * DAY)) n++;
    }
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
