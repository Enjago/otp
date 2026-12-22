// analitika-ui.js – zavihek Analiza: slicerji, navzkrižno filtriranje, drill-down, denarni tok, kategorije skozi čas,
// matrika, Pareto prejemnikov, vzorci v času, koledar, stanje in napoved. Vse izračune dela analitika.js; tu je samo izris.
import { usefulPeriods, periodRange } from './insights.js';
import * as A from './analitika.js';
import { balanceLine } from './uvidi.js';
import { h, s, mount, m0, mAxis, mInt, plural } from './dom.js';

let C = null; // kontekst trenutnega izrisa (podatki in funkcije iz app.js)
let touched = null; // kartica, ki se je je uporabnik nazadnje dotaknil

// ---------- oblikovanje ----------
const NB = '\u00a0';
const money = (c) => C.money(c);
const pct = (x) => `${Math.round(x * 100) < 0 ? '−' : ''}${Math.abs(Math.round(x * 100))}${NB}%`;
const monthShortY = (ym) => `${C.monthShort(ym)} ${ym.slice(0, 4)}`;
const nTx = (n) => `${n}${NB}${plural(n, 'transakcija', 'transakciji', 'transakcije', 'transakcij')}`;
const nPrej = (n) => `${n}${NB}${plural(n, 'prejemnik', 'prejemnika', 'prejemniki', 'prejemnikov')}`;
const nMes = (n) => `${n}${NB}${plural(n, 'mesec', 'meseca', 'meseci', 'mesecev')}`;
const dateLabel = (iso) => `${A.WD_SHORT[A.weekdayOf(iso)]}, ${+iso.slice(8, 10)}.${NB}${+iso.slice(5, 7)}.${NB}${iso.slice(0, 4)}`;
const catLabel = (cat) => (cat === A.UNC ? 'Nerazvrščeno' : cat === A.OTHER ? 'Ostalo' : C.catName(cat));
const cmpAvg = (v, avg) => {
  if (!avg) return '';
  const p = Math.round(((v - avg) / avg) * 100);
  if (Math.abs(p) < 3) return 'približno povprečje';
  return `${Math.abs(p)}${NB}% ${p > 0 ? 'nad' : 'pod'} povprečjem`;
};

function niceStep(max, count = 3) {
  const e = max / 100;
  if (e <= 0) return 100;
  const raw = e / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const k = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return k * p * 100;
}

// Odčitek nad grafom: pokaže vrednost elementa pod prstom/kazalcem ali v fokusu, sicer privzeto besedilo.
function readout(text) {
  const el = h('p', { class: 'readout', 'aria-live': 'polite' }, text);
  el.dataset.def = text;
  return el;
}
const show = (ro, text) => { ro.textContent = text; };
const reset = (ro) => { ro.textContent = ro.dataset.def; };
function hoverable(el, ro, text, onTap) {
  el.addEventListener('pointerenter', () => show(ro, text));
  el.addEventListener('pointerleave', () => reset(ro));
  el.addEventListener('focus', () => show(ro, text));
  el.addEventListener('blur', () => reset(ro));
  if (onTap) {
    el.addEventListener('click', onTap);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onTap();
      }
    });
  }
  return el;
}

function dataTable(heads, rows) {
  return h('details', { class: 'dtable' },
    h('summary', {}, 'Podatki v tabeli'),
    h('div', { class: 'dtable-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, heads.map((x, i) => h('th', { class: i ? 'num' : null, scope: 'col' }, x)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((x, i) => h(i ? 'td' : 'th', { class: i ? 'num' : null, scope: i ? null : 'row' }, x))))),
    )),
  );
}

const card = (title, sub, ...kids) => h('section', { class: 'card an-card' }, h('h3', {}, title), sub ? h('p', { class: 'muted small an-sub' }, sub) : null, kids);

// ---------- filtri ----------
function setFilter(dim, v) {
  C.st.f = A.toggleFilter(C.st.f, dim, v);
  C.st.txShow = 15;
  C.rerender();
}
function clearFilter(dim) {
  C.st.f = { ...C.st.f, [dim]: null };
  C.rerender();
}

// ---------- glavni izris ----------
export function renderAnalitika(root, ctx) {
  C = ctx;
  const st = ctx.st;
  st.f ||= A.emptyFilters();
  st.txShow ||= 15;
  const accounts = ctx.accounts;
  if (st.account && !accounts.includes(st.account)) st.account = null;
  const allMonths = A.dataMonths(ctx.tx, st.account);
  if (!allMonths.length) return mount(root, ctx.emptyView());

  const periods = usefulPeriods(allMonths);
  const avail = Object.fromEntries(periods.map(([k]) => [k, periodRange(allMonths, k).filter((m) => allMonths.includes(m)).length]));
  if (!avail[st.period]) st.period = 'vse';
  const range = periodRange(allMonths, st.period);
  const has = range.filter((m) => allMonths.includes(m));
  st.f = A.cleanFilters(st.f, range);
  const f = st.f;
  const rows = A.facts(ctx.tx, { catMap: ctx.catMap, aliases: ctx.aliases, range, account: st.account });
  const names = new Map();
  for (const r of rows) if (!names.has(r.gkey)) names.set(r.gkey, r.name);
  const sel = (except = []) => A.filterRows(rows, f, except);
  const act = A.activeDims(f);

  const controls = h('div', { class: 'an-controls' },
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Obdobje' }, periods.map(([k, label]) => h('button', {
      class: `chip${st.period === k ? ' on' : ''}`, type: 'button', 'aria-pressed': st.period === k ? 'true' : 'false', disabled: avail[k] ? null : true,
      onclick: () => { st.period = k; ctx.rerender(); },
    }, label))),
    accounts.length > 1 ? h('label', { class: 'an-acc' }, h('span', { class: 'muted small' }, 'Račun'),
      h('select', { class: 'select', 'aria-label': 'Račun', onchange: (e) => { st.account = e.target.value || null; ctx.rerender(); } },
        h('option', { value: '' }, 'Vsi računi'),
        accounts.map((a) => h('option', { value: a, selected: a === st.account ? true : null }, ctx.accountName(a))))) : null,
  );
  const rangeLabel = h('p', { class: 'muted small rangelabel' }, `${ctx.monthShortYear(range[0])} – ${ctx.monthShortYear(range.at(-1))} · ${nMes(has.length)} s podatki. Tapni stolpec, vrstico ali dan v grafu in filtrirali se bodo vsi.`);

  const chipText = {
    cat: () => `Kategorija: ${catLabel(f.cat)}`,
    gkey: () => `Prejemnik: ${names.get(f.gkey) || '?'}`,
    wd: () => `Dan v tednu: ${A.WD_LONG[f.wd]}`,
    month: () => `Mesec: ${ctx.monthName(f.month)}`,
    day: () => `Datum: ${dateLabel(f.day)}`,
  };
  const filterBar = !act.length ? null : h('div', { class: 'an-filterbar', role: 'region', 'aria-label': 'Aktivni filtri' },
    [act.map((d) => h('button', { class: 'chip on fchip', type: 'button', 'aria-label': `Odstrani filter ${chipText[d]()}`, onclick: () => clearFilter(d) }, chipText[d](), h('span', { class: 'x', 'aria-hidden': 'true' }, '×'))),
        act.length > 1 ? h('button', { class: 'linkbtn', type: 'button', onclick: () => { st.f = A.emptyFilters(); ctx.rerender(); } }, 'Počisti vse') : null],
  );

  const all = A.totals(rows);
  const cur = A.totals(sel());
  const aside = act.length ? 0 : A.putAside(ctx.tx, { catMap: ctx.catMap, range, account: st.account });
  const cards = [
    ['Meseci', trendCard(rows, range, has, allMonths, sel)],
    ['Tok', flowCard(sel(['cat']), f)],
    ['Kategorije', multiplesCard(sel(['cat', 'month']), range, has, f)],
    ['Matrika', matrixCard(sel(['cat', 'month']), range, has, f)],
    ['Prejemniki', paretoCard(sel(['gkey']), f)],
    ['Dnevi', rhythmCard(sel(['wd']), sel(['day', 'month']), has, f)],
    ['Koledar', calendarCard(sel(['day', 'month']), range, f)],
    ['Stanje', balanceCard(range)],
    ['Seznam', txCard(sel(), cur)],
  ].filter(([, el]) => el);
  const jump = h('nav', { class: 'chips an-jump', 'aria-label': 'Skok na graf' }, cards.map(([label, el]) => h('button', { class: 'chip mini', type: 'button', onclick: () => el.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, label)));
  cards.forEach(([label, el]) => { el.dataset.card = label; });
  // Vrstica s filtri in krajši seznami spremenijo višino strani; graf, ki si se ga dotaknil, naj ostane na mestu.
  root.onpointerdown = (e) => { touched = e.target.closest('[data-card]')?.dataset.card || null; };
  const before = touched ? root.querySelector(`[data-card="${touched}"]`)?.getBoundingClientRect().top : undefined;
  // Vodoravni položaj matrike ohranimo ob ponovnem izrisu (npr. po tapu na celico).
  const oldX = root.querySelector('.mx-wrap')?.scrollLeft;
  mount(root, controls, rangeLabel, h('div', { class: `an-sticky${act.length ? ' on' : ''}` }, jump, filterBar), kpis(all, cur, act.length, has.length, f, aside), cards.map(([, el]) => el));
  const mx = root.querySelector('.mx-wrap');
  if (mx) mx.scrollLeft = oldX ?? mx.scrollWidth;
  const after = before !== undefined ? root.querySelector(`[data-card="${touched}"]`)?.getBoundingClientRect().top : undefined;
  if (after !== undefined && Math.abs(after - before) > 1) window.scrollBy(0, after - before);
  touched = null;
}

