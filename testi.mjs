// testi.mjs – samodejni testi logike. Zagon: node testi.mjs (Node 20+). Vsi podatki so izmišljeni.
// Datoteke aplikacija ne naloži; je samo za preverjanje pred objavo.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Moduli so brez package.json (GitHub Pages), zato Node povemo, da so ES moduli.
registerHooks({ load: (url, ctx, next) => next(url, url.endsWith('.js') ? { ...ctx, format: 'module' } : ctx) });
const C = await import('./categorize.js');
const I = await import('./insights.js');
const U = await import('./uvoz.js');
const P = await import('./parser.js');
const V = await import('./uvidi.js');
const A = await import('./analitika.js');

let n = 0;
const test = (name, fn) => {
  try {
    fn();
    n++;
  } catch (err) {
    console.error(`✗ ${name}\n  ${err.message}`);
    process.exitCode = 1;
  }
};
const catMap = Object.fromEntries(C.DEFAULT_CATEGORIES.map((c) => [c.id, c]));
let seq = 0;
const tx = (date, amount, display, x = {}) => ({
  id: x.id || `A:${++seq}`, account: 'A', batch: 'b1', date, month: date.slice(0, 7), amount, display, name: display, opis: display, kind: 'kartica', order: seq, stanje: null, cat: null, ...x,
});
const sum = (a) => a.reduce((p, q) => p + q, 0);

// ---------- prenosi med računi ----------
const both = ['A', 'B'].map((account) => ({ account, periodFrom: '2026-11-01', periodTo: '2026-11-30' }));
const own = { kind: 'nakazilo', own: true, cpIban: '' };
test('en priliv pojasni samo en odliv', () => {
  const l = [tx('2026-11-02', -10000, 'a', own), tx('2026-11-03', -10000, 'b', { ...own, kind: 'takojsnje' }), tx('2026-11-02', 10000, 'c', { ...own, account: 'B' })];
  I.markInternal(l, both);
  assert.deepEqual(l.map((t) => !!t.internal), [true, false, true]);
});
test('dva para enakih zneskov ostaneta oba notranja', () => {
  const l = [tx('2026-11-02', -10000, 'a', own), tx('2026-11-03', -10000, 'b', own), tx('2026-11-02', 10000, 'c', { ...own, account: 'B' }), tx('2026-11-04', 10000, 'd', { ...own, account: 'B' })];
  I.markInternal(l, both);
  assert.ok(l.every((t) => t.internal));
});
test('prenos po IBAN-u velja le, če je izpisek drugega računa uvožen', () => {
  const l = [tx('2026-11-02', -10000, 'a', { ...own, cpIban: 'B' }), tx('2026-09-02', -10000, 'b', { ...own, cpIban: 'B' }), tx('2026-11-20', -500, 'x', { account: 'B' })];
  I.markInternal(l, both);
  assert.deepEqual(l.map((t) => !!t.internal), [true, false, false]);
});
test('tuj nakup z enakim zneskom ni prenos', () => {
  const l = [tx('2026-11-02', -10000, 'a'), tx('2026-11-02', 10000, 'b', { account: 'B', kind: 'nakazilo' })];
  I.markInternal(l, both);
  assert.ok(l.every((t) => !t.internal));
});

