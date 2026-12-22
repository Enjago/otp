// uvidi.js – izračuni brez DOM-a: zakaj mesec odstopa, stanje na računih, na kaj je treba pogledati, prihajajoča plačila,
// predlogi kategorij, preverjanje podatkov z izpiski, iskanje. Zneski so v centih.
import { groupKey, displayName, payeeName, netOut, addMonths, monthDiff, parts, notSpend, monthStats, isPerson } from './insights.js';
import { nameKey, normText } from './categorize.js';
import { periodFromTx } from './uvoz.js';

const DAY = 86400000;
const dayNo = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const daysIn = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const median = (a) => {
  const v = [...a].sort((x, y) => x - y);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

// Poraba enega prispevka z isto logiko kot mesečni pregled: { cat, v } ali null, če ni poraba.
function expense(c, catMap) {
  const cat = catMap[c.cat];
  if (!cat) return c.amount < 0 ? { cat: null, v: -c.amount } : null;
  if (notSpend(cat.type) || cat.type === 'prihodek') return null;
  return { cat: cat.id, v: -c.amount };
}

// ---------- zakaj je mesec dražji ali cenejši ----------
// Primerja mesec s povprečjem prejšnjih (prev) in razliko razdeli po kategorijah. Vrstice in »ostalo« se seštejejo v celotno razliko.
export function drivers(idx, ym, prev, catMap, { aliases = {}, limit = 5, floor = 1000 } = {}) {
  const n = prev.length;
  if (!n) return null;
  const cats = new Map();
  const add = (m, field) => {
    for (const c of idx.get(m) || []) {
      const e = expense(c, catMap);
      if (!e || !e.v) continue;
      if (!cats.has(e.cat)) cats.set(e.cat, { cat: e.cat, cur: 0, base: 0, who: new Map() });
      const row = cats.get(e.cat);
      row[field] += e.v;
      const k = groupKey(c.t, aliases);
      if (!row.who.has(k)) row.who.set(k, { gkey: k, name: payeeName(c.t, aliases), cur: 0, base: 0 });
      row.who.get(k)[field] += e.v;
    }
  };
  add(ym, 'cur');
  for (const m of prev) add(m, 'base');
  const all = [...cats.values()].map((r) => {
    const avg = Math.round(r.base / n);
    const diff = r.cur - avg;
    const who = [...r.who.values()].map((w) => ({ ...w, avg: Math.round(w.base / n), diff: w.cur - Math.round(w.base / n) }))
      .sort((a, b) => (diff >= 0 ? b.diff - a.diff : a.diff - b.diff))[0];
    return { cat: r.cat, cur: r.cur, avg, diff, who: who && Math.sign(who.diff) === Math.sign(diff) ? who : null };
  });
  const total = sum(all.map((r) => r.cur));
  const avg = Math.round(sum([...cats.values()].map((r) => r.base)) / n);
  const rows = all.filter((r) => Math.abs(r.diff) >= Math.max(floor, avg * 0.01))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, limit).sort((a, b) => b.diff - a.diff);
  const diff = total - avg;
  return { n, total, avg, diff, rows, rest: diff - sum(rows.map((r) => r.diff)) };
}

// ---------- stanje na računih ----------
// Dnevno stanje po računih iz tekočega stanja v izpiskih. Dnevi brez izpiska nimajo vrednosti (črta se prekine).
export function balances(txs, batches) {
  const byAcc = new Map();
  const byBatch = new Map();
  for (const t of txs) {
    if (!byBatch.has(t.batch)) byBatch.set(t.batch, []);
    byBatch.get(t.batch).push(t);
  }
  for (const b of batches) {
    if (!b.account) continue;
    const list = byBatch.get(b.id) || [];
    const per = b.periodFrom ? b : periodFromTx(list);
    if (!per || !isDate(per.periodFrom) || !isDate(per.periodTo)) continue;
    if (!byAcc.has(b.account)) byAcc.set(b.account, []);
    byAcc.get(b.account).push({ b, list, from: dayNo(per.periodFrom), to: dayNo(per.periodTo) });
  }
  const out = new Map();
  for (const [account, items] of byAcc) {
    items.sort((x, y) => x.from - y.from || x.to - y.to);
    const eod = new Map(); // dan -> stanje po zadnji transakciji dneva
    for (const it of items) {
      let run = Number.isFinite(it.b.opening) ? it.b.opening : null;
      for (const t of [...it.list].sort((x, y) => x.order - y.order)) {
        run = Number.isFinite(t.stanje) ? t.stanje : run === null ? null : run + t.amount;
        if (run !== null && isDate(t.date)) eod.set(dayNo(t.date), run);
      }
    }
    const days = new Map();
    for (const it of items) {
      let cur = days.get(it.from - 1) ?? (Number.isFinite(it.b.opening) ? it.b.opening : null);
      if (Number.isFinite(it.b.opening) && !days.has(it.from)) cur = it.b.opening;
      for (let d = it.from; d <= it.to; d++) {
        if (eod.has(d)) cur = eod.get(d);
        if (cur !== null) days.set(d, cur);
      }
      if (Number.isFinite(it.b.closing)) days.set(it.to, it.b.closing);
    }
    if (days.size) out.set(account, { account, days, from: Math.min(...days.keys()), to: Math.max(...days.keys()) });
  }
  return out;
}