// ---------- KPI ----------
function kpis(all, cur, nAct, nMonths, f, aside) {
  const avg = nMonths ? Math.round(cur.exp / (f.month ? 1 : nMonths)) : 0;
  if (!nAct) {
    return h('div', { class: 'kpis' },
      h('div', { class: 'kpi hero' }, h('span', { class: 'kpil' }, 'Poraba v obdobju'), h('span', { class: 'kpiv' }, money(cur.exp)),
        h('span', { class: 'kpis-sub muted small' }, `${money(avg)} na mesec · ${nTx(cur.n)}`)),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Prihodki'), h('span', { class: 'kpiv' }, money(cur.inc))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, cur.rate === null ? 'Ostane' : `Ostane · ${pct(cur.rate)}`), h('span', { class: `kpiv ${cur.net < 0 ? 'neg' : 'pos'}` }, (cur.net > 0 ? '+' : '') + money(cur.net)),
        aside ? h('span', { class: 'kpis-sub muted small' }, `od tega na stran ${m0(aside)}`) : null),
    );
  }
  const share = all.exp > 0 ? cur.exp / all.exp : 0;
  return h('div', { class: 'kpis' },
    h('div', { class: 'kpi hero' }, h('span', { class: 'kpil' }, 'Poraba v filtru'), h('span', { class: 'kpiv' }, money(cur.exp)),
      h('span', { class: 'kpis-sub muted small' }, `${pct(share)} vse porabe v obdobju (${money(all.exp)})`)),
    h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, f.month || f.day ? 'Transakcij' : 'Na mesec'), h('span', { class: 'kpiv' }, f.month || f.day ? String(cur.n) : money(avg))),
    h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Povprečna transakcija'), h('span', { class: 'kpiv' }, cur.n ? money(Math.round(cur.exp / cur.n)) : '–')),
  );
}

// ---------- stolpčni graf (meseci z napovedjo, dnevi v tednu) ----------
function colChart({ items, ref = null, ro, aria, H = 190 }) {
  const W = 340;
  const padL = 40;
  const padR = 6;
  const top = 18;
  const bottom = H - 22;
  const n = items.length;
  const band = (W - padL - padR) / Math.max(n, 1);
  const bw = Math.max(3, Math.min(24, band * 0.64));
  const max = Math.max(1, ...items.map((x) => Math.max(x.v || 0, x.hi || 0, x.mid || 0)), ref ? ref.v : 0) * 1.06;
  const step = niceStep(max, 3);
  const yMax = Math.max(step, Math.ceil(max / step) * step);
  const y = (v) => bottom - (Math.max(0, v) / yMax) * (bottom - top);
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'an-svg', role: 'group', 'aria-label': aria });
  for (let t = 0; t <= yMax + 1; t += step) {
    g.append(s('line', { x1: padL, x2: W - padR, y1: y(t), y2: y(t), class: t ? 'grid' : 'axis' }));
    g.append(s('text', { x: padL - 5, y: y(t) + 3.5, class: 'tick', 'text-anchor': 'end' }, mAxis(t)));
  }
  const long = n > 16; // dolga obdobja: manj oznak, z letnico
  const every = long ? Math.ceil(n / 6) : Math.ceil(n / 13);
  const selI = items.findIndex((x) => x.sel);
  const firstFc = items.findIndex((x) => x.kind === 'fc');
  const marks = s('g', {});
  const labels = s('g', {});
  const hits = s('g', {});
  const roundTop = (x0, yv, w, y0) => {
    const r = Math.min(4, (y0 - yv) / 2, w / 2);
    return `M${x0},${y0} V${yv + r} A${r},${r} 0 0 1 ${x0 + r},${yv} H${x0 + w - r} A${r},${r} 0 0 1 ${x0 + w},${yv + r} V${y0} Z`;
  };
  items.forEach((x, i) => {
    const cx = padL + band * i + band / 2;
    const x0 = cx - bw / 2;
    const cls = `col${x.sel ? ' sel' : ''}${x.dim ? ' dim' : ''}${x.has === false ? ' nodata' : ''}`;
    const grp = s('g', { class: cls });
    if (x.kind !== 'fc' && x.v > 0 && bottom - y(x.v) > 0.5) grp.append(s('path', { d: roundTop(x0, y(x.v), bw, bottom), class: 'bar' }));
    if (x.kind === 'fc' || x.kind === 'part') {
      const from = x.kind === 'part' ? x.v : 0;
      if (x.mid > from) grp.append(s('rect', { x: x0 + 0.75, y: y(x.mid), width: bw - 1.5, height: Math.max(0.5, y(from) - y(x.mid)), rx: 3, class: 'fcbar' }));
      if (x.hi > x.lo) {
        grp.append(s('line', { x1: cx, x2: cx, y1: y(x.hi), y2: y(x.lo), class: 'fcband' }));
        grp.append(s('line', { x1: cx - bw * 0.25, x2: cx + bw * 0.25, y1: y(x.hi), y2: y(x.hi), class: 'fcband' }));
        grp.append(s('line', { x1: cx - bw * 0.25, x2: cx + bw * 0.25, y1: y(x.lo), y2: y(x.lo), class: 'fcband' }));
      }
    }
    marks.append(grp);
    const anchor = selI >= 0 ? selI : firstFc; // ob poudarjeni oznaki sosednjih ne rišemo
    const crowded = every > 1 && anchor >= 0 && i !== anchor && Math.abs(i - anchor) < every * 0.8;
    if ((i % every === 0 && !crowded) || x.sel || (x.kind === 'fc' && (!long || (i === firstFc && !crowded)))) labels.append(s('text', { x: cx, y: H - 7, class: `xlab${x.kind === 'fc' ? ' fclab' : ''}${x.sel ? ' sel' : ''}`, 'text-anchor': 'middle' }, x.label));
    if (x.valText) {
      const top2 = Math.max(x.v || 0, x.hi || 0, x.mid || 0);
      const atEnd = x.kind === 'fc';
      labels.append(s('text', { x: atEnd ? W - padR : Math.min(Math.max(cx, padL + 22), W - 24), y: Math.max(11, y(top2) - 5), class: 'vlab', 'text-anchor': atEnd ? 'end' : 'middle' }, x.valText));
    }
    const hit = s('rect', { x: padL + band * i, y: 0, width: band, height: H, class: `hit${x.tap ? ' tap' : ''}`, tabindex: x.read ? '0' : null, role: x.tap ? 'button' : 'img', 'aria-label': x.read, 'aria-pressed': x.tap ? (x.sel ? 'true' : 'false') : null });
    hits.append(hoverable(hit, ro, x.read, x.tap));
  });
  g.append(marks);
  if (ref && ref.v > 0) {
    const ry = y(ref.v);
    g.append(s('line', { x1: padL, x2: W - padR, y1: ry, y2: ry, class: 'refline' }));
    g.append(s('text', { x: padL + 3, y: ry - 4, class: 'reflab', 'text-anchor': 'start' }, ref.label));
  }
  g.append(labels, hits);
  return g;
}

