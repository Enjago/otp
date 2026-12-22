// insights.js – izračuni brez DOM-a: razdelitve, mesečni pregled, prejemniki, ponavljajoči stroški, izvoz za Claude.
import { nameKey, normText } from './categorize.js';

const ymToN = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return y * 12 + (m - 1);
};
const nToYm = (n) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
export const addMonths = (ym, k) => nToYm(ymToN(ym) + k);
export const monthDiff = (a, b) => ymToN(b) - ymToN(a);

// Vrste kategorij, ki niso poraba: prenosi med računi in denar, ki ga daš na stran (varčevanje, investicije).
export const notSpend = (type) => type === 'prenos' || type === 'investicija';

// Deli transakcije: razdelitev med kategorije (splits) ali cela transakcija v eni kategoriji.
export function parts(t) {
  if (Array.isArray(t.splits) && t.splits.length) return t.splits.map((s) => ({ cat: s.cat || null, amount: s.amount }));
  return [{ cat: t.cat || null, amount: t.amount }];
}

// Prispevki po mesecih: upošteva razdelitev na več mesecev (spread) in delitev med kategorije.
// Vračilo (link) se šteje v mesec nakupa, ne v mesec, ko si dobil denar.
export const monthOf = (t) => t.link?.month || t.month;
export function contributions(t) {
  const sp = t.link ? t.link.spread : t.spread;
  const n = sp > 1 ? Math.floor(sp) : 1;
  const out = [];
  for (const p of parts(t)) {
    const base = Math.trunc(p.amount / n);
    const rem = p.amount - base * n;
    for (let i = 0; i < n; i++) out.push({ month: addMonths(monthOf(t), i), cat: p.cat, amount: base + (i === 0 ? rem : 0), t });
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
  const inv = new Map();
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
    else if (cat.type === 'investicija') add(inv, cat.id, -c.amount);
    else add(exp, cat.id, -c.amount);
  }
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const sorted = (m) => [...m.entries()].map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  return { spend: sum(exp), income: sum(inc), invest: sum(inv), exp: sorted(exp), inc: sorted(inc), inv: sorted(inv), unc: uncTx.size, spreadUsed: spread };
}

// ---------- prejemniki ----------
// Vračilo spada k prodajalcu nakupa (»pri BIG BANG si pustil nakup minus vrnjeno«).
const payee = (t) => t.link?.display || t.display;
export function groupKey(t, aliases = {}) {
  const key = nameKey(payee(t)) || normText(payee(t)) || '?';
  const alias = aliases[key];
  return alias ? `ime:${normText(alias)}` : key;
}

export function displayName(t, aliases = {}) {
  const key = nameKey(t.display);
  return (key && aliases[key]) || t.display;
}

export function payeeName(t, aliases = {}) {
  const key = nameKey(payee(t));
  return (key && aliases[key]) || payee(t);
}
export const netOut = (t) => 0 - t.amount - (t.back || 0); // tvoj del nakupa, ko odštejemo, kar so ti vrnili