// Vrsta za graf: [{ date, v|null }] v obdobju mesecev. Skupno stanje je znano samo za dneve, ko imajo izpisek vsi izbrani računi.
export function balanceLine(bal, accounts, months) {
  const accs = accounts.map((a) => bal.get(a)).filter(Boolean);
  if (!accs.length || accs.length < accounts.length || !months.length) return [];
  const from = dayNo(`${months[0]}-01`);
  const to = dayNo(`${months.at(-1)}-${String(daysIn(months.at(-1))).padStart(2, '0')}`);
  const out = [];
  for (let d = from; d <= to; d++) {
    const vals = accs.map((a) => a.days.get(d));
    out.push({ date: isoOf(d), v: vals.some((v) => v === undefined) ? null : sum(vals) });
  }
  while (out.length && out[0].v === null) out.shift();
  while (out.length && out.at(-1).v === null) out.pop();
  return out;
}

// Stanje ob koncu meseca (zadnji dan, ki ga izpisek pokriva).
export function monthEnd(bal, ym) {
  const per = [];
  const missing = [];
  for (const a of bal.values()) {
    const last = dayNo(`${ym}-${String(daysIn(ym)).padStart(2, '0')}`);
    let d = last;
    while (d > last - 31 && !a.days.has(d)) d--;
    if (a.days.has(d) && isoOf(d).startsWith(ym)) per.push({ account: a.account, date: isoOf(d), v: a.days.get(d) });
    else missing.push(a.account);
  }
  if (!per.length) return null;
  return { sum: sum(per.map((x) => x.v)), date: per.map((x) => x.date).sort().at(-1), per, missing };
}

// ---------- preverjanje podatkov ----------
// Shranjene transakcije vsakega izpiska primerja z začetnim in končnim stanjem banke, izpiske istega računa pa med sabo.
export function integrity(txs, batches) {
  const byBatch = new Map();
  const byAcc = new Map();
  for (const t of txs) {
    if (!byBatch.has(t.batch)) byBatch.set(t.batch, []);
    byBatch.get(t.batch).push(t);
    if (!byAcc.has(t.account)) byAcc.set(t.account, []);
    byAcc.get(t.account).push(t);
  }
  const problems = [];
  let ok = 0;
  let unknown = 0;
  const accs = new Map();
  for (const b of batches) {
    const list = byBatch.get(b.id) || [];
    if (b.account) {
      if (!accs.has(b.account)) accs.set(b.account, []);
      accs.get(b.account).push(b);
    }
    if (!Number.isFinite(b.opening) || !Number.isFinite(b.closing)) {
      unknown++;
      continue;
    }
    const want = b.closing - b.opening;
    const got = sum(list.map((t) => t.amount));
    if (got === want && (b.skipped || list.length === b.count)) {
      ok++;
      continue;
    }
    // Del izpiska je bil uvožen že prej (prekrivanje) ali kasneje dopolnjen: velja seštevek vseh transakcij računa v obdobju.
    const inPeriod = b.account && b.periodFrom ? (byAcc.get(b.account) || []).filter((t) => t.date >= b.periodFrom && t.date <= b.periodTo) : null;
    if (inPeriod && sum(inPeriod.map((t) => t.amount)) === want) {
      ok++;
      continue;
    }
    if (b.skipped) {
      unknown++;
      continue;
    }
    problems.push({ type: 'vsota', batch: b, account: b.account, diff: got - want, lost: Math.max(0, (b.count || 0) - list.length) });
  }
  for (const [account, list] of accs) {
    const s = list.filter((b) => b.periodFrom && !b.periodGuessed && Number.isFinite(b.opening) && Number.isFinite(b.closing)).sort((x, y) => x.periodFrom.localeCompare(y.periodFrom));
    for (let i = 1; i < s.length; i++) {
      if (dayNo(s[i - 1].periodTo) + 1 === dayNo(s[i].periodFrom) && s[i - 1].closing !== s[i].opening) {
        problems.push({ type: 'veriga', account, prev: s[i - 1], batch: s[i], diff: s[i].opening - s[i - 1].closing });
      }
    }
  }
  return { n: batches.length, ok, unknown, problems };
}