// ---------- 1. trend in napoved ----------
function trendCard(rows, range, has, allMonths, sel) {
  const f = C.st.f;
  const series = A.monthly(sel(['month']), range, has);
  const withData = series.filter((x) => x.has);
  const avg = withData.length ? withData.reduce((a, x) => a + x.exp, 0) / withData.length : 0;
  const last = allMonths.at(-1);
  const latestView = range.at(-1) === last;

  // Napoved je neodvisna od izbranega obdobja: zadnjih 12 mesecev do zadnjega izpiska, isti filtri (razen meseca in dneva).
  const fRange = periodRange(allMonths, '12');
  const fRows = A.filterRows(A.facts(C.tx, { catMap: C.catMap, aliases: C.aliases, range: fRange, account: C.st.account }), f, ['month', 'day']);
  const fSeries = A.monthly(fRows, fRange, allMonths);
  const cov = A.coverage(C.batches, last, C.st.account);
  const partial = cov && cov.partial ? cov : null;
  const profile = partial ? A.dayProfile(fRows.filter((r) => r.month !== partial.month)) : null;
  const fc = A.forecast(fSeries, { partial, profileCum: profile?.cum });

  const axis = (m) => (series.length > 13 ? C.monthShortYear(m) : C.monthShort(m));
  const items = series.map((x) => {
    const isPart = fc?.partial && latestView && x.month === fc.partial.month;
    const read = isPart
      ? `${C.monthName(x.month)} do ${partial.day}. dne: ${money(x.exp)} · ocena za cel mesec ${m0(fc.partial.mid)} (${m0(fc.partial.lo)}–${m0(fc.partial.hi)})`
      : `${C.monthName(x.month)}: ${x.has ? `${money(x.exp)} · ${cmpAvg(x.exp, avg)}` : 'ni podatkov'}`;
    return {
      key: x.month, label: axis(x.month), v: x.exp, has: x.has, sel: f.month === x.month, dim: !!f.month && f.month !== x.month,
      kind: isPart ? 'part' : 'act', mid: isPart ? fc.partial.mid : null, lo: isPart ? fc.partial.lo : null, hi: isPart ? fc.partial.hi : null,
      read, tap: x.has ? () => setFilter('month', x.month) : null,
      valText: f.month === x.month ? m0(x.exp) : null,
    };
  });
  if (fc && latestView) {
    fc.points.forEach((p, i) => items.push({
      key: p.month, label: axis(p.month), kind: 'fc', v: 0, mid: p.mid, lo: p.lo, hi: p.hi,
      read: `Napoved za ${C.monthName(p.month)}: okoli ${m0(p.mid)} (verjetno ${m0(p.lo)}–${m0(p.hi)})`,
      valText: i === 0 && !f.month ? `~${m0(p.mid)}` : null,
    }));
  }
  if (!f.month && !items.some((x) => x.valText)) {
    const lastAct = [...items].reverse().find((x) => x.has && x.kind !== 'fc');
    if (lastAct) lastAct.valText = m0(lastAct.v);
  }

  const def = f.month
    ? items.find((x) => x.key === f.month)?.read || ''
    : fc && latestView ? `Napoved za ${C.monthName(fc.points[0].month)}: okoli ${m0(fc.mid)} (verjetno ${m0(fc.lo)}–${m0(fc.hi)})`
    : `Povprečno ${m0(avg)} na mesec`;
  const ro = readout(def);

  // Ocena za leto
  let yearNote = null;
  if (fc || last.endsWith('-12')) {
    const y = Number(last.slice(0, 4));
    const yMonths = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
    const pMonths = yMonths.map((m) => `${y - 1}${m.slice(4)}`);
    const yr = A.filterRows(A.facts(C.tx, { catMap: C.catMap, aliases: C.aliases, range: [...pMonths, ...yMonths], account: C.st.account }), f, ['month', 'day']);
    const ser = A.monthly(yr, [...pMonths, ...yMonths], allMonths);
    const prevSer = ser.slice(0, 12);
    const prevTotal = prevSer.every((x) => x.has) ? prevSer.reduce((a, x) => a + x.exp, 0) : null;
    const yp = A.yearProjection(ser.slice(12), fc, last, prevTotal);
    if (yp.projected !== null) {
      const vs = yp.vsPrev !== null ? ` Lani: ${m0(prevTotal)} (${yp.vsPrev >= 0 ? '+' : '−'}${Math.abs(Math.round(yp.vsPrev * 100))}${NB}%).` : '';
      yearNote = yp.complete
        ? h('p', { class: 'an-note' }, h('strong', {}, `Leto ${yp.year}: ${m0(yp.projected)}.`), vs)
        : h('p', { class: 'an-note' }, h('strong', {}, `Leto ${yp.year}: do zdaj ${m0(yp.ytd)}, ocena do konca leta ${m0(yp.projected)}`), ` (${m0(yp.lo)}–${m0(yp.hi)}).`, vs);
    }
  }

  const rowsT = series.map((x) => [monthShortY(x.month), x.has ? money(x.exp) : '–', x.has ? money(x.inc) : '–']);
  if (fc && latestView) fc.points.forEach((p) => rowsT.push([`${monthShortY(p.month)} (napoved)`, `${m0(p.mid)} (${m0(p.lo)}–${m0(p.hi)})`, '–']));
  return card('Poraba po mesecih in napoved', null,
    ro,
    colChart({ items, ref: withData.length > 1 ? { v: avg, label: `povprečje ${m0(avg)}` } : null, ro, aria: 'Poraba po mesecih z napovedjo' }),
    h('div', { class: 'an-legend' },
      h('span', {}, h('i', { class: 'lg lg-bar' }), 'poraba'),
      fc && latestView ? h('span', {}, h('i', { class: 'lg lg-fc' }), 'napoved z razponom') : null,
      withData.length > 1 ? h('span', {}, h('i', { class: 'lg lg-ref' }), 'povprečje') : null,
    ),
    yearNote,
    fc ? h('p', { class: 'muted small' }, `Napoved: mediana zadnjih ${nMes(fc.n)}, razpon med 25. in 75. percentilom${partial ? '; delni mesec po tvojem običajnem ritmu porabe v mesecu' : ''}. Tapni stolpec za filter meseca.`)
      : h('p', { class: 'muted small' }, latestView ? 'Za napoved potrebujem vsaj 3 cele mesece podatkov. Tapni stolpec za filter meseca.' : 'Napoved je na voljo za obdobja do zadnjega izpiska. Tapni stolpec za filter meseca.'),
    dataTable(['Mesec', 'Poraba', 'Prihodki'], rowsT),
  );
}