// Prejemniki z največ porabe. scope: funkcija, ki pove, ali transakcija spada v obdobje.
export function merchants(txs, { aliases = {}, catMap = {}, scope = () => true } = {}) {
  const g = new Map();
  for (const t of txs) {
    if (!scope(t) || t.own) continue;
    const ps = parts(t);
    if (ps.every((p) => notSpend(catMap[p.cat]?.type))) continue;
    const k = groupKey(t, aliases);
    if (!g.has(k)) g.set(k, { gkey: k, name: payeeName(t, aliases), keys: new Set(), count: 0, spend: 0, income: 0, last: null });
    const m = g.get(k);
    if (t.link) {
      m.spend -= t.amount;
      continue;
    }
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

// Trenutni znesek naročnine: če je bila cena prej stalna in se je zdaj spremenila, velja nova cena;
// pri spremenljivih računih (elektrika …) je povprečje zadnjih treh boljša ocena.
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol * Math.max(a, b);
export function currentAmount(amounts) {
  const [c, b, a] = [amounts.at(-1), amounts.at(-2), amounts.at(-3)];
  if (b === undefined || near(b, c)) return c;
  if (a !== undefined && near(a, b, 0.005) && Math.abs(c - b) <= 0.5 * b) return c;
  const recent = amounts.slice(-3);
  return Math.round(recent.reduce((x, y) => x + y, 0) / recent.length);
}
function typicalDay(list) {
  const d = list.slice(-6).map((t) => Number(t.date.slice(8, 10))).sort((x, y) => x - y);
  return d[Math.floor((d.length - 1) / 2)];
}

export function detectRecurring(txs, { catMap = {}, aliases = {}, latestMonth = null, hidden = [] } = {}) {
  const hide = new Set(hidden);
  const groups = new Map();
  for (const t of txs) {
    if (t.amount >= 0 || t.own || !t.month) continue;
    const cat = catMap[t.cat];
    if (notSpend(cat?.type) || FREQUENT_CATS.has(t.cat)) continue;
    // Bančni stroški imajo istega prejemnika (banko), ločimo jih po opisu (vodenje računa, provizija …).
    // Prejemnike, ki si jih združil z istim imenom, obravnavamo kot enega.
    const own = nameKey(t.display);
    const key = t.kind === 'banka' ? `${own}|${nameKey(t.opis)}` : own && aliases[own] ? `ime:${normText(aliases[own])}` : own;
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
    const avg = currentAmount(amounts);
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
      hidden: hide.has(key) || list.some((t) => hide.has(nameKey(t.display))),
      day: typicalDay(list),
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
  const known = new Set(cats.map((c) => c.id));
  const g = new Map();
  let persons = 0;
  for (const t of txs) {
    if (t.own) continue;
    if (isPerson(t)) {
      if (!known.has(t.cat)) persons++;
      continue;
    }
    const key = nameKey(t.display);
    if (!key) continue;
    const userSet = t.catSrc === 'rocno' || t.catSrc === 'pravilo' || (t.splits && t.splits.length);
    if (!includeCategorized && (known.has(t.cat) || t.splits?.length)) continue;
    if (includeCategorized && userSet) continue;
    if (!g.has(key)) g.set(key, { kljuc: key, primer: t.display, opis: t.opis && t.opis !== t.display ? t.opis.slice(0, 80) : '', vrsta: t.kind, stevilo: 0, znesek: 0, trenutno: known.has(t.cat) ? t.cat : null });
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

// ---------- analiza obdobja (trendi) ----------
export const PERIODS = [
  ['3', '3 mes.'],
  ['6', '6 mes.'],
  ['12', '12 mes.'],
  ['24', '24 mes.'],
  ['60', '5 let'],
  ['letos', 'Letos'],
  ['lani', 'Lani'],
  ['vse', 'Vse'],
];

// Obdobja, ki jih je smiselno ponuditi: 24 mesecev in 5 let šele, ko podatki segajo dlje od krajšega obdobja.
export function usefulPeriods(dataMonths) {
  const span = dataMonths.length ? monthDiff(dataMonths[0], dataMonths.at(-1)) + 1 : 0;
  return PERIODS.filter(([k]) => (k === '24' ? span > 12 : k === '60' ? span > 24 : true));
}

// Meseci obdobja glede na zadnji mesec s podatki (izpiski zamujajo za koledarjem).
export function periodRange(dataMonths, preset) {
  if (!dataMonths.length) return [];
  const first = dataMonths[0];
  const last = dataMonths.at(-1);
  let from = first;
  let to = last;
  if (/^\d+$/.test(preset)) from = addMonths(last, -(Number(preset) - 1));
  else if (preset === 'letos') from = `${last.slice(0, 4)}-01`;
  else if (preset === 'lani') {
    const y = Number(last.slice(0, 4)) - 1;
    from = `${y}-01`;
    to = `${y}-12`;
  }
  if (from < first) from = first;
  if (to > last) to = last;
  const out = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

const avgOf = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

// Sprememba: zadnji 3 meseci proti prejšnjim 3 (ali zadnji mesec proti povprečju prej, če je podatkov manj).
export function changeOf(vals) {
  const v = vals.filter((x) => x !== null && x !== undefined);
  if (v.length < 2) return null;
  let recent;
  let prev;
  let label;
  if (v.length >= 6) {
    recent = avgOf(v.slice(-3));
    prev = avgOf(v.slice(-6, -3));
    label = 'zadnji 3 meseci proti prejšnjim 3';
  } else {
    recent = v.at(-1);
    prev = avgOf(v.slice(0, -1));
    label = v.length === 2 ? 'zadnji mesec proti prejšnjemu' : 'zadnji mesec proti povprečju prej';
  }
  if (recent < 0 || prev < 0) return null; // neto prilivi (vrnjeni Fliki): odstotek nima pomena
  if (prev <= 0) return recent > 0 ? { pct: null, recent, prev, diff: recent - prev, label, isNew: true } : null;
  const out = { pct: (recent - prev) / prev, recent, prev, diff: recent - prev, label };
  // En sam izjemen mesec ni trend: brez najbolj odstopajočega meseca mora sprememba ostati v isto smer.
  if (v.length >= 6 && Math.abs(out.pct) >= 0.2) {
    const mid = (a) => [...a].sort((x, y) => x - y)[1];
    const m = mid(v.slice(-6, -3));
    const p = m > 0 ? (mid(v.slice(-3)) - m) / m : 0;
    if (Math.sign(p) !== Math.sign(out.pct) || Math.abs(p) < 0.1) out.once = true;
  }
  return out;
}

export function periodAnalysis(idx, range, catMap, dataMonths) {
  const has = new Set(dataMonths);
  const months = range.map((m) => ({ m, has: has.has(m), ...monthStats(idx, m, catMap) }));
  const withData = months.filter((x) => x.has);
  const n = withData.length;
  const spend = withData.reduce((a, x) => a + x.spend, 0);
  const income = withData.reduce((a, x) => a + x.income, 0);
  const invest = withData.reduce((a, x) => a + x.invest, 0);
  const build = (key) => {
    const map = new Map();
    months.forEach((x, i) => {
      for (const e of x[key]) {
        if (!map.has(e.id)) map.set(e.id, new Array(months.length).fill(0));
        map.get(e.id)[i] += e.v;
      }
    });
    return [...map.entries()].map(([id, arr]) => {
      const series = arr.map((v, i) => (months[i].has ? v : null));
      const total = arr.reduce((a, b) => a + b, 0);
      let maxI = 0;
      arr.forEach((v, i) => { if (v > arr[maxI]) maxI = i; });
      return { id, total, avg: n ? Math.round(total / n) : 0, series, change: changeOf(series), maxMonth: months[maxI]?.m, maxValue: arr[maxI] };
    }).sort((a, b) => b.total - a.total);
  };
  return {
    months,
    n,
    spend,
    income,
    invest,
    net: income - spend,
    avgSpend: n ? Math.round(spend / n) : 0,
    avgIncome: n ? Math.round(income / n) : 0,
    avgNet: n ? Math.round((income - spend) / n) : 0,
    rate: income > 0 ? (income - spend) / income : null,
    categories: build('exp'),
    incomes: build('inc'),
  };
}

// Največji posamezni odlivi v obdobju (po datumu knjiženja, brez prenosov).
export function topTransactions(txs, range, catMap, limit = 10) {
  const inRange = new Set(range);
  return txs
    .filter((t) => inRange.has(t.month) && t.amount < 0 && !t.own && !parts(t).every((p) => notSpend(catMap[p.cat]?.type)))
    .filter((t) => netOut(t) > 0)
    .sort((a, b) => netOut(b) - netOut(a))
    .slice(0, limit);
}

// Prejemniki znotraj ene kategorije (upošteva delitve).
export function merchantsInCategory(txs, range, cat, aliases = {}) {
  const inRange = new Set(range);
  const g = new Map();
  for (const t of txs) {
    if (!inRange.has(monthOf(t))) continue;
    for (const p of parts(t)) {
      if ((p.cat || null) !== cat) continue;
      const k = groupKey(t, aliases);
      if (!g.has(k)) g.set(k, { gkey: k, name: payeeName(t, aliases), total: 0, count: 0 });
      const m = g.get(k);
      m.total -= p.amount;
      if (!t.link) m.count++;
    }
  }
  return [...g.values()].filter((m) => m.total > 0).sort((a, b) => b.total - a.total);
}

// Samodejne ugotovitve za obdobje. names: id -> ime kategorije; fmt: oblikovanje zneska; monthName: ime meseca.
export function periodInsights(pa, { names, fmt, monthName, recurringMonthly = 0, uncTx = 0 }) {
  const out = [];
  const pctTxt = (p) => `${Math.round(Math.abs(p) * 100)} %`;
  if (!pa.n) return out;
  const cats = pa.categories.filter((c) => c.id !== null);
  // Samo redne kategorije (vsaj polovica mesecev), da enkratni stroški ne delajo lažnih trendov.
  const regular = (c) => c.series.filter((v) => v > 0).length >= Math.max(2, Math.ceil(pa.n / 2));
  const changes = cats
    .filter((c) => pa.n >= 3 && regular(c) && c.change && c.change.pct !== null && !c.change.once && Math.abs(c.change.diff) >= 2000 && Math.abs(c.change.pct) >= 0.2)
    .sort((a, b) => b.change.diff - a.change.diff);
  for (const c of changes.filter((x) => x.change.diff > 0).slice(0, 2)) {
    out.push({ icon: '↑', tone: 'up', cat: c.id, text: `»${names(c.id)}« raste: ${fmt(Math.round(c.change.recent))} na mesec, prej ${fmt(Math.round(c.change.prev))} (+${pctTxt(c.change.pct)}, ${c.change.label}).` });
  }
  const down = changes.filter((x) => x.change.diff < 0).at(-1);
  if (down) out.push({ icon: '↓', tone: 'down', cat: down.id, text: `»${names(down.id)}« pada: ${fmt(Math.round(down.change.recent))} na mesec, prej ${fmt(Math.round(down.change.prev))} (−${pctTxt(down.change.pct)}).` });
  if (pa.n >= 2) {
    const withData = pa.months.filter((x) => x.has);
    const top = withData.reduce((a, b) => (b.spend > a.spend ? b : a));
    const topCat = top.exp.find((e) => e.id !== null);
    if (top.spend > pa.avgSpend * 1.15) {
      out.push({ icon: '€', tone: 'info', month: top.m, text: `Najdražji mesec je bil ${monthName(top.m)} (${fmt(top.spend)}, ${pctTxt((top.spend - pa.avgSpend) / Math.max(1, pa.avgSpend))} nad povprečjem)${topCat ? `, največ v kategoriji »${names(topCat.id)}«` : ''}.` });
    }
  }
  if (recurringMonthly > 0 && pa.avgSpend > 0) {
    out.push({ icon: '↻', tone: 'info', rec: true, text: `Ponavljajoči stroški so ${fmt(recurringMonthly)} na mesec, to je ${pctTxt(recurringMonthly / pa.avgSpend)} povprečne porabe.` });
  }
  const unc = pa.categories.find((c) => c.id === null);
  if (unc && pa.spend > 0 && unc.total / pa.spend > 0.1) {
    out.push({ icon: '!', tone: 'warn', unc: true, text: `${pctTxt(unc.total / pa.spend)} porabe (${uncTx} transakcij) je nerazvrščene – razvrsti jih za natančnejše trende.` });
  }
  if (pa.n < 3) out.push({ icon: 'i', tone: 'info', tip: true, text: 'Za trende uvozi starejše izpiske: v Bank@Net so v arhivu tudi pretekli meseci. Več mesecev = bolj zanesljive ugotovitve.' });
  return out;
}


// ---------- več računov ----------
const DAY = 86400000;
const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

// Lastni prenosi brez uporabnega IBAN-a: odliv na enem računu ima enak priliv na drugem (±3 dni).
// Vsak priliv pojasni samo EN odliv: dva enaka nakazila in en priliv pomenita en notranji prenos, drugi je šel drugam.
function pairTransfers(txs, accounts, flagged) {
  const byIban = new Set(flagged); // prenosi, ki jih je prepoznal že IBAN
  const byAmount = new Map();
  for (const t of txs) {
    if (!t.amount) continue;
    const k = Math.abs(t.amount);
    if (!byAmount.has(k)) byAmount.set(k, { outs: [], ins: [] });
    byAmount.get(k)[t.amount < 0 ? 'outs' : 'ins'].push(t);
  }
  const points = (x, y) => !!y.account && x.cpIban === y.account;
  const open = (x) => !byIban.has(x) && (x.own || x.kind === 'takojsnje');
  const counter = (x, y) => x.own || byIban.has(x) || points(x, y);
  const pairs = [];
  for (const { outs, ins } of byAmount.values()) {
    for (const t of outs) {
      for (const o of ins) {
        if (o.account === t.account) continue;
        const days = dayDiff(o.date, t.date);
        if (!(days <= 3)) continue;
        const both = byIban.has(t) && byIban.has(o); // že prepoznan par samo »porabimo«
        if (!both && !(open(t) && counter(o, t)) && !(open(o) && counter(t, o))) continue;
        let score = -days;
        for (const [x, y] of [[t, o], [o, t]]) {
          if (points(x, y)) score += 50;
          else if (x.cpIban) score -= accounts.has(x.cpIban) ? 50 : 5;
          if (x.own) score += 10;
          if (x.kind === 'takojsnje') score -= 4;
        }
        pairs.push({ t, o, score });
      }
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.t.date.localeCompare(b.t.date));
  const used = new Set();
  for (const { t, o } of pairs) {
    if (used.has(t) || used.has(o)) continue;
    used.add(t).add(o);
    flagged.add(t).add(o);
  }
}

// Označi prenose med lastnimi UVOŽENIMI računi (t.internal), da se ne štejejo dvakrat.
// 1) IBAN nasprotne stranke je eden od uvoženih računov; 2) lasten prenos z enakim nasprotnim zneskom na drugem računu (±3 dni).
// batches: uvoženi izpiski ({ account, periodFrom, periodTo }). Prenos na drug račun je »notranji« samo,
// če je izpisek ciljnega računa za tisti čas uvožen – sicer bi nakupi z njim manjkali in prenos mora šteti.
export function markInternal(txs, batches = null) {
  const accounts = new Set(txs.map((t) => t.account).filter(Boolean));
  const changed = [];
  const coverage = new Map();
  if (batches && batches.length) {
    for (const b of batches) {
      if (!b.account || !b.periodFrom) continue;
      if (!coverage.has(b.account)) coverage.set(b.account, []);
      coverage.get(b.account).push([Date.parse(b.periodFrom) - 5 * DAY, Date.parse(b.periodTo) + DAY]);
    }
  } else {
    for (const t of txs) {
      if (!t.account || !t.month) continue;
      if (!coverage.has(t.account)) coverage.set(t.account, []);
      const from = Date.parse(`${t.month}-01`);
      coverage.get(t.account).push([from - 5 * DAY, from + 32 * DAY]);
    }
  }
  const covered = (account, date) => (coverage.get(account) || []).some(([f, to]) => { const d = Date.parse(date); return d >= f && d <= to; });
  const set = (t, v) => {
    if (!!t.internal !== v) {
      if (v) t.internal = true;
      else delete t.internal;
      changed.push(t);
    }
  };
  const flagged = new Set();
  if (accounts.size > 1) {
    for (const t of txs) if (t.kind !== 'banka' && t.cpIban && t.cpIban !== t.account && accounts.has(t.cpIban) && covered(t.cpIban, t.date) && covered(t.account, t.date)) flagged.add(t);
    pairTransfers(txs, accounts, flagged);
  }
  for (const t of txs) set(t, flagged.has(t));
  return changed;
}

// Lastni računi, na katere nakazuješ, a njihovih izpiskov še nisi uvozil.
// catMap: kar je označeno kot varčevanje/investicija, je že pojasnjeno in se ne ponuja za uvoz.
export function ownTargets(txs, catMap = {}) {
  const g = new Map();
  let flik = { count: 0, total: 0, last: '' };
  for (const t of txs) {
    if (!t.own || t.internal || t.amount >= 0 || catMap[t.cat]?.type === 'investicija') continue;
    if (t.cpIban) {
      if (!g.has(t.cpIban)) g.set(t.cpIban, { iban: t.cpIban, count: 0, total: 0, last: '', label: t.opis || '' });
      const m = g.get(t.cpIban);
      m.count++;
      m.total -= t.amount;
      if (t.date > m.last) m.last = t.date;
    } else if (!t.cpIban && t.kind === 'takojsnje') {
      flik.count++;
      flik.total -= t.amount;
      if (t.date > flik.last) flik.last = t.date;
    }
  }
  return { accounts: [...g.values()].sort((a, b) => b.total - a.total), flik };
}

// Skupine za hitro razvrščanje: transakcije, ki ustrezajo filtru, združene po prejemniku.
export function quickGroups(txs, filter, aliases = {}) {
  const g = new Map();
  for (const t of txs) {
    if (!filter(t)) continue;
    const k = groupKey(t, aliases);
    if (!g.has(k)) g.set(k, { gkey: k, name: displayName(t, aliases), key: nameKey(t.display), person: isPerson(t), txs: [], out: 0, inn: 0 });
    const m = g.get(k);
    m.txs.push(t);
    if (t.amount < 0) m.out -= t.amount;
    else m.inn += t.amount;
  }
  return [...g.values()]
    .map((m) => ({ ...m, txs: m.txs.sort((a, b) => b.date.localeCompare(a.date)) }))
    .sort((a, b) => (b.out + b.inn) - (a.out + a.inn));
}

// ---------- manjkajoči izpiski ----------
const validYm = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '');

// Za vsak uvožen račun: kateri meseci nimajo izpiska. Pokritost iz obdobij izpiskov (ali mesecev njihovih transakcij),
// začetek je prvi pokrit mesec ali prvi mesec, ko je drug uvožen račun nakazal na ta račun; konec je prejšnji mesec
// (izpisek za tekoči mesec še ni na voljo) ali zadnji pokrit mesec. today: Date ali 'YYYY-MM-DD'.
export function missingMonths(batches, txs, today = new Date()) {
  const todayYm = typeof today === 'string' ? today.slice(0, 7) : `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const prevYm = addMonths(todayYm, -1);
  const byAcc = new Map();
  for (const b of batches) {
    if (!b.account) continue;
    if (!byAcc.has(b.account)) byAcc.set(b.account, new Set());
    const set = byAcc.get(b.account);
    const f = (b.periodFrom || '').slice(0, 7);
    const t = (b.periodTo || '').slice(0, 7);
    if (validYm(f) && validYm(t) && f <= t) {
      for (let m = f, n = 0; m <= t && n < 600; m = addMonths(m, 1), n++) set.add(m);
    } else {
      for (const x of txs) if (x.batch === b.id && validYm(x.month)) set.add(x.month);
    }
  }
  const out = [];
  for (const [account, set] of byAcc) {
    const covered = [...set].sort();
    if (!covered.length) continue;
    let from = covered[0];
    for (const x of txs) {
      if (x.account && x.account !== account && x.cpIban === account && x.amount < 0 && validYm(x.month) && x.month < from) from = x.month;
    }
    const to = prevYm > covered.at(-1) ? prevYm : covered.at(-1);
    const missing = [];
    for (let m = from, n = 0; m <= to && n < 600; m = addMonths(m, 1), n++) if (!set.has(m)) missing.push(m);
    out.push({ account, from, to, covered, missing });
  }
  return out;
}
