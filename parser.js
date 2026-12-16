// parser.js – razčlenjevalnik mesečnega izpiska OTP banke (Bank@Net, »Izpis prometa na transakcijskem računu«).
// Vhod: { pages, items } iz layout.extractLayout. Izhod: podatki izpiska, transakcije, napake in opozorila.
import { groupLines } from './layout.js';

const RE_AMOUNT = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;
const RE_DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const RE_LONGNUM = /^\d{6,}$/;
const RE_IBAN_COMPACT = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const RE_OWN_ACCOUNT = /^\d{5}-\d{10}$/; // vrstica plačnika pri kartičnih plačilih (lastni račun/kartica)

export function toCents(s) {
  const neg = s.trim().startsWith('-');
  const [i, d] = s.replace('-', '').replace(/\./g, '').split(',');
  const v = parseInt(i, 10) * 100 + parseInt(d, 10);
  return neg ? -v : v;
}

export function isoDate(s) {
  const m = RE_DATE.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const right = (it) => it.x + it.w;
const pad = (n) => String(n).padStart(2, '0');
const lineText = (items) => items.map((i) => i.t).join(' ').replace(/\s+/g, ' ').trim();

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const RE_IBAN_IN_TEXT = /\b([A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,3})?)\b/;
const MONTHS = ['januar', 'februar', 'mar', 'april', 'maj', 'junij', 'julij', 'avgust', 'september', 'oktober', 'november', 'december'];
const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// Bančni stroški (provizije, nadomestila …) – vse ostalo, kar banka knjiži kot »OTP BANKA D.D.«, je nakup s kartico.
const RE_FEE = /PROVIZIJ|NADOMESTIL|STROSK|OBREST|VODENJ|CLANARIN|OPOMIN|\bTAKS[AEO]?\b|POSTNIN|KREDIT|ANUITET|\bPAKET|\bSMS\b|VZDRZEVAN|IZVRSB|ZAMUDN|OBRACUN|TECAJN/;
export function isBankFee(opis) {
  const u = String(opis || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, ' ');
  return RE_FEE.test(u);
}

// Meja »nad tabelo«: povzetek (Začetno/Končno stanje) ali glava tabele na prvi strani.
function headerLimit(p1) {
  for (const ln of p1) {
    const nt = norm(lineText(ln.items));
    if ((nt.includes('zacetno stanje') && nt.includes('koncno stanje')) || (/\bbreme\b/.test(nt) && /\bdobro\b/.test(nt) && /\bopis\b/.test(nt))) return ln.y;
  }
  return Infinity;
}

function readMeta(lines) {
  const meta = { stmtNo: '', stmtDate: '', periodFrom: '', periodTo: '', iban: '', holder: '' };
  const p1 = lines.filter((l) => l.p === 1);
  const limit = headerLimit(p1);
  const ibans = { obdobje: [], st: [], iban: [] };
  let monthPeriod = null;
  for (const ln of p1) {
    const its = ln.items;
    const text = lineText(its);
    const nt = norm(text);
    const d = /(?:^|\s)datum izpiska:\s*(\d{2}\.\d{2}\.\d{4})/.exec(nt);
    if (d && !meta.stmtDate) meta.stmtDate = isoDate(d[1]);
    const n = /(?:^|\s)(\S+)\s+izpiska:\s*(\d+)(?![\d.])/.exec(nt);
    if (n && n[1] !== 'datum' && !meta.stmtNo) meta.stmtNo = n[2];
    const m = /OBDOBJE OD\s+(\d{1,2})\.(\d{1,2})\.?(\d{4})?\s*(?:-|–|—|\bDO\b)\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i.exec(text);
    if (m && !meta.periodFrom) {
      const y2 = +m[6];
      const y1 = m[3] ? +m[3] : (+m[2] > +m[5] ? y2 - 1 : y2);
      meta.periodFrom = `${y1}-${pad(m[2])}-${pad(m[1])}`;
      meta.periodTo = `${y2}-${pad(m[5])}-${pad(m[4])}`;
    }
    // IBAN: vrstica z »OBDOBJE« (glavni račun), sicer »ŠT.« (izpisek kartice) ali »IBAN« nad povzetkom/tabelo.
    const ib = RE_IBAN_IN_TEXT.exec(text);
    const v = ib ? ib[1].replace(/\s/g, '') : '';
    if (v && /\bobdobje\b/.test(nt)) ibans.obdobje.push(v);
    if (ln.y >= limit) continue;
    if (v && !/\bobdobje\b/.test(nt)) {
      if (/(?:^|\s)(?:st|stev)\.(?:\s|$)/.test(nt)) ibans.st.push(v);
      else if (/\biban\b/.test(nt)) ibans.iban.push(v);
    }
    // Izpisek kartice: »… ZA NOVEMBER 2026« (mesec z velikimi črkami).
    if (!monthPeriod) {
      const zm = /(?:^|\s)za\s+(?:mesec\s+)?([a-z]+)\s+(\d{4})(?!\d)/.exec(nt);
      const mi = zm ? MONTHS.findIndex((x) => zm[1].startsWith(x)) : -1;
      if (mi >= 0 && +zm[2] > 1990) monthPeriod = { y: +zm[2], m: mi + 1 };
    }
  }
  const pick = (a) => (new Set(a).size === 1 ? a[0] : '');
  meta.iban = ibans.obdobje[0] || ibans.st[0] || pick(ibans.iban);
  if (!meta.periodFrom && monthPeriod) {
    meta.periodFrom = `${monthPeriod.y}-${pad(monthPeriod.m)}-01`;
    meta.periodTo = `${monthPeriod.y}-${pad(monthPeriod.m)}-${pad(lastDayOf(monthPeriod.y, monthPeriod.m))}`;
  }
  // Imetnik: največja pisava v glavi prve strani (levo zgoraj).
  const big = p1.flatMap((l) => l.items).filter((it) => it.fs >= 10.5 && it.x < 250 && it.y < 260).sort((a, b) => a.y - b.y);
  if (big.length) meta.holder = big[0].t.trim();
  return meta;
}