// ---------- 2. denarni tok (waterfall) ----------
function flowCard(rows, f) {
  const wf = A.waterfall(rows, { top: 7 });
  if (!wf.steps.length && !wf.income) return card('Denarni tok', null, h('p', { class: 'muted' }, 'Ni podatkov za ta filter.'));
  const withIncome = wf.income > 0;
  const lo = withIncome ? Math.min(0, wf.min) : 0;
  const hi = withIncome ? Math.max(1, wf.max) : Math.max(1, ...wf.steps.map((x) => Math.abs(x.v)));
  const span = hi - lo || 1;
  const pos = (v) => ((v - lo) / span) * 100;
  const def = withIncome
    ? `Prihodki ${m0(wf.income)} − poraba ${m0(wf.spend)} = ostane ${m0(wf.net)}${wf.income > 0 ? ` (${pct(wf.net / wf.income)})` : ''}`
    : `Poraba ${m0(wf.spend)} po kategorijah`;
  const ro = readout(def);
  const bar = (a, b, cls) => h('span', { class: 'wf-track' }, h('span', { class: `wf-bar ${cls}`, style: { left: `${Math.min(pos(a), pos(b))}%`, width: `${Math.max(0.6, Math.abs(pos(b) - pos(a)))}%` } }));
  const row = ({ name, val, a, b, cls, read, tap = null, selected = false, dim = false }) => {
    const el = h(tap ? 'button' : 'div', { class: `wf-row${selected ? ' sel' : ''}${dim ? ' dim' : ''}${tap ? '' : ' static'}`, type: tap ? 'button' : null, 'aria-pressed': tap ? (selected ? 'true' : 'false') : null, 'aria-label': tap ? read : null },
      h('span', { class: 'wf-name' }, name), h('span', { class: 'wf-val' }, val), bar(a, b, cls));
    return hoverable(el, ro, read, tap);
  };
  const share = (v) => (wf.spend > 0 ? `${pct(v / wf.spend)} porabe` : '');
  const list = [];
  if (withIncome) list.push(row({ name: 'Prihodki', val: m0(wf.income), a: 0, b: wf.income, cls: 'inc', read: `Prihodki: ${money(wf.income)}` }));
  for (const x of wf.steps) {
    const isOther = x.cat === A.OTHER;
    const name = isOther ? `Ostalo (${x.cats.length})` : catLabel(x.cat);
    const read = x.up
      ? `${name}: neto priliv ${money(-x.v)} (vračila so večja od stroškov)`
      : `${name}: ${money(x.v)} · ${share(x.v)}${withIncome ? ` · ${pct(x.v / wf.income)} prihodkov` : ''}`;
    list.push(row({
      name, val: x.up ? `+${m0(-x.v)}` : `−${m0(x.v)}`,
      a: withIncome ? x.start : 0, b: withIncome ? x.end : Math.abs(x.v),
      cls: x.up ? 'up' : 'exp', read,
      tap: isOther ? null : () => setFilter('cat', x.cat),
      selected: f.cat === x.cat, dim: !!f.cat && f.cat !== x.cat,
    }));
  }
  if (withIncome) list.push(row({ name: wf.net < 0 ? 'Primanjkljaj' : 'Ostane', val: `${wf.net > 0 ? '+' : wf.net < 0 ? '−' : ''}${m0(Math.abs(wf.net))}`, a: 0, b: wf.net, cls: wf.net < 0 ? 'neg' : 'net', read: `${wf.net < 0 ? 'Primanjkljaj' : 'Ostane'}: ${money(wf.net)}` }));
  const t = [];
  if (withIncome) t.push(['Prihodki', money(wf.income)]);
  for (const x of wf.steps) t.push([x.cat === A.OTHER ? `Ostalo (${x.cats.map(catLabel).join(', ')})` : catLabel(x.cat), money(-x.v)]);
  if (withIncome) t.push(['Ostane', money(wf.net)]);
  return card(withIncome ? 'Denarni tok' : 'Poraba po kategorijah', withIncome ? 'Od prihodkov do tega, kar ostane. Tapni kategorijo za filter.' : 'Tapni kategorijo za filter.',
    ro, h('div', { class: 'wf' }, list), dataTable(['Postavka', 'Znesek'], t));
}

// ---------- 3. kategorije skozi čas (small multiples) ----------
function miniSpark(series, selIdx) {
  const W = 140;
  const H = 34;
  const n = series.length;
  const band = W / Math.max(n, 1);
  const bw = Math.max(2, Math.min(10, band * 0.7));
  const max = Math.max(1, ...series.map((v) => v || 0));
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sm-spark', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
  series.forEach((v, i) => {
    const x = i * band + (band - bw) / 2;
    if (v === null) g.append(s('rect', { x, y: H - 1.5, width: bw, height: 1.5, class: 'sp-none' }));
    else if (v > 0) {
      const hh = Math.max(1.5, (v / max) * (H - 3));
      g.append(s('rect', { x, y: H - hh, width: bw, height: hh, rx: Math.min(1.5, bw / 2), class: i === selIdx ? 'sp-sel' : 'sp' }));
    }
  });
  return g;
}

function changeTag(ch) {
  if (!ch) return h('span', { class: 'chg flat' }, '–');
  if (ch.isNew) return h('span', { class: 'chg up' }, 'novo');
  if (ch.once) return h('span', { class: 'chg flat' }, 'enkratno');
  const p = Math.round(ch.pct * 100);
  if (Math.abs(p) < 5) return h('span', { class: 'chg flat' }, '≈');
  return h('span', { class: `chg ${p > 0 ? 'up' : 'down'}` }, `${p > 0 ? '↑' : '↓'}${NB}${Math.abs(p)}${NB}%`);
}

