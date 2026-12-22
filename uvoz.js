// uvoz.js – čista logika uvoza brez DOM-a: izpisek iz odložišča (base64), preverjanje IBAN-a,
// prepoznavanje že uvoženih transakcij, analiza več izpiskov naenkrat in popravek starih kartičnih vrstic.
import { isBankFee } from './parser.js';
import { markInternal } from './insights.js';
import { allRules, applyRules } from './categorize.js';

export const MAX_B64 = 40000000;

// Besedilo iz odložišča (bližnjica »Kodiraj z Base64«) → bajti PDF-ja. Napake so v slovenščini.
export function decodePdfBase64(text) {
  let s = String(text ?? '').trim();
  if (!s) throw new Error('Odložišče je prazno.');
  s = s.replace(/^data:[^,]*,/i, '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!s) throw new Error('Odložišče je prazno.');
  if (s.length > MAX_B64) throw new Error('V odložišču ni izpiska.');
  s = s.replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]+$/.test(s) || s.length % 4 === 1) throw new Error('V odložišču ni izpiska.');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  let bin;
  try {
    bin = atob(s);
  } catch {
    throw new Error('V odložišču ni izpiska.');
  }
  if (!bin.slice(0, 1024).includes('%PDF-')) throw new Error('Podatki v odložišču niso PDF.');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export const normIban = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();

// IBAN s kontrolno vsoto mod 97.
export function isIban(s) {
  const v = normIban(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  let rem = 0;
  for (const ch of v.slice(4) + v.slice(0, 4)) {
    const n = parseInt(ch, 36);
    rem = n > 9 ? (rem * 100 + n) % 97 : (rem * 10 + n) % 97;
  }
  return rem === 1;
}

// ID transakcije je »račun:osnova«; osnova je ID banke ali zgoščena vsebina vrstice.
export function baseOf(id) {
  const s = String(id || '');
  const i = s.indexOf(':');
  return i < 0 ? s : s.slice(i + 1);
}

// Kazalo že uvoženih transakcij. Račun ostane v ključu, da obe strani lastnega prenosa z enakim ID-jem banke preživita.
// Za stare vrstice brez računa (izpiski kartice pred 2.5) primerjamo osnovo, datum in znesek.
export function dupIndex(txs) {
  const idx = { id: new Map(), acc: new Set(), legacy: new Set(), legacyBase: new Set() };
  addToIndex(idx, txs);
  return idx;
}

// existing=false: transakcije prejšnjih datotek v isti izbiri (niso »stare vrstice brez računa«).
export function addToIndex(idx, txs, existing = true) {
  for (const t of txs) {
    const base = baseOf(t.id);
    const legacy = existing && !t.account;
    idx.id.set(t.id, legacy ? 'brez-racuna' : 'id');
    if (t.account) idx.acc.add(`${t.account}|${base}`);
    else if (legacy) {
      idx.legacy.add(`${base}|${t.date}|${t.amount}`);
      idx.legacyBase.add(base);
    }
  }
  return idx;
}

// Vrne razlog, zakaj je transakcija že uvožena ('id', 'racun', 'brez-racuna'), ali null.
export function dupKind(t, acc, idx) {
  const base = baseOf(t.id);
  if (idx.id.has(t.id)) return idx.id.get(t.id);
  if (acc && idx.acc.has(`${acc}|${base}`)) return 'racun';
  if (idx.legacy.has(`${base}|${t.date}|${t.amount}`)) return 'brez-racuna';
  if (!acc && idx.legacyBase.has(base)) return 'brez-racuna';
  return null;
}

export const isDup = (t, acc, idx) => dupKind(t, acc, idx) !== null;

// Vrstice z istim ID-jem banke (»123« in »123#2«): do 3.0 je v shrambi ostala samo zadnja, shranjena kot »123«.
// Ob ponovnem uvozu jo prepoznamo po znesku in stanju, da se manjkajoča vrstica doda, obstoječa pa ne podvoji.
function alignTwins(rows, byId) {
  for (const t of rows) {
    const id = String(t.id);
    const m = /^(.*)#(\d+)$/.exec(id);
    if (!m || byId.has(id)) continue;
    const stored = byId.get(m[1]);
    const first = rows.find((x) => x.id === m[1]);
    const same = (x) => stored.amount === x.amount && (stored.stanje ?? null) === (x.stanje ?? null) && stored.date === x.date;
    if (stored && first && !same(first) && same(t)) {
      first.id = id;
      t.id = m[1];
    }
  }
}

const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const validMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '');