// ---------- kategorije ----------
test('dodatne besede ne preglasijo obstoječih pravil', () => {
  const rules = C.allRules([{ id: 'u', op: 'je', value: 'KEBAB KROG', cat: 'prosti', src: 'uporabnik' }]);
  assert.equal(C.categorize(tx('2026-01-01', -1, 'KEBAB KROG'), rules).cat, 'prosti');
  assert.equal(C.categorize(tx('2026-01-01', -1, 'KEBAB PRI MOSTU'), rules).cat, 'gostinstvo');
  assert.equal(C.categorize(tx('2026-01-01', -1, 'SPAR BISTRO'), rules).cat, 'hrana');
  assert.equal(C.categorize(tx('2026-01-01', 500, 'PAPIRNICA PERO'), rules).cat, null, 'priliva ne ugibamo');
});
test('vgrajena pravila kažejo na obstoječe kategorije in se ne ponavljajo', () => {
  assert.ok(C.DEFAULT_RULES.every((r) => catMap[r.cat]));
  assert.equal(new Set(C.DEFAULT_RULES.map((r) => r.value)).size, C.DEFAULT_RULES.length);
});
test('pravilo po IBAN-u (varčevanje)', () => {
  const r = C.allRules([{ id: 'u', op: 'iban', value: 'SI00X', cat: 'varcevanje', src: 'uporabnik' }]);
  assert.equal(C.categorize(tx('2026-01-01', -1, 'x', { own: true, cpIban: 'SI00X' }), r).cat, 'varcevanje');
  assert.equal(C.categorize(tx('2026-01-01', -1, 'x', { own: true, cpIban: 'SI00Y' }), r).cat, 'prenosi');
});
test('investicije niso poraba', () => {
  const l = [tx('2026-01-01', -30000, 'sklad', { cat: 'varcevanje' }), tx('2026-01-02', -1000, 'kruh', { cat: 'hrana' }), tx('2026-01-02', 50000, 'plača', { cat: 'placa' })];
  const st = I.monthStats(I.buildMonthIndex(l), '2026-01', catMap);
  assert.deepEqual([st.spend, st.income, st.invest], [1000, 50000, 30000]);
  assert.equal(sum(A.facts(l, { catMap, range: ['2026-01'] }).map((r) => r.exp)), 1000);
  assert.equal(A.putAside(l, { catMap, range: ['2026-01'] }), 30000);
});

