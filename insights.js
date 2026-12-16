// insights.js – izračuni brez DOM-a: razdelitve, mesečni pregled, prejemniki, ponavljajoči stroški, izvoz za Claude.
import { nameKey, normText } from './categorize.js';

const ymToN = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return y * 12 + (m - 1);
};
const nToYm = (n) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
export const addMonths = (ym, k) => nToYm(ymToN(ym) + k);
export const monthDiff = (a, b) => ymToN(b) - ymToN(a);

// Deli transakcije: razdelitev med kategorije (splits) ali cela transakcija v eni kategoriji.
export function parts(t) {
  if (Array.isArray(t.splits) && t.splits.length) return t.splits.map((s) => ({ cat: s.cat || null, amount: s.amount }));
  return [{ cat: t.cat || null, amount: t.amount }];
}

// Prispevki po mesecih: upošteva razdelitev na več mesecev (spread) in delitev med kategorije.
export function contributions(t) {
  const n = t.spread > 1 ? Math.floor(t.spread) : 1;
  const out = [];
  for (const p of parts(t)) {
    const base = Math.trunc(p.amount / n);
    const rem = p.amount - base * n;
    for (let i = 0; i < n; i++) out.push({ month: addMonths(t.month, i), cat: p.cat, amount: base + (i === 0 ? rem : 0), t });
  }
  return out;
}

export function buildMonthIndex(txs) {
  const idx = new Map();
  for (const t of txs) {
    if (!t.month) continue;
    for (const c of contributions(t)) {
      if (!idx.has(c.month)) idx.set(c.month, []);
      idx.get(c.month).push(c);
    }
  }
  return idx;
}

export function monthStats(idx, ym, catMap) {
  const exp = new Map();
  const inc = new Map();
  const uncTx = new Set();
  let spread = false;
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (const c of idx.get(ym) || []) {
    const cat = catMap[c.cat];
    if (c.t.spread > 1) spread = true;
    if (cat?.type === 'prenos') continue;
    if (!cat) {
      if (c.t.month === ym) uncTx.add(c.t.id);
      if (c.amount < 0) add(exp, null, -c.amount);
      else add(inc, null, c.amount);
    } else if (cat.type === 'prihodek') add(inc, cat.id, c.amount);
    else add(exp, cat.id, -c.amount);
  }
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const sorted = (m) => [...m.entries()].map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  return { spend: sum(exp), income: sum(inc), exp: sorted(exp), inc: sorted(inc), unc: uncTx.size, spreadUsed: spread };
}

// ---------- prejemniki ----------
export function groupKey(t, aliases = {}) {
  const key = nameKey(t.display) || normText(t.display) || '?';
  const alias = aliases[key];
  return alias ? `ime:${normText(alias)}` : key;
}

export function displayName(t, aliases = {}) {
  const key = nameKey(t.display);
  return (key && aliases[key]) || t.display;
}

// Prejemniki z največ porabe. scope: funkcija, ki pove, ali transakcija spada v obdobje.
export function merchants(txs, { aliases = {}, catMap = {}, scope = () => true } = {}) {
  const g = new Map();
  for (const t of txs) {
    if (!scope(t) || t.own) continue;
    const ps = parts(t);
    if (ps.every((p) => catMap[p.cat]?.type === 'prenos')) continue;
    const k = groupKey(t, aliases);
    if (!g.has(k)) g.set(k, { gkey: k, name: displayName(t, aliases), keys: new Set(), count: 0, spend: 0, income: 0, last: null });
    const m = g.get(k);
    m.keys.add(nameKey(t.display));
    m.count++;
    if (t.amount < 0) m.spend -= t.amount;
    else m.income += t.amount;
    if (!m.last || t.date > m.last.date) m.last = t;
  }
  return [...g.values()].sort((a, b) => b.spend - a.spend || b.income - a.income);
}

// ---------- ponavljajoči stroški ----------
const FREQUENT_CATS = new Set(['hrana', 'gostinstvo', 'avto', 'gotovina', 'nakupi', 'kartice']);
const SIGNAL = /\b(TRAJNI|TRAJNIK|DIREKTN|DIREKTNA|OBREMENITEV|UPN|SEPA|NAROCNIN|CLANARIN|PRISPEVEK)/;

function cadenceLabel(g) {
  if (g === 1) return 'mesečno';
  if (g === 2) return 'vsaka 2 meseca';
  if (g === 3) return 'četrtletno';
  if (g === 6) return 'polletno';
  if (g >= 11 && g <= 13) return 'letno';
  return `vsakih ${g} mesecev`;
}