function multiplesCard(rows, range, has, f) {
  const cs = A.categorySeries(rows, range, has);
  if (!cs.length) return card('Kategorije skozi čas', null, h('p', { class: 'muted' }, 'Ni podatkov za ta filter.'));
  const selIdx = f.month ? range.indexOf(f.month) : range.length - 1;
  const show = C.st.smAll ? cs : cs.slice(0, 8);
  const ro = readout(f.cat ? `${catLabel(f.cat)}: tapni znova za odstranitev filtra` : 'Vsak mini graf ima svoje merilo – pokaže obliko trenda.');
  const tiles = show.map((c) => {
    const ch = c.change;
    const chText = !ch ? 'premalo podatkov za primerjavo' : ch.isNew ? 'nova kategorija' : `${Math.round(ch.pct * 100) >= 0 ? '+' : '−'}${Math.abs(Math.round(ch.pct * 100))}${NB}% (${ch.label})`;
    const read = `${catLabel(c.cat)}: ${money(c.total)} skupaj, ${money(c.avg)} na mesec, ${chText}`;
    return hoverable(h('button', { class: `sm${f.cat === c.cat ? ' sel' : ''}${f.cat && f.cat !== c.cat ? ' dim' : ''}`, type: 'button', 'aria-pressed': f.cat === c.cat ? 'true' : 'false', 'aria-label': read },
      h('span', { class: 'sm-name' }, catLabel(c.cat)),
      h('span', { class: 'sm-row' }, h('span', { class: 'sm-val' }, m0(c.total)), changeTag(ch)),
      miniSpark(c.series, selIdx),
    ), ro, read, () => setFilter('cat', c.cat));
  });
  return card('Kategorije skozi čas', 'Puščica: zadnji 3 meseci proti prejšnjim 3. Tapni kategorijo za filter.',
    ro,
    h('div', { class: 'sm-grid' }, tiles),
    cs.length > 8 ? h('button', { class: 'linkbtn more', type: 'button', onclick: () => { C.st.smAll = !C.st.smAll; C.rerender(); } }, C.st.smAll ? 'Pokaži manj' : `Pokaži vse (${cs.length})`) : null,
    dataTable(['Kategorija', 'Skupaj', 'Na mesec', 'Sprememba'], cs.map((c) => [catLabel(c.cat), money(c.total), money(c.avg), c.change?.pct != null ? `${Math.round(c.change.pct * 100)}${NB}%` : c.change?.isNew ? 'novo' : '–'])),
  );
}

// ---------- matrika kategorija × mesec ----------
function matrixCard(rows, range, has, f) {
  const mx = A.matrix(rows, range, has);
  if (mx.rows.length < 1 || mx.cols.length < 2) return null;
  const dimCol = (m) => (f.month && f.month !== m ? ' dim' : '');
  const ro = readout(f.cat && f.month ? `${catLabel(f.cat)}, ${C.monthName(f.month)}: tapni celico znova za odstranitev filtra` : 'Močnejša barva: mesec je bil za to kategorijo dražji kot običajno.');
  const both = (cat, month) => {
    const on = C.st.f.cat === cat && C.st.f.month === month;
    C.st.f = { ...C.st.f, cat: on ? null : cat, month: on ? null : month };
    C.st.txShow = 15;
    C.rerender();
  };
  const table = h('table', { class: 'mx' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', class: 'mx-cat' }, 'EUR'),
      mx.cols.map((m) => h('th', { scope: 'col', class: `num${f.month === m ? ' sel' : ''}${dimCol(m)}` }, h('button', { type: 'button', 'aria-label': `Filter: ${C.monthName(m)}`, onclick: () => setFilter('month', m) }, C.monthShortYear(m)))),
      h('th', { scope: 'col', class: 'num tot' }, 'Skupaj'))),
    h('tbody', {}, mx.rows.map((r) => h('tr', { class: f.cat && f.cat !== r.cat ? 'dim' : null },
      h('th', { scope: 'row', class: `mx-cat${f.cat === r.cat ? ' sel' : ''}` }, h('button', { type: 'button', onclick: () => setFilter('cat', r.cat) }, catLabel(r.cat))),
      r.cells.map((c) => {
        const read = `${catLabel(r.cat)}, ${C.monthName(c.month)}: ${money(c.v)}, povprečje ${money(r.avg)}`;
        return h('td', { class: `num l${c.level}${f.cat === r.cat && f.month === c.month ? ' sel' : ''}${dimCol(c.month)}` },
          c.v ? hoverable(h('button', { type: 'button', 'aria-label': read }, mInt(c.v)), ro, read, () => both(r.cat, c.month)) : '–');
      }),
      h('td', { class: 'num tot' }, mInt(r.total))))),
    h('tfoot', {}, h('tr', {}, h('th', { scope: 'row', class: 'mx-cat' }, 'Skupaj'), mx.totals.map((v, i) => h('td', { class: `num${dimCol(mx.cols[i])}` }, mInt(v))), h('td', { class: 'num tot' }, mInt(mx.total)))),
  );
  return card('Matrika: kategorije po mesecih', 'V celih evrih. Tapni celico za filter kategorije in meseca.', ro, h('div', { class: 'mx-wrap', tabindex: '0', role: 'region', 'aria-label': 'Matrika kategorij po mesecih' }, table));
}

// ---------- stanje na računih ----------
function balanceCard(range) {
  const accounts = C.st.account ? [C.st.account] : C.accounts.filter((a) => C.balances.has(a));
  if (!accounts.length) return null;
  let used = accounts;
  let line = balanceLine(C.balances, used, range);
  let note = '';
  const known = (l) => l.filter((p) => p.v !== null).length;
  // Skupno stanje je znano le za dneve, ko imajo izpisek vsi računi; če je teh malo, pokažemo glavni račun.
  if (accounts.length > 1) {
    const mainLine = balanceLine(C.balances, [accounts[0]], range);
    if (known(line) < known(mainLine) * 0.5) {
      used = [accounts[0]];
      line = mainLine;
      note = `Samo ${C.accountName(accounts[0])}: za druge račune manjka preveč izpiskov.`;
    } else if (known(line) < known(mainLine)) note = 'Črta je prekinjena, kjer izpisek enega od računov manjka.';
  }
  const pts = line.map((p, i) => ({ ...p, i })).filter((p) => p.v !== null);
  if (pts.length < 2) return null;
  const last = pts.at(-1);
  const min = pts.reduce((a, p) => (p.v < a.v ? p : a));
  const max = pts.reduce((a, p) => (p.v > a.v ? p : a));
  const label = used.length > 1 ? 'Skupaj' : C.accountName(used[0]);
  const read = (p) => `${dateLabel(p.date)}: ${money(p.v)}`;
  const ro = readout(`${label}, ${dateLabel(last.date)}: ${money(last.v)}. Najnižje ${m0(min.v)} (${dateLabel(min.date)}).`);
  const ends = [];
  for (const m of range) {
    const inM = pts.filter((p) => p.date.startsWith(m));
    if (inM.length) ends.push([monthShortY(m), money(inM.at(-1).v), money(Math.min(...inM.map((p) => p.v)))]);
  }
  return h('section', { class: 'card an-card', id: 'an-stanje' }, h('h3', {}, 'Stanje na računih'),
    h('p', { class: 'muted small an-sub' }, `${used.length > 1 ? `${used.map(C.accountName).join(' + ')}. ` : ''}Ob koncu dneva, iz izpiskov. Filtri kategorij tu ne veljajo.`),
    ro, balanceChart(line, { min, max, last, read, ro }),
    note ? h('p', { class: 'muted small' }, note) : null,
    dataTable(['Mesec', 'Konec meseca', 'Najnižje'], ends));
}

