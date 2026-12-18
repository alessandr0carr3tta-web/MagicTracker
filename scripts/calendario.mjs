// Legge il calendario eventi di MTG Arena dalle pagine ufficiali (magic.wizards.com):
// gli ultimi "MTG Arena Announcements" e le pagine "<set> event schedule" che linkano.
// Restituisce gli eventi Limited (draft, sealed, Arena Direct, qualificazioni) con il codice
// dell'espansione, così trofei.mjs può preparare i mazzi trofeo qualche giorno prima.

const BASE = "https://magic.wizards.com";
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LimitedTracker/1.0", Accept: "text/html,application/json" };
const MESI = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// Sezioni del calendario che contano per i mazzi trofeo.
const SEZIONE_OK = /draft|sealed|arena direct|qualifier|championship/i;
const SEZIONE_NO = /quick draft|midweek|metagame|cube|bot draft|brawl/i;
const EVENTO_NO = /cube|jump in|brawl|standard|pioneer(?! masters)|historic|alchemy|explorer|timeless|pauper|gladiator|artisan|momir|omniscience|bot draft|golden pack|mixed-up/i;

const norm = (s) =>
  String(s)
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/magic:\s*the gathering/gi, " ")
    .replace(/[®™]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

async function testo(url) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

/** HTML dell'articolo → righe di testo. */
function righe(html) {
  const i = html.indexOf('class="article-body');
  const body = i >= 0 ? html.slice(html.indexOf(">", i) + 1) : html;
  return body
    .replace(/<(br|\/li|\/p|\/h\d|\/tr|\/div)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&reg;|&trade;|&nbsp;/g, " ")
    .split("\n")
    .map((r) => r.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Sceglie l'anno più vicino a oggi per un giorno/mese senza anno. */
function data(meseIdx, giorno, rif) {
  let best = null;
  for (const y of [rif.getUTCFullYear() - 1, rif.getUTCFullYear(), rif.getUTCFullYear() + 1]) {
    const d = Date.UTC(y, meseIdx, giorno);
    if (best == null || Math.abs(d - rif) < Math.abs(best - rif)) best = d;
  }
  return best;
}
const iso = (t) => new Date(t).toISOString().slice(0, 10);

const RE_DATA = new RegExp(`^(${MESI.join("|")})\\s+(\\d{1,2})(?:,\\s*\\d{4})?\\s*[–-]\\s*(?:(${MESI.join("|")})\\s+)?(\\d{1,2})(?:,\\s*\\d{4})?\\s*:\\s*(.+)$`, "i");
const RE_GIORNO = new RegExp(`^(${MESI.join("|")})\\s+(\\d{1,2})(?:,\\s*\\d{4})?(?:\\s*\\([^)]*\\))?\\s*:\\s*(.+)$`, "i");

const MESE = `(${MESI.join("|")})`;
const RE_TITOLO_DATA = new RegExp(`^(.{4,100}?),\\s*${MESE}\\s+(\\d{1,2})\\s*[–-]\\s*(?:${MESE}\\s+)?(\\d{1,2})$`, "i");
const RE_TITOLO_PAREN = new RegExp(`^(.{4,100}?)\\s+\\(${MESE}\\s+(\\d{1,2})\\s*[–-]\\s*(?:${MESE}\\s+)?(\\d{1,2})\\)$`, "i");

/** Estrae gli eventi "Mese G–G: Nome" raggruppati per sezione. */
function eventi(rows, rif) {
  const out = [];
  let sezione = "";
  let prec = "";
  for (const r of rows) {
    let m = r.match(RE_DATA);
    let dal, al, nome;
    if (m) {
      const m1 = MESI.indexOf(m[1].toLowerCase());
      const m2 = m[3] ? MESI.indexOf(m[3].toLowerCase()) : m1;
      dal = data(m1, +m[2], rif);
      al = data(m2, +m[4], rif);
      if (al < dal) al = Date.UTC(new Date(al).getUTCFullYear() + 1, m2, +m[4]);
      nome = m[5];
    } else if ((m = r.match(RE_GIORNO))) {
      dal = al = data(MESI.indexOf(m[1].toLowerCase()), +m[2], rif);
      nome = m[3];
    } else if ((m = r.match(RE_TITOLO_DATA)) || (prec && (m = (prec + " " + r).match(RE_TITOLO_PAREN)))) {
      // "Arena Direct for X Sealed, December 18–20" oppure titolo e "(December 18–20)" sulla riga dopo.
      const m1 = MESI.indexOf(m[2].toLowerCase());
      const m2 = m[4] ? MESI.indexOf(m[4].toLowerCase()) : m1;
      dal = data(m1, +m[3], rif);
      al = data(m2, +m[5], rif);
      if (al < dal) al = Date.UTC(new Date(al).getUTCFullYear() + 1, m2, +m[5]);
      nome = m[1];
    } else {
      prec = r.length <= 120 ? r : "";
      // Riga corta senza date: è il titolo di una sezione (Premier Draft, Arena Direct, ...).
      if (r.length <= 60 && !/[.!?]$/.test(r)) sezione = r;
      continue;
    }
    prec = "";
    out.push({ sezione, nome, dal: iso(dal), al: iso(al) });
  }
  return out;
}

/** Elenco nomi → codici dalle espansioni di Scryfall, limitato ai codici che 17Lands conosce. */
async function nomiEspansioni(codici17, extra) {
  const nomi = [];
  try {
    const res = await fetch("https://api.scryfall.com/sets", { headers: { ...UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (res.ok) {
      const body = await res.json();
      for (const s of body.data ?? []) {
        const code = String(s.code).toUpperCase();
        if (codici17.has(code)) nomi.push({ code, n: norm(s.name) });
      }
    }
  } catch { /* restano i nomi in config */ }
  for (const [nome, code] of Object.entries(extra ?? {})) nomi.push({ code: String(code).toUpperCase(), n: norm(nome) });
  return nomi.filter((x) => x.n.length >= 3);
}

function codice(nome, nomi) {
  const n = norm(nome.replace(/\(.*?\)/g, " ").replace(/arena direct( for)?|play booster boxes?|collector booster boxes?|traditional sealed|sealed|draft/gi, " "));
  if (!n) return null;
  const esatto = nomi.find((x) => x.n === n);
  if (esatto) return esatto.code;
  // Il nome più lungo contenuto nel nome dell'evento (evita Dominaria → Dominaria United).
  let best = null;
  for (const x of nomi) if (n.includes(x.n) && (!best || x.n.length > best.n.length)) best = x;
  return best?.code ?? null;
}

/**
 * @param {{ codici17: Set<string>, nomiExtra?: Record<string,string>, oggi?: Date }} opt
 * @returns {Promise<{ eventi: {set,evento,sezione,dal,al,tipo_direct?}[], fonti: string[] }>}
 */
export async function leggiCalendario({ codici17, nomiExtra, oggi = new Date() }) {
  const archivio = await testo(`${BASE}/en/news/mtg-arena`);
  const annunci = [...new Set([...archivio.matchAll(/\/en\/news\/mtg-arena\/announcements-[a-z]+-\d{1,2}-\d{4}/g)].map((m) => m[0]))].slice(0, 3);
  const pagine = new Set(annunci);
  const html = new Map();
  for (const p of annunci) {
    try {
      const h = await testo(BASE + p);
      html.set(p, h);
      for (const m of h.matchAll(/\/en\/news\/mtg-arena\/[a-z0-9-]*event-schedule/g)) pagine.add(m[0]);
    } catch { /* pagina saltata */ }
  }
  const nomi = await nomiEspansioni(codici17, nomiExtra);
  const visti = new Map();
  for (const p of pagine) {
    let h = html.get(p);
    if (!h) {
      try { h = await testo(BASE + p); } catch { continue; }
    }
    for (const e of eventi(righe(h), oggi)) {
      const testoEvento = `${e.sezione} ${e.nome}`;
      if (!SEZIONE_OK.test(testoEvento) || SEZIONE_NO.test(e.sezione) || EVENTO_NO.test(e.nome)) continue;
      const set = codice(e.nome, nomi);
      if (!set) continue;
      const tipo_direct = /arena direct/i.test(testoEvento) ? (/collector/i.test(e.nome) ? "collector" : /play booster/i.test(e.nome) ? "play" : null) : null;
      const key = `${set}|${e.dal}|${e.al}|${e.sezione}`;
      if (!visti.has(key)) visti.set(key, { set, evento: e.nome.slice(0, 120), sezione: e.sezione, dal: e.dal, al: e.al, ...(tipo_direct ? { tipo_direct } : {}) });
    }
  }
  return { eventi: [...visti.values()].sort((a, b) => a.dal.localeCompare(b.dal)), fonti: [...pagine] };
}

export const _test = { righe, eventi, codice, norm };