export function detectRecurring(txs, { catMap = {}, aliases = {}, latestMonth = null, hidden = [] } = {}) {
  const hide = new Set(hidden);
  const groups = new Map();
  for (const t of txs) {
    if (t.amount >= 0 || t.own || !t.month) continue;
    const cat = catMap[t.cat];
    if (cat?.type === 'prenos' || FREQUENT_CATS.has(t.cat)) continue;
    // Bančni stroški imajo istega prejemnika (banko), ločimo jih po opisu (vodenje računa, provizija …).
    const key = t.kind === 'banka' ? `${nameKey(t.display)}|${nameKey(t.opis)}` : nameKey(t.display);
    if (!key || key === '|') continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const latest = latestMonth || txs.map((t) => t.month).filter(Boolean).sort().at(-1);
  const out = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const ms = [...new Set(list.map((t) => t.month))].sort();
    if (ms.length < 2) continue;
    if (list.length / ms.length > 1.5) continue; // pogosti nakupi, ne naročnina
    const amounts = list.map((t) => -t.amount);
    const ratio = Math.max(...amounts) / Math.max(1, Math.min(...amounts));
    const signal = list.some((t) => t.kind === 'banka' || SIGNAL.test(normText(`${t.opis} ${t.purpose || ''}`)));
    if (!signal && ratio > 1.35) continue;
    const gaps = ms.slice(1).map((m, i) => monthDiff(ms[i], m)).sort((a, b) => a - b);
    const gap = Math.max(1, gaps[Math.floor(gaps.length / 2)]);
    const recent = amounts.slice(-3);
    const avg = Math.round(recent.reduce((a, b) => a + b, 0) / recent.length);
    const last = list.at(-1);
    const overdue = latest ? monthDiff(last.month, latest) > gap : false;
    out.push({
      key,
      name: last.kind === 'banka' && last.opis ? last.opis : displayName(last, aliases),
      cat: last.cat,
      count: list.length,
      months: ms.length,
      gap,
      cadence: cadenceLabel(gap),
      avg,
      monthly: Math.round(avg / gap),
      yearly: Math.round((avg / gap) * 12),
      lastDate: last.date,
      next: addMonths(last.month, gap),
      status: overdue ? 'ustavljeno' : 'aktivno',
      sure: list.length >= 3,
      hidden: hide.has(key),
      txIds: list.map((t) => t.id),
    });
  }
  return out.sort((a, b) => (a.status === b.status ? b.monthly - a.monthly : a.status === 'aktivno' ? -1 : 1));
}

// ---------- izvoz za razvrščanje s Claudom ----------
const COMPANY = /\b(D O O|D D|S P|D N O|K D|Z O O|GMBH|LTD|LIMITED|INC|LLC|S A|S A R L|SARL|SRL|SE|AG|BV|PLC|ZAVOD|DRUSTVO|OBCINA|UPRAVA|BANKA|ZAVAROVALNICA|AGENCIJA|SKLAD|UNIVERZA|FAKULTETA|SOLA|VRTEC|JAVNO|JAVNI|DRZAVN\w*|ELEKTRO\w*|KOMUNAL\w*|ENERGETIKA|TELEKOM|SLOVENIJA)\b/;

// Ali je nasprotna stranka verjetno fizična oseba (takih imen ne izvažamo).
export function isPerson(t) {
  if (t.kind === 'takojsnje') return true;
  if (t.kind === 'nakazilo' && !t.own) return !COMPANY.test(normText(t.name || t.display));
  return false;
}

export function claudeExport(txs, cats, { includeCategorized = false } = {}) {
  const g = new Map();
  let persons = 0;
  for (const t of txs) {
    if (t.own) continue;
    if (isPerson(t)) {
      if (!t.cat) persons++;
      continue;
    }
    const key = nameKey(t.display);
    if (!key) continue;
    const userSet = t.catSrc === 'rocno' || t.catSrc === 'pravilo' || (t.splits && t.splits.length);
    if (!includeCategorized && t.cat) continue;
    if (includeCategorized && userSet) continue;
    if (!g.has(key)) g.set(key, { kljuc: key, primer: t.display, opis: t.opis && t.opis !== t.display ? t.opis.slice(0, 80) : '', vrsta: t.kind, stevilo: 0, znesek: 0, trenutno: t.cat || null });
    const m = g.get(key);
    m.stevilo++;
    m.znesek += t.amount;
  }
  const prejemniki = [...g.values()].map((m) => ({ ...m, znesek: (m.znesek / 100).toFixed(2) })).sort((a, b) => a.kljuc.localeCompare(b.kljuc));
  return {
    payload: {
      format: 'poraba-prejemniki',
      version: 1,
      navodila: 'Za vsak prejemnik izberi najprimernejšo kategorijo iz seznama »kategorije« (uporabi njen id). Če ne veš, ga izpusti. Vrni samo JSON oblike {"format":"poraba-pravila","version":1,"pravila":[{"kljuc":"...","kategorija":"id"}]}. Ključe prepiši natančno.',
      kategorije: cats.map((c) => ({ id: c.id, ime: c.name, vrsta: c.type })),
      prejemniki,
    },
    count: prejemniki.length,
    persons,
  };
}

// Iz prilepljenega besedila (lahko z razlago ali ```json) izlušči pravila.
export function parseClaudeRules(text, cats) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('V besedilu ni JSON-a.');
  const data = JSON.parse(text.slice(start, end + 1));
  const list = Array.isArray(data.pravila) ? data.pravila : Array.isArray(data.rules) ? data.rules : null;
  if (!list) throw new Error('JSON nima seznama »pravila«.');
  const ids = new Set(cats.map((c) => c.id));
  const byName = new Map(cats.map((c) => [normText(c.name), c.id]));
  const ok = [];
  const skipped = [];
  for (const r of list) {
    const key = nameKey(r.kljuc || r.key || '');
    let cat = r.kategorija || r.category || '';
    if (!ids.has(cat)) cat = byName.get(normText(cat)) || '';
    if (key && cat) ok.push({ key, cat });
    else skipped.push(r);
  }
  return { rules: ok, skipped };
}