function balanceChart(line, { min, max, last, read, ro }) {
  const W = 340;
  const H = 180;
  const padL = 44;
  const padR = 8;
  const top = 16;
  const bottom = H - 22;
  const n = line.length;
  const lo0 = Math.min(0, min.v);
  const step = niceStep(Math.max(100, max.v - lo0), 4);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.max(step, Math.ceil(max.v / step) * step);
  const x = (i) => padL + (i / Math.max(1, n - 1)) * (W - padL - padR);
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'an-svg curve', role: 'img', tabindex: '0', 'aria-label': `Stanje na računih po dnevih. ${ro.textContent}` });
  for (let t = lo; t <= hi + 1; t += step) {
    g.append(s('line', { x1: padL, x2: W - padR, y1: y(t), y2: y(t), class: t === 0 ? 'axis' : 'grid' }));
    g.append(s('text', { x: padL - 5, y: y(t) + 3.5, class: 'tick', 'text-anchor': 'end' }, mAxis(t)));
  }
  // oznake mesecev na prvi dan v mesecu
  const firsts = line.map((p, i) => ({ p, i })).filter(({ p }) => p.date.endsWith('-01'));
  const every = Math.ceil(firsts.length / 6);
  firsts.forEach(({ p, i }, k) => { if (k % every === 0 && x(i) < W - 24) g.append(s('text', { x: x(i), y: H - 7, class: 'xlab', 'text-anchor': 'start' }, firsts.length > 12 ? C.monthShortYear(p.date.slice(0, 7)) : C.monthShort(p.date.slice(0, 7)))); });
  // stopničasta črta: stanje velja do naslednje spremembe; dnevi brez podatkov jo prekinejo
  let d = '';
  let prev = null;
  line.forEach((p, i) => {
    if (p.v === null) { prev = null; return; }
    if (prev === null) d += `M${x(i).toFixed(1)},${y(p.v).toFixed(1)}`;
    else if (p.v !== prev) d += `H${x(i).toFixed(1)}V${y(p.v).toFixed(1)}`;
    else if (i === n - 1 || line[i + 1].v === null) d += `H${x(i).toFixed(1)}`;
    prev = p.v;
  });
  g.append(s('path', { d, class: 'line bal' }));
  g.append(s('circle', { cx: x(min.i), cy: y(min.v), r: 4.5, class: 'mk low' }));
  g.append(s('circle', { cx: x(last.i), cy: y(last.v), r: 4.5, class: 'mk' }));
  const below = y(min.v) + 16 < bottom;
  g.append(s('text', { x: Math.min(Math.max(x(min.i), padL + 24), W - 34), y: below ? y(min.v) + 15 : y(min.v) - 9, class: 'mklab', 'text-anchor': 'middle' }, m0(min.v)));
  const cross = s('line', { y1: top, y2: bottom, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { r: 4.5, class: 'mk cross-dot', visibility: 'hidden' });
  g.append(cross, dot);
  const pts = line.map((p, i) => ({ ...p, i })).filter((p) => p.v !== null);
  let cur = -1;
  const place = (k) => {
    cur = Math.max(0, Math.min(pts.length - 1, k));
    const p = pts[cur];
    for (const [el, a, v] of [[cross, 'x1', x(p.i)], [cross, 'x2', x(p.i)], [dot, 'cx', x(p.i)], [dot, 'cy', y(p.v)]]) el.setAttribute(a, v);
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('visibility', 'visible');
    show(ro, read(p));
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
    reset(ro);
  };
  const nearest = (e) => {
    const r = g.getBoundingClientRect();
    const at = ((((e.clientX - r.left) / r.width) * W - padL) / (W - padL - padR)) * (n - 1);
    let a = 0;
    let b = pts.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (pts[m].i < at) a = m + 1;
      else b = m;
    }
    return a > 0 && Math.abs(pts[a - 1].i - at) < Math.abs(pts[a].i - at) ? a - 1 : a;
  };
  g.addEventListener('pointermove', (e) => place(nearest(e)));
  g.addEventListener('pointerdown', (e) => place(nearest(e)));
  g.addEventListener('pointerleave', hide);
  g.addEventListener('blur', hide);
  g.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    place(cur < 0 ? pts.length - 1 : cur + (e.key === 'ArrowRight' ? 1 : -1));
  });
  return g;
}

// ---------- krivulja (Pareto, ritem meseca) ----------
function curveChart({ pts, xMax, ro, aria, refs = [], marker = null, diagonal = false, xTicks = [], fmtX, H = 160 }) {
  const W = 340;
  const padL = 40;
  const padR = 10;
  const top = 12;
  const bottom = H - 22;
  const x = (v) => padL + (v / xMax) * (W - padL - padR);
  const y = (v) => bottom - v * (bottom - top);
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'an-svg curve', role: 'img', 'aria-label': aria, tabindex: '0' });
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    g.append(s('line', { x1: padL, x2: W - padR, y1: y(t), y2: y(t), class: t ? 'grid' : 'axis' }));
    if (t === 0 || t === 0.5 || t === 1) g.append(s('text', { x: padL - 5, y: y(t) + 3.5, class: 'tick', 'text-anchor': 'end' }, pct(t)));
  }
  for (const t of xTicks) g.append(s('text', { x: x(t), y: H - 7, class: 'xlab', 'text-anchor': 'middle' }, fmtX(t)));
  if (diagonal) g.append(s('line', { x1: x(0), y1: y(0), x2: x(xMax), y2: y(1), class: 'refline' }));
  for (const r of refs) {
    g.append(s('line', { x1: padL, x2: W - padR, y1: y(r.v), y2: y(r.v), class: 'refline' }));
    g.append(s('text', { x: W - padR, y: y(r.v) - 4, class: 'reflab', 'text-anchor': 'end' }, r.label));
  }
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
  g.append(s('path', { d: `${d} L${x(pts.at(-1).x).toFixed(1)},${y(0)} L${x(pts[0].x).toFixed(1)},${y(0)} Z`, class: 'area' }));
  g.append(s('path', { d, class: 'line' }));
  if (marker) {
    g.append(s('circle', { cx: x(marker.x), cy: y(marker.y), r: 4.5, class: 'mk' }));
    if (marker.label) g.append(s('text', { x: Math.min(x(marker.x) + 8, W - 120), y: y(marker.y) + 14, class: 'mklab' }, marker.label));
  }
  const cross = s('line', { y1: top, y2: bottom, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { r: 4.5, class: 'mk cross-dot', visibility: 'hidden' });
  g.append(cross, dot);
  let cur = -1;
  const place = (i) => {
    cur = Math.max(0, Math.min(pts.length - 1, i));
    const p = pts[cur];
    cross.setAttribute('x1', x(p.x));
    cross.setAttribute('x2', x(p.x));
    dot.setAttribute('cx', x(p.x));
    dot.setAttribute('cy', y(p.y));
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('visibility', 'visible');
    show(ro, p.read);
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
    reset(ro);
  };
  const near = (e) => {
    const r = g.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    const xv = ((vx - padL) / (W - padL - padR)) * xMax;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(p.x - xv) < Math.abs(pts[best].x - xv)) best = i; });
    return best;
  };
  g.addEventListener('pointermove', (e) => place(near(e)));
  g.addEventListener('pointerdown', (e) => place(near(e)));
  g.addEventListener('pointerleave', hide);
  g.addEventListener('blur', hide);
  g.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      place(cur < 0 ? 0 : cur + (e.key === 'ArrowRight' ? 1 : -1));
    }
  });
  return g;
}