// ---------- na kaj poglej ----------
// Opozorila za izbrani mesec. Vsako ima stalen id, da ga lahko uporabnik potrdi in se ne prikaže več.
export function alerts(txs, ym, { catMap = {}, aliases = {}, recurring = [], done = [] } = {}) {
  const seen = new Set(done);
  const out = [];
  const byKey = new Map();
  for (const t of txs) {
    // Plačila osebam (Flik) izpustimo: enaki ali večji zneski prijateljem niso znak napake.
    if (!isDate(t.date) || t.own || t.internal || t.kind === 'banka' || t.kind === 'takojsnje' || notSpend(catMap[t.cat]?.type)) continue;
    const k = groupKey(t, aliases);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(t);
  }
  for (const [gkey, all] of byKey) {
    if (!all.some((t) => t.month === ym)) continue;
    const list = all.filter((t) => t.amount < 0).sort((a, b) => a.date.localeCompare(b.date) || (a.order ?? 0) - (b.order ?? 0));
    const name = displayName(all.at(-1), aliases);
    // 1) morda dvakrat zaračunano: isti prejemnik, račun in znesek v dveh dneh; redni enaki zneski (parkirnina, kava) ne štejejo
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]];
      if (b.month !== ym || b.amount !== a.amount || b.account !== a.account || -b.amount < 1000) continue;
      if (dayNo(b.date) - dayNo(a.date) > 1 || b.cat === 'gotovina') continue;
      if (list.filter((t) => t.amount === b.amount).length > 2) continue;
      if (all.some((t) => t.amount === -b.amount && t.date >= a.date)) continue; // že vrnjeno
      out.push({ id: `dvojno:${b.id}`, type: 'dvojno', gkey, name, amount: -b.amount, t: b, other: a, weight: 3e6 - b.amount });
    }
    // 2) nenavadno velik znesek za tega prejemnika
    for (const t of list) {
      if (t.month !== ym || t.spread > 1) continue;
      const before = list.filter((x) => x.date < t.date).map((x) => -x.amount);
      if (before.length < 4) continue;
      const med = median(before);
      if (netOut(t) >= 3 * med && netOut(t) >= med + 5000 && netOut(t) > Math.max(...before)) out.push({ id: `velik:${t.id}`, type: 'velik', gkey, name, amount: netOut(t), usual: Math.round(med), t, weight: 1e6 - t.amount });
    }
  }
  const byId = new Map(txs.map((t) => [t.id, t]));
  const first = txs.map((t) => t.month).filter(Boolean).sort()[0];
  for (const r of recurring) {
    if (r.hidden) continue;
    const list = r.txIds.map((id) => byId.get(id)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
    // 3) naročnina se je podražila: prej dvakrat ista cena, zdaj višja
    for (let i = 2; i < list.length; i++) {
      const [x, y, z] = [list[i - 2], list[i - 1], list[i]].map((t) => -t.amount);
      if (list[i].month === ym && Math.abs(x - y) <= 0.005 * y && z >= y + 30 && z >= y * 1.02 && z <= y * 1.5) {
        out.push({ id: `cena:${list[i].id}`, type: 'cena', key: r.key, name: r.name, amount: z, was: y, yearly: Math.round(((z - y) * 12) / r.gap), t: list[i], weight: 2e6 + z - y });
      }
    }
    // 4) nov ponavljajoči strošek: drugo plačilo je ta mesec, prvo pa vsaj 2 meseca po začetku podatkov
    if (list.length >= 2 && list[1].month === ym && r.gap <= 2 && monthDiff(first, list[0].month) >= 2 && Math.abs(list[0].amount - list[1].amount) <= 0.02 * Math.abs(list[1].amount)) {
      out.push({ id: `novo:${r.key}`, type: 'novo', key: r.key, name: r.name, amount: -list[1].amount, yearly: Math.round((-list[1].amount * 12) / r.gap), t: list[1], weight: 1.5e6 - list[1].amount });
    }
  }
  return out.filter((a) => !seen.has(a.id)).sort((a, b) => b.weight - a.weight);
}