// Obdobje iz datumov transakcij (prvi dan najstarejšega do zadnjega dne najnovejšega meseca).
export function periodFromTx(txs) {
  const ms = [...new Set(txs.map((t) => t.month || (t.date || '').slice(0, 7)))].filter(validMonth).sort();
  if (!ms.length) return null;
  return { periodFrom: `${ms[0]}-01`, periodTo: lastDay(ms.at(-1)) };
}

// Analiza izbranih izpiskov (brez ponovnega branja PDF-jev, zato jo lahko poženemo znova, ko uporabnik izbere račun).
// items: [{ name, res } | { name, error }]; orphanAcc: račun za izpiske brez IBAN-a; tx, batches, rules: obstoječi podatki.
export function analyzeImport({ items, orphanAcc = '', tx = [], batches = [], rules = [] }) {
  const idx = dupIndex(tx);
  const byId = new Map(tx.map((t) => [t.id, t]));
  const out = [];
  const freshAll = [];
  const pseudo = [];
  const owner = new Map();
  items.forEach((it, i) => {
    if (it.error || !it.res) {
      out.push({ i, name: it.name, error: it.error || 'Neznana napaka.', fresh: [], dup: 0, legacyDup: 0, overlap: [] });
      return;
    }
    const res = it.res;
    const iban = res.meta.iban || '';
    const acc = iban || orphanAcc || '';
    const copies = res.transactions.map((t) => {
      const c = { ...t };
      if (!iban && acc) {
        c.account = acc;
        c.id = `${acc}:${baseOf(t.id)}`;
      }
      return c;
    });
    alignTwins(copies, byId);
    const fresh = [];
    let dup = 0;
    let legacyDup = 0;
    for (const t of copies) {
      const k = dupKind(t, acc, idx);
      if (!k) fresh.push(t);
      else {
        dup++;
        if (k === 'brez-racuna') legacyDup++;
      }
    }
    addToIndex(idx, fresh, false); // tudi kasnejši izpiski v isti izbiri vidijo te transakcije
    const { periodFrom: pf, periodTo: pt } = res.meta;
    const overlap = acc && pf ? batches.filter((b) => b.account === acc && b.periodFrom && b.periodFrom <= pt && pf <= b.periodTo) : [];
    const importable = res.ok && fresh.length > 0 && !!acc;
    if (importable) {
      for (const t of fresh) owner.set(t.id, i);
      freshAll.push(...fresh);
      if (pf) pseudo.push({ account: acc, periodFrom: pf, periodTo: pt });
    }
    out.push({
      i, name: it.name, res, acc, needsAcc: !iban, fresh, dup, legacyDup, overlap, importable,
      newAccount: !!acc && !batches.some((b) => b.account === acc),
      autoCat: 0, internalNew: 0,
    });
  });
  // Simulacija: kaj bo po uvozu prenos med računi in kaj se razvrsti samodejno.
  const wasInternal = new Set(tx.filter((t) => t.internal).map((t) => t.id));
  const sim = [...tx.map((t) => ({ ...t })), ...freshAll.map((t) => ({ ...t }))];
  markInternal(sim, [...batches, ...pseudo]);
  applyRules(sim, allRules(rules));
  let internalNew = 0;
  for (const t of sim) {
    const o = owner.get(t.id);
    if (o !== undefined) {
      const a = out.find((x) => x.i === o);
      if (t.cat) a.autoCat++;
      if (t.internal) a.internalNew++;
    }
    if (t.internal && (o !== undefined || !wasInternal.has(t.id))) internalNew++;
  }
  return {
    items: out,
    internalNew,
    totalFresh: freshAll.length,
    importable: out.filter((a) => a.importable),
    needsAcc: out.some((a) => a.needsAcc && a.res?.ok && (a.fresh.length > 0 || !!a.acc)),
  };
}

// Enkratni popravek (dataVersion 3): nakupi s kartico, ki jih banka knjiži prek »OTP BANKA D.D.«, niso bančni stroški.
// Izvirnik ostane v origKind/origDisplay; ID-ji in računi se ne spreminjajo. Vrne spremenjene transakcije.
export function fixCardRows(txs) {
  const changed = [];
  for (const t of txs) {
    const opis = (t.opis || '').trim();
    if (t.kind !== 'banka' || !/OTP BANKA/i.test(t.name || '') || !opis || isBankFee(opis)) continue;
    if (t.origKind === undefined) t.origKind = t.kind;
    if (t.origDisplay === undefined) t.origDisplay = t.display;
    t.kind = 'kartica';
    t.display = opis;
    changed.push(t);
  }
  return changed;
}