// ---------- 4. Pareto prejemnikov ----------
function paretoCard(rows, f) {
  const pp = A.pareto(rows);
  if (!pp.n) return card('Prejemniki (Pareto)', null, h('p', { class: 'muted' }, 'Ni porabe za ta filter.'));
  const p80 = pp.n ? pp.n80 / pp.n : 0;
  const summary = pp.n > 1
    ? `${nPrej(pp.n80)} od ${pp.n} (${pct(p80)}) naredi 80${NB}% porabe.`
    : 'Vsa poraba je pri enem prejemniku.';
  const selItem = f.gkey ? pp.list.find((m) => m.gkey === f.gkey) : null;
  const ro = readout(selItem ? `${selItem.name}: ${money(selItem.spend)} · ${pct(selItem.share)} porabe · razred ${selItem.cls}` : summary);

  // segmentirana vrstica ABC
  const segs = ['A', 'B', 'C'].filter((k) => pp.classes[k].n);
  const seg = h('div', { class: 'abc', role: 'img', 'aria-label': segs.map((k) => `Razred ${k}: ${pct(pp.classes[k].share)} porabe, ${nPrej(pp.classes[k].n)}`).join('; ') },
    segs.map((k) => {
      const c = pp.classes[k];
      const w = c.share * 100;
      return hoverable(h('span', { class: `abc-seg abc-${k.toLowerCase()}`, style: { width: `${Math.max(w, 0.8)}%` } }, w >= 20 ? `${k} ${pct(c.share)}` : ''), ro, `Razred ${k}: ${money(c.spend)} (${pct(c.share)} porabe) pri ${nPrej(c.n)}`);
    }));
  const legend = h('div', { class: 'an-legend abc-legend' },
    segs.map((k) => h('span', {}, h('i', { class: `lg abc-${k.toLowerCase()}` }), `${k}: ${nPrej(pp.classes[k].n)}`)));

  const pts = [{ x: 0, y: 0, read: summary }, ...pp.list.map((m) => ({ x: m.rank, y: m.cum, read: `Prvih ${nPrej(m.rank)}: ${pct(m.cum)} porabe (zadnji: ${m.name})` }))];
  const mk = selItem ? { x: selItem.rank, y: selItem.cum, label: `${selItem.rank}. ${selItem.name}` } : pp.n > 1 ? { x: pp.n80, y: pp.list[pp.n80 - 1].cum, label: nPrej(pp.n80) } : null;
  const xt = [1, pp.n];
  if (pp.n80 - 1 > pp.n * 0.1 && pp.n - pp.n80 > pp.n * 0.1) xt.push(pp.n80);
  const curve = pp.n > 2 ? curveChart({ pts, xMax: pp.n, ro, aria: `Kumulativni delež porabe po prejemnikih. ${summary}`, refs: [{ v: 0.8, label: '80 %' }], marker: mk, xTicks: xt, fmtX: (v) => String(v) }) : null;

  const lim = C.st.parAll ? 40 : 10;
  const top1 = pp.list[0].spend;
  const listEl = h('ol', { class: 'par-list' }, pp.list.slice(0, lim).map((m) => {
    const read = `${m.rank}. ${m.name}: ${money(m.spend)} · ${nTx(m.count)} · ${pct(m.share)} porabe · kumulativa ${pct(m.cum)} · razred ${m.cls}`;
    return h('li', {}, hoverable(h('button', { type: 'button', class: `par-row${f.gkey === m.gkey ? ' sel' : ''}${f.gkey && f.gkey !== m.gkey ? ' dim' : ''}`, 'aria-pressed': f.gkey === m.gkey ? 'true' : 'false', 'aria-label': read },
      h('span', { class: 'par-rank' }, `${m.rank}.`),
      h('span', { class: 'par-name' }, m.name),
      h('span', { class: `abc-badge abc-${m.cls.toLowerCase()}` }, m.cls),
      h('span', { class: 'par-val' }, m0(m.spend)),
      h('span', { class: 'par-bar' }, h('span', { style: { width: `${Math.max(1, (m.spend / top1) * 100)}%` } })),
      h('span', { class: 'par-cum muted small' }, pct(m.cum)),
    ), ro, read, () => setFilter('gkey', m.gkey)));
  }));
  return card('Prejemniki (Pareto)', 'A: prvih 80 % porabe · B: naslednjih 15 % · C: ostalo. Tapni prejemnika za filter.',
    ro, seg, legend, curve, listEl,
    pp.n > 10 ? h('button', { class: 'linkbtn more', type: 'button', onclick: () => { C.st.parAll = !C.st.parAll; C.rerender(); } }, C.st.parAll ? 'Pokaži manj' : `Pokaži več (${Math.min(40, pp.n)})`) : null,
    dataTable(['Prejemnik', 'Znesek', 'Delež', 'Kumulativa', 'Razred'], pp.list.slice(0, 100).map((m) => [`${m.rank}. ${m.name}`, money(m.spend), pct(m.share), pct(m.cum), m.cls])),
  );
}

// ---------- 5. ritem: dnevi v tednu in profil meseca ----------
function rhythmCard(rowsWd, rowsProfile, has, f) {
  const months = f.month ? [f.month] : has;
  const wk = A.weekdays(rowsWd, months, f.day);
  const peak = wk.list.reduce((a, x) => (x.avg > a.avg ? x : a), wk.list[0]);
  const ro = readout(f.wd !== null
    ? `${A.WD_LONG[f.wd]}: povprečno ${money(Math.round(wk.list[f.wd].avg))} na dan`
    : wk.mean > 0 ? `Najdražji dan je ${A.WD_LONG[peak.wd]}: povprečno ${m0(peak.avg)} (${cmpAvg(peak.avg, wk.mean)})` : 'Ni porabe za ta filter.');
  const items = wk.list.map((x) => ({
    key: x.wd, label: A.WD_SHORT[x.wd], v: x.avg, sel: f.wd === x.wd, dim: f.wd !== null && f.wd !== x.wd,
    read: `${A.WD_LONG[x.wd]}: povprečno ${money(Math.round(x.avg))} na dan · ${nTx(x.count)} · skupaj ${money(x.total)}`,
    tap: () => setFilter('wd', x.wd),
    valText: (f.wd === null ? x.wd === peak.wd : f.wd === x.wd) && x.avg > 0 ? m0(x.avg) : null,
  }));
  const wkChart = colChart({ items, ref: wk.mean > 0 ? { v: wk.mean, label: `povprečje ${m0(wk.mean)}/dan` } : null, ro, aria: 'Povprečna poraba po dnevih v tednu', H: 170 });

  const dp = A.dayProfile(rowsProfile);
  const ro2 = readout(dp.total > 0 ? `Polovico mesečne porabe opraviš do ${dp.half}. dne v mesecu.` : 'Ni porabe za ta filter.');
  const pts = [{ x: 0, y: 0, read: ro2.dataset.def }, ...dp.cum.map((c, i) => ({ x: i + 1, y: c, read: `Do ${i + 1}. dne: ${pct(c)} mesečne porabe (enakomerno bi bilo ${pct((i + 1) / 31)})` }))];
  const curve = dp.total > 0 ? curveChart({ pts, xMax: 31, ro: ro2, aria: `Kumulativni delež porabe po dnevih v mesecu. ${ro2.dataset.def}`, diagonal: true, marker: { x: dp.half, y: dp.cum[dp.half - 1], label: `50 % do ${dp.half}. dne` }, xTicks: [1, 10, 20, 31], fmtX: (v) => `${v}.` }) : null;

  return card('Kdaj porabiš', 'Po dnevu plačila. Tapni dan v tednu za filter.',
    h('h4', { class: 'an-h4' }, 'Dnevi v tednu'),
    ro, wkChart,
    dataTable(['Dan', 'Na dan', 'Skupaj', 'Transakcij'], wk.list.map((x) => [A.WD_LONG[x.wd], money(Math.round(x.avg)), money(x.total), String(x.count)])),
    h('h4', { class: 'an-h4' }, 'Ritem meseca'),
    ro2, curve,
    curve ? h('div', { class: 'an-legend' }, h('span', {}, h('i', { class: 'lg lg-line' }), 'tvoja poraba'), h('span', {}, h('i', { class: 'lg lg-ref' }), 'enakomerno po dnevih')) : null,
    dp.total > 0 ? dataTable(['Dan v mesecu', 'Delež', 'Kumulativa'], dp.byDay.map((v, i) => [`${i + 1}.`, pct(v / dp.total), pct(dp.cum[i])])) : null,
  );
}