// ---------- kje je to, kar ostane ----------
// »Ostane« (prihodki − poraba) razdeli na: spremembo stanja na uvoženih računih, denar na stran in druge tvoje račune.
// Vsota delov je vedno enaka »ostane«; kar razlikuje, je plačano ali vrnjeno v drugem mesecu (razdelitve, vračila).
export function whereLeft(txs, idx, months, catMap) {
  const inRange = new Set(months);
  const out = { income: 0, spend: 0, left: 0, account: 0, aside: 0, others: [], misc: 0, timing: 0 };
  for (const m of months) {
    const st = monthStats(idx, m, catMap);
    out.income += st.income;
    out.spend += st.spend;
  }
  out.left = out.income - out.spend;
  const others = new Map();
  for (const t of txs) {
    if (!inRange.has(t.month)) continue;
    out.account += t.amount;
    for (const p of parts(t)) {
      const type = catMap[p.cat]?.type;
      if (type === 'investicija') out.aside -= p.amount;
      else if (type === 'prenos') {
        const key = !t.internal && t.own ? ownKey(t) : null;
        if (!key) out.misc -= p.amount;
        else others.set(key, (others.get(key) || 0) - p.amount);
      }
    }
  }
  out.others = [...others].filter(([, v]) => v).map(([key, v]) => ({ key, v })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  out.timing = out.left - out.account - out.aside - out.misc - sum(out.others.map((x) => x.v));
  return out;
}

// Ključ tvojega drugega računa: IBAN, pri Fliku samemu sebi telefonska številka.
export const ownKey = (t) => t.cpIban || (t.kind === 'takojsnje' ? t.phone || 'flik' : null);

// Tvoji računi, kamor pošiljaš denar in za katere še ne vemo, ali tam varčuješ ali porabljaš.
export function ownOpen(txs, catMap, done = []) {
  const seen = new Set(done);
  const g = new Map();
  for (const t of txs) {
    if (!t.own || t.internal || t.manualCat || t.refundOf || catMap[t.cat]?.type !== 'prenos') continue;
    const key = ownKey(t);
    if (!key || seen.has(`racun:${key}`)) continue;
    if (!g.has(key)) g.set(key, { key, flik: !t.cpIban, label: t.cpIban ? t.opis || '' : '', out: 0, back: 0, n: 0, last: '' });
    const m = g.get(key);
    m.n++;
    if (t.amount < 0) m.out -= t.amount;
    else m.back += t.amount;
    if (t.date > m.last) m.last = t.date;
  }
  return [...g.values()].filter((m) => m.out > 0).sort((a, b) => b.out - a.out);
}

// ---------- vračila ----------
const NOT_BACK = /\b(D O O|D D|S P|OBCINA|BANKA|ZAVAROVALNICA|FURS|REPUBLIKA|ZPIZ|ZAVOD|SKLAD)\b/;
// Prilivi od ljudi v mesecu, za katere še ne vemo, ali vračajo kakšen nakup.
export function refundsOpen(txs, ym, { done = [], min = 1000 } = {}) {
  const seen = new Set(done);
  return txs.filter((t) => t.month === ym && t.amount >= min && !t.own && !t.internal && !t.refundOf && !t.manualCat && !t.splits?.length && !seen.has(`vracilo:${t.id}`)
    && (isPerson(t) || t.kind === 'drugo') && !NOT_BACK.test(normText(t.name || t.display)) && (!t.cat || t.cat === 'osebe' || t.cat === 'prihodki')
    && refundTargets(txs, t).length > 0).sort((a, b) => b.amount - a.amount);
}

// Nakupi, ki bi jih priliv lahko vračal: 45 dni prej do 3 dni kasneje, še nevrnjeni del mora biti dovolj velik.
export function refundTargets(txs, t) {
  const day = dayNo(t.date);
  const out = [];
  for (const b of txs) {
    if (b.amount >= 0 || b.own || b.internal || b.kind === 'banka' || b.cat === 'gotovina' || isPerson(b)) continue;
    const left = netOut(b);
    const days = day - dayNo(b.date);
    if (left < t.amount || days < -3 || days > 45) continue;
    const share = [1, 2, 3, 4, 5].find((n) => Math.abs(-b.amount / n - t.amount) <= (n === 1 ? 0 : 100)); // cel znesek ali enak del
    let score = -Math.abs(days) / 4 + Math.min(10, t.amount / left * 10);
    if (left === t.amount) score += 60;
    else if (share === 1) score += 50;
    else if (share) score += 30 / share;
    out.push({ t: b, left, exact: left === t.amount, share: share > 1 ? share : 0, score });
  }
  return out.sort((a, b) => b.score - a.score || b.left - a.left);
}

// ---------- mešan prodajalec (bencin in drobnarije) ----------
const PUMPS = ['MOL', 'PETROL', 'OMV', 'SHELL', 'CRODUX', 'TIFON', 'LUKOIL', 'AGIP', 'ARAL', 'INA'];
export function mixedOpen(txs, done = []) {
  const seen = new Set(done);
  const out = [];
  for (const brand of PUMPS) {
    if (seen.has(`mesano:${brand}`)) continue;
    const list = txs.filter((t) => t.amount < 0 && t.cat === 'avto' && !t.manualCat && !t.splits?.length && ` ${normText(t.display)} `.includes(` ${brand} `));
    const small = list.filter((t) => -t.amount <= 2000);
    if (list.length < 8 || small.length < 4 || small.length < list.length * 0.3 || list.length - small.length < 2) continue;
    // Meja leži v največji vrzeli med drobnimi zneski in gorivom; če se da, 20 €, sicer sredina vrzeli na 5 € natančno.
    const a = list.map((t) => -t.amount).sort((x, y) => x - y);
    let limit = 2000;
    let gap = 0;
    for (let i = 1; i < a.length; i++) {
      const [lo, hi] = [a[i - 1], a[i]];
      if (lo < 500 || lo > 2500 || hi - lo <= gap) continue;
      const cut = lo < 2000 && hi > 2000 ? 2000 : Math.round((lo + hi) / 1000) * 500;
      if (cut < lo || cut >= hi || cut < 1000 || cut > 3000) continue;
      gap = hi - lo;
      limit = cut;
    }
    out.push({ brand, list, limit });
  }
  return out;
}

// ---------- prihajajoča plačila ----------
// Pričakovana ponavljajoča se plačila od danes do konca naslednjega meseca. Izpiski zamujajo, zato datume prestavimo naprej po ritmu.
export function upcoming(recs, today, { until = null } = {}) {
  const ym = today.slice(0, 7);
  const next = addMonths(ym, 1);
  const end = until || `${next}-${String(daysIn(next)).padStart(2, '0')}`;
  const at = (r, m) => `${m}-${String(Math.min(r.day || 1, daysIn(m))).padStart(2, '0')}`;
  const out = [];
  for (const r of recs) {
    if (r.hidden || r.status !== 'aktivno') continue;
    let m = addMonths(r.lastDate.slice(0, 7), r.gap);
    for (let i = 0; i < 600 && at(r, m) < today; i++) m = addMonths(m, r.gap);
    for (; at(r, m) <= end; m = addMonths(m, r.gap)) out.push({ key: r.key, name: r.name, cat: r.cat, date: at(r, m), amount: r.avg, sure: r.sure });
  }
  return { end, list: out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount), total: sum(out.map((x) => x.amount)) };
}

