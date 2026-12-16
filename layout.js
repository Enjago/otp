// layout.js – čista logika brez DOM-a (deluje v brskalniku in v Node testih).
// Prebere besedilo PDF-ja s koordinatami, ga razvrsti v vrstice in zamaskira osebne podatke.

export const FORMAT = 'poraba-postavitev';
export const FORMAT_VERSION = 1;

// Besede, ki ostanejo nezamaskirane (tipični napisi na izpiskih). Primerjava brez šumnikov in velikih črk.
const KEEP = `
datum datuma knjizenja knjizbe knjizenje valute valuta valuti opis opisa namen namena placila placilo placil
prejemnik prejemnika placnik placnika partner partnerja referenca reference ref sklic koda
breme bremenitev bremenitve dobro dobropis priliv prilivi prilivov odliv odlivi odlivov znesek zneska zneski
stanje stanja zacetno koncno prejsnje novo saldo skupaj vsota promet prometa prometi izpisek izpiska izpis
stevilka st racun racuna racunu transakcijski transakcijskega trr iban bic swift stran strani od do obdobje
obdobja eur tecaj provizija provizije nadomestilo nadomestila stroski stroskov obresti obrestna mera
kartica kartico kartice karticno karticna kartični dvig dvigi gotovine gotovina bankomat bankomata nakazilo
nakazila trajnik trajni trajnika nalog naloga upn sepa direktna direktne obremenitev obremenitve prenos prenosa
dobroimetje limit limita dovoljena prekoracitev imetnik imetnika naslov banka banke otp nkbm dd
na dan v z s in po pri za iz ob
`.split(/\s+/).filter(Boolean);
export const KEEP_WORDS = new Set(KEEP.map(normalizeWord));

const r1 = (v) => Math.round(v * 10) / 10;

export function normalizeWord(w) {
  return w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function maskRun(run) {
  return run.replace(/[\p{L}\p{N}]/gu, (ch) => (/\p{N}/u.test(ch) ? '9' : /\p{Lu}/u.test(ch) ? 'X' : 'x'));
}

// Zamaskira vse črke (x/X) in števke (9), ohrani ločila, presledke in besede iz slovarja napisov.
export function maskText(str, keep = KEEP_WORDS) {
  return str.replace(/[\p{L}\p{N}]+/gu, (run) => (keep.has(normalizeWord(run)) ? run : maskRun(run)));
}

// Prebere vse strani dokumenta pdf.js in vrne velikosti strani ter besedilne elemente.
// Koordinate: x od leve, y = osnovnica od zgornjega roba strani (v točkah, 1/72 palca).
export async function extractLayout(pdf) {
  const pages = [];
  const items = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    pages.push({ w: r1(vp.width), h: r1(vp.height) });
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      if (typeof it.str !== 'string' || it.str.trim() === '') continue;
      const [, , c, d, e, f] = it.transform;
      const [x, y] = vp.convertToViewportPoint(e, f);
      const fs = Math.hypot(c, d) || it.height || 0;
      items.push({
        p,
        x: r1(x),
        y: r1(y),
        w: r1(it.width || 0),
        h: r1(it.height || fs),
        fs: r1(fs),
        f: it.fontName,
        fam: tc.styles?.[it.fontName]?.fontFamily || '',
        t: it.str,
      });
    }
    page.cleanup?.();
  }
  return { pages, items };
}

// Razvrsti elemente v vrstice (ista stran, skoraj enaka osnovnica). Vsakemu elementu doda indeks vrstice `ln`.
export function groupLines(items) {
  const sorted = items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => a.it.p - b.it.p || a.it.y - b.it.y || a.it.x - b.it.x);
  const lines = [];
  let cur = null;
  for (const { it } of sorted) {
    const tol = Math.max(1.5, 0.3 * (it.fs || 8));
    if (cur && cur.p === it.p && Math.abs(it.y - cur.y) <= tol) {
      cur.items.push(it);
    } else {
      cur = { p: it.p, y: it.y, items: [it] };
      lines.push(cur);
    }
  }
  lines.forEach((ln, idx) => {
    ln.items.sort((a, b) => a.x - b.x);
    ln.items.forEach((it) => (it.ln = idx));
  });
  return lines;
}

// Sestavi besedilo vrstice; večji vodoravni razmiki postanejo več presledkov (za berljiv predogled).
// `originX` (levi rob strani) doda zamik, da se stolpci v predogledu poravnajo.
export function lineText(line, pick = (it) => it.t, originX = null) {
  let out = '';
  let end = originX;
  for (const it of line.items) {
    const txt = pick(it);
    if (end !== null) {
      const gap = it.x - end;
      const unit = Math.max(2, (it.fs || 8) * 0.9);
      if (gap > unit * 0.4) out += ' '.repeat(Math.min(30, Math.max(1, Math.round(gap / unit))));
    }
    out += txt;
    end = it.x + (it.w || 0);
  }
  return out;
}

// Pripravi JSON za izvoz. `revealed` je množica indeksov vrstic, ki jih je uporabnik razkril.
export function buildExport({ pages, items, meta = {}, revealed = new Set(), appVersion = '' }) {
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    app: appVersion,
    created: new Date().toISOString(),
    source: {
      pages: pages.length,
      pageSizes: pages,
      producer: meta.producer || '',
      creator: meta.creator || '',
    },
    stats: {
      items: items.length,
      lines: items.reduce((m, it) => Math.max(m, it.ln ?? -1), -1) + 1,
      revealedLines: revealed.size,
    },
    items: items.map((it) => {
      const shown = revealed.has(it.ln);
      const o = { p: it.p, x: it.x, y: it.y, w: it.w, h: it.h, fs: it.fs, f: it.f, fam: it.fam, ln: it.ln, t: shown ? it.t : maskText(it.t) };
      if (shown) o.r = 1;
      return o;
    }),
  };
}