function readSummary(lines) {
  const p1 = lines.filter((l) => l.p === 1);
  for (let i = 0; i < p1.length - 1; i++) {
    const nt = norm(lineText(p1[i].items));
    if (nt.includes('zacetno stanje') && nt.includes('koncno stanje')) {
      const amounts = lineText(p1[i + 1].items).split(' ').filter((tk) => RE_AMOUNT.test(tk));
      if (amounts.length === 4) {
        const [opening, debit, credit, closing] = amounts.map(toCents);
        return { opening, debit, credit, closing };
      }
    }
  }
  return null;
}

// Položaj besede znotraj elementa (če je pdf.js več napisov združil v en element, oceni položaj sorazmerno).
function wordBox(items, re) {
  for (const it of items) {
    const t = it.t;
    const m = re.exec(norm(t));
    if (!m) continue;
    const per = t.length ? it.w / t.length : 0;
    return { x: it.x + per * m.index, r: it.x + per * (m.index + m[0].length), it };
  }
  return null;
}

function findColumns(pageLines, pageHeight) {
  for (const ln of pageLines) {
    const b = wordBox(ln.items, /\bbreme\b/);
    const d = wordBox(ln.items, /\bdobro\b/);
    const s = wordBox(ln.items, /(?:^|\s)stanje\b/);
    const o = wordBox(ln.items, /\bopis\b/);
    if (!(b && d && s && o)) continue;
    if (/zacetno|koncno/.test(norm(lineText(ln.items)))) continue; // povzetek, ne tabela
    const payer = wordBox(ln.items, /placnik|prejemnik/);
    const stran = pageLines.flatMap((l) => l.items).filter((it) => /^stran\b/.test(norm(it.t)));
    const footerTop = stran.length ? Math.min(...stran.map((it) => it.y)) - 3 : pageHeight - 50;
    return {
      headerY: Math.max(...ln.items.map((it) => it.y)),
      rB: b.r,
      rD: d.r,
      rS: s.r,
      xO: o.x,
      xP: payer ? payer.x : 150,
      maxFs: Math.max(...ln.items.map((it) => it.fs)) + 0.5,
      footerTop,
    };
  }
  return null;
}

function classify(it, c) {
  const t = it.t.trim();
  if (!t || it.fs > c.maxFs) return null;
  if (RE_AMOUNT.test(t)) {
    const r = right(it);
    const best = [['breme', c.rB], ['dobro', c.rD], ['stanje', c.rS]]
      .map(([k, v]) => [k, Math.abs(r - v)])
      .sort((a, b) => a[1] - b[1])[0];
    if (best[1] <= 12) return best[0];
  }
  if (it.x >= c.xO - 4) return 'opis';
  if (it.x >= c.xP - 6) return 'payer';
  if (RE_DATE.test(t)) return 'date';
  if (RE_LONGNUM.test(t)) return 'id';
  return 'other';
}