// ---------- predlog kategorije ----------
// Uči se iz tega, kar je že razvrščeno: beseda v imenu, ki doslej skoraj vedno pomeni isto kategorijo. Predlog se nikoli ne uporabi sam.
const COMMON = new Set(['DOO', 'SP', 'DD', 'SLOVENIJA', 'SLOVENIA', 'LJUBLJANA', 'MARIBOR', 'PTUJ', 'KIDRICEVO', 'CELJE', 'KOPER', 'KRANJ', 'GRAZ', 'ZAGREB', 'WIEN', 'TRGOVINA', 'POSLOVALNICA', 'ENOTA', 'CENTER', 'STORE', 'SHOP', 'ONLINE', 'COM', 'WWW', 'NAKUP', 'KARTICO', 'PLACILO', 'THE', 'AND', 'EUROPE', 'INTERNATIONAL']);
const words = (key) => key.split(' ').filter((w) => w.length >= 3 && !COMMON.has(w));

export function suggester(txs, catMap) {
  const known = new Map(); // ključ prejemnika -> kategorija (en glas na prejemnika)
  for (const t of txs) {
    if (!catMap[t.cat] || t.own || t.internal || t.splits?.length || t.kind === 'takojsnje' || t.kind === 'banka') continue;
    const k = nameKey(t.display);
    if (k) known.set(k, t.cat);
  }
  const model = new Map();
  for (const [k, cat] of known) {
    const ws = words(k);
    ws.forEach((w, i) => {
      if (!model.has(w)) model.set(w, { n: 0, lead: 0, cats: new Map() });
      const m = model.get(w);
      m.n++;
      if (i === 0) m.lead++;
      m.cats.set(cat, (m.cats.get(cat) || 0) + 1);
    });
  }
  return (t) => {
    if (t.kind === 'takojsnje' || t.own) return null;
    const ws = words(nameKey(t.display));
    let best = null;
    ws.forEach((w, i) => {
      const m = model.get(w);
      if (!m) return;
      const [cat, c] = [...m.cats].sort((a, b) => b[1] - a[1])[0];
      const purity = c / m.n;
      // Ena sama izkušnja velja le za prvo (najbolj značilno) besedo imena; sicer vsaj dve in 80 % enotnost.
      if (purity < 0.8 || !((i === 0 && m.lead > 0) || c >= 2)) return;
      const score = purity * (c + (i === 0 ? 1 : 0));
      if (!best || score > best.score) best = { cat, score, word: w };
    });
    return best ? best.cat : null;
  };
}