// ---------- 6. koledar ----------
function calendarCard(rows, range, f) {
  const months = range.slice(-24);
  const hm = A.heatmap(rows, months);
  const selDay = f.day ? hm.grid.flatMap((g) => g.days).find((d) => d && d.date === f.day) : null;
  const ro = readout(selDay ? `${dateLabel(selDay.date)}: ${money(selDay.v)} · ${nTx(selDay.count)}` : hm.max > 0 ? 'Tapni dan za filter, mesec za filter meseca.' : 'Ni porabe za ta filter.');
  const W = 340;
  const padL = 44;
  const rowH = 13;
  const top = 14;
  const cw = (W - padL - 2) / 31;
  const H = top + months.length * rowH + 4;
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'an-svg heat', role: 'group', 'aria-label': 'Koledar porabe po dnevih' });
  for (const d of [1, 5, 10, 15, 20, 25, 31]) g.append(s('text', { x: padL + (d - 0.5) * cw, y: 9, class: 'tick', 'text-anchor': 'middle' }, String(d)));
  hm.grid.forEach((row, ri) => {
    const yy = top + ri * rowH;
    const mSel = f.month === row.month;
    const lab = s('text', { x: padL - 6, y: yy + rowH - 4, class: `mlab${mSel ? ' sel' : ''}${f.month && !mSel ? ' dim' : ''}`, 'text-anchor': 'end', tabindex: '0', role: 'button', 'aria-pressed': mSel ? 'true' : 'false', 'aria-label': `${C.monthName(row.month)}: ${money(row.total)}` }, C.monthShortYear(row.month));
    g.append(hoverable(lab, ro, `${C.monthName(row.month)}: ${money(row.total)}`, () => setFilter('month', row.month)));
    row.days.forEach((d, di) => {
      if (!d) return;
      const b = A.binOf(d.v, hm.thresholds);
      const isSel = f.day === d.date;
      const dim = (f.month && !mSel) || (f.day && !isSel);
      const read = `${dateLabel(d.date)}: ${d.v ? `${money(d.v)} · ${nTx(d.count)}` : 'brez porabe'}`;
      const cell = s('rect', { x: padL + di * cw + 0.7, y: yy + 1, width: cw - 1.4, height: rowH - 2, rx: 1.5, class: `hc h${b}${isSel ? ' sel' : ''}${dim ? ' dim' : ''}${d.wd >= 5 ? ' we' : ''}`, tabindex: d.v ? '0' : null, role: d.v ? 'button' : null, 'aria-label': d.v ? read : null, 'aria-pressed': d.v ? (isSel ? 'true' : 'false') : null });
      g.append(hoverable(cell, ro, read, d.v ? () => setFilter('day', d.date) : null));
    });
  });
  const th = hm.thresholds;
  const legend = h('div', { class: 'an-legend heat-legend' },
    h('span', { class: 'muted small' }, '0 €'),
    [0, 1, 2, 3, 4, 5].map((b) => h('i', { class: `hsw h${b}`, title: b === 0 ? '0 €' : b === 1 ? `do ${m0(th[0])}` : b === 5 ? `nad ${m0(th[3])}` : `${m0(th[b - 2])}–${m0(th[b - 1])}` })),
    h('span', { class: 'muted small' }, hm.max ? `do ${m0(hm.max)}` : ''),
  );
  return card('Koledar porabe', range.length > 24 ? 'Zadnjih 24 mesecev. Močnejša barva: več porabe tisti dan.' : 'Močnejša barva: več porabe tisti dan.',
    ro, g, legend,
    dataTable(['Mesec', 'Poraba', 'Najdražji dan'], hm.grid.map((r) => {
      const top1 = r.days.filter(Boolean).reduce((a, d) => (d.v > (a?.v || 0) ? d : a), null);
      return [monthShortY(r.month), money(r.total), top1 ? `${dateLabel(top1.date)} (${money(top1.v)})` : '–'];
    })),
  );
}

// ---------- 7. drill-down: transakcije ----------
function txCard(rows, cur) {
  const list = A.txOfRows(rows).filter((x) => x.exp !== 0 || x.inc !== 0);
  const lim = C.st.txShow || 15;
  const act = A.activeDims(C.st.f).length;
  return h('section', { class: 'card an-card', id: 'an-tx' },
    h('h3', {}, act ? 'Transakcije v filtru' : 'Vse transakcije v obdobju'),
    h('p', { class: 'muted small an-sub' }, `${nTx(list.length)} · poraba ${money(cur.exp)}. Tapni za podrobnosti ali spremembo kategorije.`),
    list.length ? h('ol', { class: 'toplist an-txlist' }, list.slice(0, lim).map((x) => h('li', {}, h('button', { type: 'button', class: 'toprow', onclick: () => C.openTx(x.t) },
      h('span', { class: 'catname' }, C.nameOf(x.t), h('span', { class: 'muted small block' }, `${x.t.date ? dateLabel(x.t.date) : ''} · ${x.t.splits?.length ? 'razdeljeno' : catLabel(x.t.cat && C.catMap[x.t.cat] ? x.t.cat : A.UNC)}`)),
      h('span', {}),
      h('span', { class: `catval${x.inc - x.exp > 0 ? ' pos' : ''}` }, money(x.inc - x.exp)),
    )))) : h('p', { class: 'muted' }, 'Ni transakcij za ta filter.'),
    list.length > lim ? h('button', { class: 'linkbtn more', type: 'button', onclick: () => { C.st.txShow = lim + 30; C.rerender(); } }, `Pokaži več (še ${list.length - lim})`) : null,
  );
}