// Razbere stolpec »Plačnik/Prejemnik« (več vrstic) v strukturirane podatke.
export function interpretPayer(lines, holder = '') {
  const refIdx = lines.findIndex((l) => /^Ref\.:/.test(l));
  const main = refIdx >= 0 ? lines.slice(0, refIdx) : lines.slice();
  const refText = refIdx >= 0 ? lines.slice(refIdx).join(' ').replace(/^Ref\.:\s*/, '') : '';
  const purpose = (/Koda namena:\s*([A-Z0-9]{4})/.exec(refText) || [])[1] || '';
  const ref = refText.replace(/Koda namena:\s*[A-Z0-9]{4}/, '').replace(/\s+/g, ' ').trim();
  const out = { kind: 'drugo', name: '', iban: '', phone: '', account: '', address: [], ref, purpose, own: false };

  if (main.length && RE_OWN_ACCOUNT.test(main[0])) {
    // Račun v domači obliki + ime. Če je ime imetnikovo, gre za plačilo s kartico (trgovec je v opisu).
    out.account = main[0];
    const nm = main[1] || '';
    if (!nm || (holder && norm(nm) === norm(holder))) {
      out.kind = 'kartica';
      return out;
    }
    out.kind = 'nakazilo';
    out.name = nm;
    out.address = main.slice(2);
    return out;
  }
  const joined = main.join(' ').replace(/\s+/g, ' ').trim();
  if (/^Prejemnik:/i.test(joined)) {
    const tokens = joined.replace(/^Prejemnik:\s*/i, '').split(' ');
    let i = tokens.findIndex((tk) => /^[A-Z]{2}\d{2}$/.test(tk) || RE_IBAN_COMPACT.test(tk) || /^\+?\d{8,}$/.test(tk));
    if (i < 0) i = tokens.length;
    out.name = tokens.slice(0, i).join(' ');
    const tail = tokens.slice(i).join(' ');
    if (/^\+?\d{8,}$/.test(tail)) {
      out.phone = tail;
      out.kind = 'takojsnje';
    } else if (tail) {
      out.iban = tail.replace(/[^A-Z0-9]/g, '');
      out.kind = 'nakazilo';
    } else {
      out.kind = 'nakazilo';
    }
  } else if (main.length && RE_IBAN_COMPACT.test(main[0])) {
    out.iban = main[0];
    out.name = main[1] || '';
    out.address = main.slice(2);
    out.kind = /OTP BANKA/i.test(out.name) ? 'banka' : 'nakazilo';
  } else {
    out.name = main[0] || '';
    out.address = main.slice(1);
  }
  if (holder && out.name && norm(out.name) === norm(holder)) out.own = true;
  return out;
}