// ---------- predlog limitov ----------
// Mediana zadnjih mesecev, zaokrožena navzgor na 10 €.
export function usualByCat(statsList) {
  const by = new Map();
  statsList.forEach((st, i) => {
    for (const e of st.exp) {
      if (e.id === null) continue;
      if (!by.has(e.id)) by.set(e.id, new Array(statsList.length).fill(0));
      by.get(e.id)[i] = Math.max(0, e.v);
    }
  });
  return new Map([...by].map(([id, v]) => [id, Math.round(median(v))]));
}
export const roundLimit = (c) => Math.ceil(c / 1000) * 1000;

// ---------- iskanje ----------
export const fold = (str) => String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const cents = (v) => Math.round(Number(v.replace(',', '.')) * 100);

// Poizvedba: besede (brez šumnikov) in zneski – »23,50«, »610«, »>100«, »<20«, »50-100«. Vrne funkcijo (t, besedilo) => bool.
export function searcher(query) {
  const tests = fold(query).replace(/€/g, ' ').replace(/([<>])\s+/g, '$1').split(/\s+/).filter(Boolean).map((w) => {
    let m = /^([<>])(\d+(?:[.,]\d{1,2})?)$/.exec(w);
    if (m) {
      const v = cents(m[2]);
      return m[1] === '>' ? (t) => Math.abs(t.amount) > v : (t) => Math.abs(t.amount) < v;
    }
    m = /^(\d+(?:[.,]\d{1,2})?)-(\d+(?:[.,]\d{1,2})?)$/.exec(w);
    if (m && cents(m[1]) <= cents(m[2])) {
      const [a, b] = [cents(m[1]), cents(m[2])];
      return (t, txt) => (Math.abs(t.amount) >= a && Math.abs(t.amount) <= b) || txt.includes(w);
    }
    m = /^\d+[.,]\d{1,2}$/.exec(w);
    if (m) {
      const v = cents(w);
      return (t, txt) => Math.abs(t.amount) === v || txt.includes(w);
    }
    if (/^\d+$/.test(w)) return (t, txt) => Math.floor(Math.abs(t.amount) / 100) === Number(w) || txt.includes(w);
    return (t, txt) => txt.includes(w);
  });
  return tests.length ? (t, text) => {
    const txt = fold(text);
    return tests.every((f) => f(t, txt));
  } : () => true;
}

// Vsota in število za izbrane transakcije (delitve upoštevane v kategorijah, tu šteje cel znesek).
export const sumAmount = (txs) => sum(txs.map((t) => t.amount));
export const isSplit = (t) => parts(t).length > 1;