// ---------- delitve ----------
test('delitev in razdelitev na mesece se seštejeta do centa', () => {
  const t = tx('2026-01-31', -10001, 'x', { splits: [{ cat: 'hrana', amount: -3334 }, { cat: 'dom', amount: -6667 }], spread: 6 });
  const c = I.contributions(t);
  assert.equal(sum(c.map((x) => x.amount)), -10001);
  assert.deepEqual([...new Set(c.map((x) => x.month))], ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
});

// ---------- zakaj mesec odstopa ----------
test('razlika po kategorijah in ostalo dasta celotno razliko', () => {
  const l = [];
  let r = 17;
  const rnd = (k) => (r = (r * 1103515245 + 12345) % 2147483648) % k;
  for (const m of ['2026-01', '2026-02', '2026-03', '2026-04']) for (let i = 0; i < 40; i++) l.push(tx(`${m}-${String(1 + rnd(28)).padStart(2, '0')}`, -(rnd(9000) + 1), `T${rnd(12)}`, { cat: ['hrana', 'dom', 'avto', 'zdravje', 'nakupi', 'prosti', 'drugo', null][rnd(8)] }));
  const idx = I.buildMonthIndex(l);
  const prev = ['2026-01', '2026-02', '2026-03'];
  const d = V.drivers(idx, '2026-04', prev, catMap);
  assert.equal(sum(d.rows.map((x) => x.diff)) + d.rest, d.diff);
  assert.equal(d.total, I.monthStats(idx, '2026-04', catMap).spend);
  assert.equal(d.avg, Math.round(sum(prev.map((m) => I.monthStats(idx, m, catMap).spend)) / 3));
  assert.ok(d.rows.length <= 5);
});

// ---------- stanje in preverjanje ----------
const stmt = [
  tx('2026-01-05', -1000, 'a', { batch: 's1', stanje: 9000, order: 0 }), tx('2026-01-05', -500, 'b', { batch: 's1', stanje: 8500, order: 1 }), tx('2026-01-20', 2000, 'c', { batch: 's1', stanje: 10500, order: 2 }),
  tx('2026-02-10', -500, 'd', { batch: 's2', stanje: 10000, order: 0 }),
];
const bs = [
  { id: 's1', account: 'A', periodFrom: '2026-01-01', periodTo: '2026-01-31', opening: 10000, closing: 10500, count: 3, skipped: 0 },
  { id: 's2', account: 'A', periodFrom: '2026-02-01', periodTo: '2026-02-28', opening: 10500, closing: 10000, count: 1, skipped: 0 },
];
test('dnevno stanje', () => {
  const b = V.balances(stmt, bs);
  const line = V.balanceLine(b, ['A'], ['2026-01', '2026-02']);
  const at = (d) => line.find((p) => p.date === d).v;
  assert.deepEqual(['2026-01-01', '2026-01-05', '2026-01-19', '2026-01-20', '2026-02-09', '2026-02-10', '2026-02-28'].map(at), [10000, 8500, 8500, 10500, 10500, 10000, 10000]);
  assert.equal(line.length, 59);
  assert.equal(V.monthEnd(b, '2026-01').sum, 10500);
  assert.equal(V.monthEnd(b, '2026-03'), null);
});
test('manjkajoč mesec prekine črto, manjkajoč račun skrije skupno stanje', () => {
  const b = V.balances(stmt, [bs[0], { ...bs[1], id: 's3', periodFrom: '2026-03-01', periodTo: '2026-03-31' }, { id: 'k', account: 'B', periodFrom: '2026-01-01', periodTo: '2026-01-31', opening: 100, closing: 100, count: 0 }]);
  assert.equal(V.balanceLine(b, ['A'], ['2026-01', '2026-02', '2026-03']).filter((p) => p.v === null).length, 28);
  assert.equal(V.balanceLine(b, ['A', 'B'], ['2026-01', '2026-02', '2026-03']).length, 31);
  assert.deepEqual(V.balanceLine(b, ['A', 'C'], ['2026-01']), []);
});
test('preverjanje najde manjkajočo transakcijo in prelom med izpiskoma', () => {
  assert.deepEqual(V.integrity(stmt, bs), { n: 2, ok: 2, unknown: 0, problems: [] });
  const lost = V.integrity(stmt.slice(1), bs);
  assert.deepEqual(lost.problems.map((p) => [p.type, p.diff, p.lost]), [['vsota', 1000, 1]]);
  assert.equal(V.integrity(stmt, [bs[0], { ...bs[1], opening: 10400, closing: 9900 }]).problems[0].type, 'veriga');
});

// ---------- isti ID banke ----------
const it = (x, y, t, w = 24) => ({ p: 1, x, y, t, w, h: 7.5, fs: 7.5, f: 'a', fam: '' });
const right = (r, y, t) => it(r - 24, y, t);
const page = [
  it(40, 100, 'OBDOBJE OD 01.11.2026 - 30.11.2026', 200), it(40, 150, 'Začetno stanje', 50), it(400, 150, 'Končno stanje', 50), it(40, 162, '100,00'), it(150, 162, '30,00'), it(250, 162, '0,00'), it(400, 162, '70,00'),
  it(28, 190, 'Datum'), it(120, 190, 'Plačnik/Prejemnik', 60), right(330, 190, 'Breme'), right(385, 190, 'Dobro'), right(445, 190, 'Stanje'), it(455, 190, 'Opis'),
  ...[[205, '10,00', '90,00', 'PETROL'], [225, '20,00', '70,00', 'SPAR']].flatMap(([y, a, s, o]) => [it(28, y, '05.11.2026', 40), it(72, y, '7001234', 30), it(120, y, 'X', 60), right(330, y, a), right(445, y, s), it(455, y, o, 40)]),
];
const read = () => {
  const r = P.parseStatement({ pages: [{ w: 595, h: 842 }], items: page });
  r.meta.iban = 'A';
  for (const t of r.transactions) Object.assign(t, { id: t.id.replace('racun:', 'A:'), account: 'A' });
  return r;
};
test('dve vrstici z istim ID-jem banke dobita različna ID-ja', () => {
  const r = read();
  assert.ok(r.ok);
  assert.deepEqual(r.transactions.map((t) => t.id), ['A:7001234', 'A:7001234#2']);
});
test('ponovni uvoz doda samo vrstico, ki se je v starejši različici izgubila', () => {
  const all = U.analyzeImport({ items: [{ name: 'x', res: read() }] }).items[0].fresh;
  assert.equal(all.length, 2);
  assert.equal(U.analyzeImport({ items: [{ name: 'x', res: read() }], tx: all }).items[0].fresh.length, 0);
  const kept = { ...read().transactions[1], id: 'A:7001234' }; // tako je ostalo v shrambi do 3.0
  const again = U.analyzeImport({ items: [{ name: 'x', res: read() }], tx: [kept] }).items[0];
  assert.deepEqual(again.fresh.map((t) => [t.id, t.amount]), [['A:7001234#2', -1000]]);
});

// ---------- ponavljajoči stroški, opozorila, prihajajoče ----------
const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11'].map((m) => `2026-${m}`);
const sub = (name, price, x = {}) => months.map((m, i) => tx(`${m}-03`, -price(i), name, { cat: 'narocnine', ...x }));
const recOf = (l) => I.detectRecurring(l, { catMap, latestMonth: '2026-11' });
test('podražitev se pokaže samo v mesecu podražitve, znesek je nov', () => {
  const l = sub('NETFLIX', (i) => (i < 8 ? 1299 : 1599));
  const rec = recOf(l);
  assert.equal(rec[0].avg, 1599);
  assert.deepEqual(months.map((m) => V.alerts(l, m, { catMap, recurring: rec }).filter((a) => a.type === 'cena').length), [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]);
  assert.equal(V.alerts(l, '2026-09', { catMap, recurring: rec })[0].yearly, 3600);
});
test('spremenljiv račun za elektriko ni podražitev', () => {
  const l = sub('ELEKTRO', (i) => 5000 + ((i * 37) % 11) * 180, { cat: 'dom', kind: 'nakazilo', opis: 'UPN' });
  for (const m of months) assert.deepEqual(V.alerts(l, m, { catMap, recurring: recOf(l) }), []);
});
test('dvojna bremenitev: da pri redkem nakupu, ne pri rednih enakih, vrnjenih, majhnih ali plačilih osebam', () => {
  const base = tx('2026-01-01', -100, 'X', { cat: 'hrana' });
  const pair = [tx('2026-11-17', -4590, 'SHOP'), tx('2026-11-18', -4590, 'SHOP')];
  const run = (l) => V.alerts([base, ...l], '2026-11', { catMap }).map((a) => a.type);
  assert.deepEqual(run(pair), ['dvojno']);
  assert.deepEqual(run([...pair, tx('2026-11-20', 4590, 'SHOP')]), []);
  assert.deepEqual(run([...pair, tx('2026-10-20', -4590, 'SHOP')]), []);
  assert.deepEqual(run(pair.map((t) => ({ ...t, amount: -300 }))), []);
  assert.deepEqual(run(pair.map((t) => ({ ...t, kind: 'takojsnje' }))), []);
  assert.deepEqual(V.alerts([base, ...pair], '2026-11', { catMap, done: [`dvojno:${pair[1].id}`] }), []);
});
test('prihajajoča plačila: od danes, v pravem dnevu, tudi konec meseca', () => {
  const l = months.map((m) => tx(`${m}-${{ '02': '28', '04': '30', '06': '30', '09': '30', 11: '30' }[m.slice(5)] || '31'}`, -450, 'VODENJE', { cat: 'narocnine' }));
  const u = V.upcoming([...recOf(l), ...recOf(sub('NETFLIX', () => 1599))], '2026-12-22');
  assert.equal(u.end, '2027-01-31');
  assert.ok(u.list.every((x) => x.date >= '2026-12-22' && x.date <= '2027-01-31'));
  assert.deepEqual(u.list.map((x) => `${x.date} ${x.name}`), ['2026-12-31 VODENJE', '2027-01-03 NETFLIX', '2027-01-31 VODENJE'].map((x) => (u.list[0].date === '2026-12-30' ? x.replace('-31', '-30') : x)));
  assert.equal(u.total, sum(u.list.map((x) => x.amount)));
});

// ---------- iskanje, predlogi, obdobja, matrika ----------
test('iskanje', () => {
  const t = tx('2026-11-01', -61000, 'x');
  const hit = (q, txt = 'Pečarstvo Šmid Đuro') => V.searcher(q)(t, txt);
  for (const q of ['', 'pecarstvo smid', 'ŠMID', 'duro', '610', '610,00', '610.00', '>600', '> 600 €', '<700', '600-620', 'smid 610']) assert.ok(hit(q), q);
  for (const q of ['smit', '61', '>610', '<610', '611,00', 'smid 611']) assert.ok(!hit(q), q);
});
test('predlog kategorije po značilni besedi, ne po kraju', () => {
  const l = [tx('2026-01-01', -1, 'KAVARNA ROZA PTUJ', { cat: 'gostinstvo' }), tx('2026-01-01', -1, 'CVETJE LIPA PTUJ', { cat: 'dom' })];
  const s = V.suggester(l, catMap);
  assert.equal(s(tx('2026-01-01', -1, 'KAVARNA LIPA')), 'gostinstvo');
  assert.equal(s(tx('2026-01-01', -1, 'NEKAJ PTUJ')), null);
  assert.equal(s(tx('2026-01-01', -1, 'KAVARNA', { kind: 'takojsnje' })), null);
});
test('matrika se sešteje po vrsticah in stolpcih, tudi z vračili', () => {
  const l = [tx('2026-01-02', -5000, 'a', { cat: 'hrana' }), tx('2026-02-02', -7000, 'a', { cat: 'hrana' }), tx('2026-02-03', 2500, 'ana', { cat: 'osebe' }), tx('2026-02-04', -100, 'q')];
  const range = ['2026-01', '2026-02'];
  const m = A.matrix(A.facts(l, { catMap, range }), range);
  assert.deepEqual(m.totals, [5000, 4600]);
  assert.equal(sum(m.rows.map((r) => r.total)), m.total);
  m.cols.forEach((c, i) => assert.equal(sum(m.rows.map((r) => r.cells[i].v)), m.totals[i]));
});
test('daljša obdobja se ponudijo šele, ko so podatki', () => {
  const keys = (a, b) => I.usefulPeriods([a, b]).map(([k]) => k);
  assert.ok(!keys('2026-01', '2026-11').includes('24'));
  assert.ok(keys('2025-01', '2026-11').includes('24') && !keys('2025-01', '2026-11').includes('60'));
  assert.ok(keys('2023-01', '2026-11').includes('60'));
});
// ---------- 3.1: kje je to, kar ostane; vračila; mešan prodajalec ----------
const reb = (l, rules = []) => { I.markInternal(l, null); C.applyRules(l, C.allRules(rules)); return I.buildMonthIndex(l); };
const flik = (d, a, name, x = {}) => tx(d, a, name, { kind: 'takojsnje', phone: '+38640111222', ...x });
const year = () => [
  tx('2026-11-10', 165000, 'PODJETJE D.D.', { kind: 'nakazilo', opis: 'Plača' }), tx('2026-11-26', -32900, 'BIG BANG'), tx('2026-11-27', -54900, 'AMAZON'), tx('2026-11-11', -30000, 'Varčevanje', { kind: 'nakazilo', own: true, cpIban: 'SI56S', name: 'JAZ' }),
  flik('2026-11-15', -10000, 'JAZ', { own: true, phone: '+38640999888' }), tx('2026-11-05', -20000, 'MARIJA NOVAK', { kind: 'nakazilo' }), flik('2026-11-27', 32900, 'MARKO'), flik('2026-12-03', 27450, 'ANA'), flik('2026-11-28', 500, 'TINA'),
];
const check = (l, months) => {
  const w = V.whereLeft(l, I.buildMonthIndex(l), months, catMap);
  assert.equal(w.account + w.aside + w.misc + w.timing + sum(w.others.map((x) => x.v)), w.left, 'deli dajo ostane');
  assert.equal(w.account, sum(l.filter((t) => months.includes(t.month)).map((t) => t.amount)));
  return w;
};
test('ostane se razdeli brez ostanka, tudi z odločitvami o računih', () => {
  const l = year();
  reb(l);
  let w = check(l, ['2026-11']);
  assert.deepEqual(w.others.map((x) => [x.key, x.v]), [['SI56S', 30000], ['+38640999888', 10000]]);
  assert.deepEqual(V.ownOpen(l, catMap).map((x) => x.key), ['SI56S', '+38640999888']);
  const before = w.left;
  reb(l, [{ id: '1', op: 'iban', value: 'SI56S', cat: 'varcevanje', src: 'uporabnik' }, { id: '2', op: 'iban', value: '+38640999888', cat: 'kartice', src: 'uporabnik' }]);
  w = check(l, ['2026-11']);
  assert.deepEqual([w.aside, w.others.length, w.timing], [30000, 0, 0]);
  assert.equal(w.left, before - 10000, 'poraba na drugem računu zniža ostanek');
  assert.equal(V.ownOpen(l, catMap).length, 0);
});
test('vračila: predlogi, kategorija in mesec nakupa', () => {
  const l = year();
  reb(l);
  assert.deepEqual(V.refundsOpen(l, '2026-11').map((t) => t.display), ['MARKO'], 'drobiž (5 €) ne sprašuje');
  const [marko, ana] = ['MARKO', 'ANA'].map((x) => l.find((t) => t.display === x));
  assert.ok(V.refundTargets(l, marko)[0].exact);
  assert.ok(!V.refundTargets(l, marko).some((x) => x.t.display === 'MARIJA NOVAK'), 'nakazilo osebi ni nakup');
  assert.deepEqual([V.refundTargets(l, ana)[0].t.display, V.refundTargets(l, ana)[0].share], ['AMAZON', 2]);
  marko.refundOf = l[1].id;
  ana.refundOf = l[2].id;
  const idx = reb(l);
  const st = I.monthStats(idx, '2026-11', catMap);
  assert.equal(st.exp.find((e) => e.id === 'nakupi').v, 27450);
  assert.deepEqual([ana.cat, ana.link.month, l[2].back, I.netOut(l[2]), I.netOut(l[1])], ['nakupi', '2026-11', 27450, 27450, 0]);
  assert.equal(I.monthStats(idx, '2026-12', catMap).spend, 0, 'decembrski Flik zniža november');
  assert.equal(check(l, ['2026-11']).timing, 27450);
  assert.equal(check(l, ['2026-11', '2026-12']).timing, 0);
  const m = I.merchants(l, { catMap });
  assert.deepEqual([m.find((x) => x.name === 'AMAZON').spend, m.find((x) => x.name === 'BIG BANG').spend, m.some((x) => x.name === 'ANA')], [27450, 0, false]);
  assert.equal(sum(A.facts(l, { catMap, range: ['2026-11'] }).map((r) => r.exp)), st.spend);
  assert.equal(I.topTransactions(l, ['2026-11'], catMap)[0].display, 'AMAZON');
  assert.equal(V.refundsOpen(l, '2026-11').length, 0);
});
test('odstranjen nakup razveže vračilo, ponoven uvoz ga spet poveže', () => {
  const l = year();
  const marko = l.find((t) => t.display === 'MARKO');
  marko.refundOf = l[1].id;
  reb(l);
  const rest = l.filter((t) => t !== l[1]);
  reb(rest);
  assert.deepEqual([marko.link, marko.cat], [undefined, 'osebe']);
  reb(l);
  assert.deepEqual([marko.cat, l[1].back], ['nakupi', 32900]);
  delete marko.refundOf;
  reb(l);
  assert.deepEqual([marko.link, l[1].back, marko.cat], [undefined, undefined, 'osebe']);
});
test('drobni nakupi na črpalki: meja v vrzeli, pravilo samo za majhne zneske', () => {
  const l = [540, 560, 1080, 1290, 870, 1120].flatMap((a, i) => [tx(`2026-0${i + 1}-03`, -a, 'MOL BS PTUJ'), tx(`2026-0${i + 1}-13`, -(4500 + a), 'MOL BS KIDRICEVO')]);
  reb(l);
  const [m] = V.mixedOpen(l);
  assert.deepEqual([m.brand, m.limit, m.list.length], ['MOL', 2000, 12]);
  assert.equal(V.mixedOpen(l, ['mesano:MOL']).length, 0);
  reb(l, [{ id: 'd', op: 'do', value: 'MOL', max: 2000, cat: 'drugo', src: 'uporabnik' }]);
  assert.deepEqual(l.map((t) => t.cat), l.map((t) => (-t.amount <= 2000 ? 'drugo' : 'avto')));
  assert.equal(V.mixedOpen(l).length, 0);
  const fuel = [tx('2026-01-01', -6000, 'PETROL'), ...Array.from({ length: 12 }, (_, i) => tx(`2026-02-${10 + i}`, -5000 - i * 100, 'PETROL'))];
  reb(fuel);
  assert.equal(V.mixedOpen(fuel).length, 0, 'samo gorivo ne sprašuje');
});
test('en izjemen mesec ni trend, vračila niso odstotek', () => {
  assert.equal(I.changeOf([60, 70, 65, 70, 60, 70, 65, 1500]).once, true);
  assert.equal(I.changeOf([60, 70, 65, 70, 60, 120, 130, 125]).once, undefined);
  assert.equal(I.changeOf([40, 50, 40, 30, 20, -900]), null);
});
test('prejeti Flik z oznako »Plačnik:«', () => {
  const r = P.interpretPayer(['Plačnik: ANA NOVAK', '+38640111222'], 'JAZ');
  assert.deepEqual([r.kind, r.name, r.phone], ['takojsnje', 'ANA NOVAK', '+38640111222']);
});
console.log(`${n} testov uspešnih`);