export function parseStatement({ pages, items }) {
  const errors = [];
  const warnings = [];
  const lines = groupLines(items.map((it) => ({ ...it })));
  const meta = readMeta(lines);
  const summary = readSummary(lines);
  const txs = [];
  let cur = null;
  let tables = 0;

  for (let p = 1; p <= pages.length; p++) {
    const pl = lines.filter((l) => l.p === p);
    const cols = findColumns(pl, pages[p - 1].h);
    if (!cols) continue;
    tables++;
    for (const ln of pl) {
      if (ln.y <= cols.headerY + 2 || ln.y >= cols.footerTop) continue;
      const cls = ln.items.map((it) => [classify(it, cols), it]).filter(([c]) => c);
      if (!cls.length) continue;
      const date = cls.find(([c]) => c === 'date');
      const hasId = cls.some(([c]) => c === 'id');
      const hasBal = cls.some(([c]) => c === 'stanje');
      if (date && (hasId || hasBal)) {
        cur = { page: p, y: ln.y, date: isoDate(date[1].t.trim()), date2: '', txId: '', breme: null, dobro: null, stanje: null, payer: [], opis: [], notes: [] };
        txs.push(cur);
      } else if (!cur) {
        continue;
      }
      const payerParts = [];
      const opisParts = [];
      for (const [c, it] of cls) {
        const t = it.t.trim();
        if (c === 'date') {
          if (date && it === date[1] && cur.y === ln.y) continue;
          if (!cur.date2) cur.date2 = isoDate(t);
        } else if (c === 'id') {
          if (!cur.txId) cur.txId = t;
        } else if (c === 'breme' || c === 'dobro' || c === 'stanje') {
          if (cur[c] === null) cur[c] = toCents(t);
          else cur.notes.push(`dodaten znesek v stolpcu ${c}: ${t}`);
        } else if (c === 'payer') payerParts.push(t);
        else if (c === 'opis') opisParts.push(t);
      }
      if (payerParts.length) cur.payer.push(payerParts.join(' '));
      if (opisParts.length) cur.opis.push(opisParts.join(' '));
    }
  }

  if (!tables) errors.push('Ne najdem tabele prometa (stolpci Breme, Dobro, Stanje, Opis). Izpisek je v neznani obliki.');
  if (!summary) errors.push('Ne najdem povzetka z začetnim in končnim stanjem.');
  if (tables && !txs.length) errors.push('V tabeli prometa ni nobene transakcije.');

  // Če imetnika ni v glavi, ga razberemo kot najpogostejše ime za računom v domači obliki (kartična plačila).
  let holder = meta.holder;
  if (!holder) {
    const counts = {};
    for (const t of txs) if (RE_OWN_ACCOUNT.test(t.payer[0] || '') && t.payer[1]) counts[t.payer[1]] = (counts[t.payer[1]] || 0) + 1;
    holder = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }

  const transactions = txs.map((t, i) => {
    const info = interpretPayer(t.payer, holder);
    const opis = t.opis.join(' ').replace(/\s+/g, ' ').trim();
    // Izpisek kartice: nakupe banka knjiži z nasprotno stranko »OTP BANKA D.D.«, trgovec je v opisu.
    if (info.kind === 'banka' && opis && !isBankFee(opis)) info.kind = 'kartica';
    const amount = (t.dobro ?? 0) - (t.breme ?? 0);
    const display = info.kind === 'kartica' || info.own ? (opis || 'Lasten prenos') : (info.name || opis);
    if (t.breme === null && t.dobro === null) warnings.push(`Transakcija ${i + 1} (${t.date}) nima zneska.`);
    if (t.breme !== null && t.dobro !== null) warnings.push(`Transakcija ${i + 1} (${t.date}) ima znesek v obeh stolpcih.`);
    if (t.notes.length) warnings.push(`Transakcija ${i + 1} (${t.date}): ${t.notes.join('; ')}.`);
    const base = t.txId || fnv1a([t.date, t.date2, amount, t.stanje, opis, t.payer.join('|')].join('#'));
    return {
      id: `${meta.iban || 'racun'}:${base}`,
      txId: t.txId,
      account: meta.iban,
      date: t.date,
      date2: t.date2 || t.date,
      month: (t.date || '').slice(0, 7),
      amount,
      breme: t.breme,
      dobro: t.dobro,
      stanje: t.stanje,
      kind: info.kind,
      name: info.name,
      cpIban: info.iban,
      phone: info.phone,
      ref: info.ref,
      purpose: info.purpose,
      own: info.own,
      opis,
      display: display || '(brez opisa)',
      payerRaw: t.payer,
      stmtNo: meta.stmtNo,
      order: i,
    };
  });

  // Kontrole: tekoče stanje po vrsticah in povzetek izpiska.
  const rowMismatches = [];
  let totals = { debit: 0, credit: 0, net: 0 };
  for (const t of transactions) {
    totals.debit += t.breme ?? 0;
    totals.credit += t.dobro ?? 0;
    totals.net += t.amount;
  }
  if (summary && transactions.length) {
    let bal = summary.opening;
    for (const t of transactions) {
      bal += t.amount;
      if (t.stanje !== null && bal !== t.stanje) {
        rowMismatches.push({ order: t.order, date: t.date, display: t.display, expected: bal, actual: t.stanje });
        bal = t.stanje;
      }
    }
    if (summary.opening + totals.net !== summary.closing) {
      errors.push(`Stanje se ne izide: začetno ${fmt(summary.opening)} + promet ${fmt(totals.net)} ≠ končno ${fmt(summary.closing)}.`);
    }
    if (totals.debit !== summary.debit) warnings.push(`Vsota bremenitev ${fmt(totals.debit)} se razlikuje od povzetka ${fmt(summary.debit)}.`);
    if (totals.credit !== summary.credit) warnings.push(`Vsota dobropisov ${fmt(totals.credit)} se razlikuje od povzetka ${fmt(summary.credit)}.`);
    if (rowMismatches.length) warnings.push(`Tekoče stanje se ne ujema v ${rowMismatches.length} vrsticah.`);
  }
  if (!meta.periodFrom && transactions.length) {
    const ms = [...new Set(transactions.map((t) => t.month))].filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)).sort();
    if (ms.length) {
      const [y, mo] = ms.at(-1).split('-').map(Number);
      meta.periodFrom = `${ms[0]}-01`;
      meta.periodTo = `${ms.at(-1)}-${pad(lastDayOf(y, mo))}`;
      meta.periodGuessed = true;
      warnings.push('Obdobje ni v glavi izpiska – ocenjeno iz datumov transakcij.');
    }
  }
  if (!meta.iban) warnings.push('Ne najdem številke računa (IBAN) v naslovu izpiska.');

  return { bank: 'OTP banka', meta, summary, totals, transactions, errors, warnings, rowMismatches, ok: errors.length === 0 };
}

function fmt(c) {
  const s = (Math.abs(c) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (c < 0 ? '-' : '') + s;
}
