// app.js – Poraba: uvoz izpiskov, kategorije, pregled porabe. Vse ostane na telefonu.
import { readPdf } from './pdfload.js';
import { parseStatement } from './parser.js';
import { DEFAULT_CATEGORIES, DEFAULT_RULES, allRules, applyRules, nameKey } from './categorize.js';
import * as db from './db.js';

const VERSION = '2.0.0';
const BACKUP_DAYS = 30;
const PROTECTED_CATS = new Set(['prenosi', 'banka']);
const TYPE_LABEL = { odhodek: 'Odhodek', prihodek: 'Prihodek', prenos: 'Ne šteje' };
const KIND_LABEL = { kartica: 'Kartica', nakazilo: 'Nakazilo', takojsnje: 'Takojšnje plačilo', banka: 'Banka', drugo: 'Drugo' };

const S = {
  cats: [],
  catMap: {},
  rules: [],
  tx: [],
  batches: [],
  meta: {},
  view: 'pregled',
  month: null,
  filter: { q: '', cat: undefined, all: false },
  pending: null,
};

// ---------- pomožne funkcije ----------
const $ = (sel, el = document) => el.querySelector(sel);
const mount = (root, ...kids) => root.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function s(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

const EUR = new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR' });
const money = (c) => EUR.format((c || 0) / 100);
const signed = (c) => (c > 0 ? '+' : '') + money(c);
const ymDate = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1);
};
const monthName = (ym) => new Intl.DateTimeFormat('sl-SI', { month: 'long', year: 'numeric' }).format(ymDate(ym));
const monthShort = (ym) => new Intl.DateTimeFormat('sl-SI', { month: 'short' }).format(ymDate(ym)).replace('.', '');
const fmtDate = (iso) => (iso ? `${+iso.slice(8, 10)}. ${+iso.slice(5, 7)}. ${iso.slice(0, 4)}` : '');
const dayLabel = (iso) => new Intl.DateTimeFormat('sl-SI', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
const addMonths = (ym, n) => {
  const d = ymDate(ym);
  d.setMonth(d.getMonth() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const maskIban = (iban) => (iban ? `${iban.slice(0, 4)} •••• ${iban.slice(-4)}` : '—');
const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86400000) : Infinity);

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2600);
}

function setCats(cats) {
  S.cats = cats.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  S.catMap = Object.fromEntries(S.cats.map((c) => [c.id, c]));
}

const catName = (id) => (id && S.catMap[id] ? S.catMap[id].name : 'Nerazvrščeno');
const months = () => [...new Set(S.tx.map((t) => t.month).filter(Boolean))].sort();

function recategorize() {
  return applyRules(S.tx, allRules(S.rules));
}

// ---------- zagon ----------
async function init() {
  registerSW();
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  $('#pdfpick').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) pickStatement(f);
  });
  $('#jsonpick').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) restoreBackup(f);
  });
  try {
    const [cats, rules, tx, batches, meta] = await Promise.all(['cats', 'rules', 'tx', 'batches', 'meta'].map((st) => db.getAll(st)));
    let c = cats;
    if (!c.length) {
      c = DEFAULT_CATEGORIES.map((x, i) => ({ ...x, order: i }));
      await db.putMany('cats', c);
    }
    setCats(c);
    S.rules = rules;
    S.tx = tx;
    S.batches = batches;
    S.meta = Object.fromEntries(meta.map((m) => [m.k, m.v]));
  } catch (err) {
    $('#main').replaceChildren(h('p', { class: 'card error' }, `Shramba ni dostopna: ${err?.message || err}`));
    return;
  }
  S.month = months().at(-1) || null;
  go('pregled');
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !registerSW.reloaded) {
      registerSW.reloaded = true;
      location.reload();
    }
  });
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

function go(view) {
  S.view = view;
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== `view-${view}`));
  document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  render();
  window.scrollTo(0, 0);
}

function render() {
  ({ pregled: renderPregled, transakcije: renderTx, uvoz: renderUvoz, nastavitve: renderNastavitve })[S.view]();
}

// ---------- izračuni ----------
function monthStats(ym) {
  const list = S.tx.filter((t) => t.month === ym);
  const exp = new Map();
  const inc = new Map();
  let unc = 0;
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (const t of list) {
    const c = S.catMap[t.cat];
    if (c?.type === 'prenos') continue;
    if (!c) {
      unc++;
      if (t.amount < 0) add(exp, null, -t.amount);
      else add(inc, null, t.amount);
    } else if (c.type === 'prihodek') add(inc, c.id, t.amount);
    else add(exp, c.id, -t.amount);
  }
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const sorted = (m) => [...m.entries()].map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  return { list, spend: sum(exp), income: sum(inc), exp: sorted(exp), inc: sorted(inc), unc };
}

function needsBackup() {
  if (!S.tx.length) return false;
  const last = S.meta.lastBackup;
  return !last || (S.meta.lastImport && S.meta.lastImport > last) || daysSince(last) > BACKUP_DAYS;
}

// ---------- skupni gradniki ----------
function monthBar(onChange, allowAll = false) {
  const ms = months();
  const cur = S.month;
  const idx = ms.indexOf(cur);
  const label = allowAll && S.filter.all ? 'Vsi meseci' : cur ? monthName(cur) : '—';
  return h('div', { class: 'monthbar' },
    h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Prejšnji mesec', disabled: (allowAll && S.filter.all) || idx <= 0, onclick: () => { S.month = ms[idx - 1]; onChange(); } }, '‹'),
    h('h2', { class: 'monthlabel' }, label),
    h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Naslednji mesec', disabled: (allowAll && S.filter.all) || idx < 0 || idx >= ms.length - 1, onclick: () => { S.month = ms[idx + 1]; onChange(); } }, '›'),
  );
}

function backupBanner() {
  if (!needsBackup()) return null;
  const last = S.meta.lastBackup;
  const why = !last ? 'Varnostne kopije še nisi naredil.' : S.meta.lastImport > last ? 'Po zadnjem uvozu nisi naredil varnostne kopije.' : `Zadnja varnostna kopija je stara ${daysSince(last)} dni.`;
  return h('div', { class: 'banner' },
    h('p', {}, h('strong', {}, why), ' Podatki so samo na tem telefonu.'),
    h('button', { class: 'btn small', type: 'button', onclick: () => exportBackup() }, 'Izvozi kopijo'),
  );
}

function empty(title, text, action) {
  return h('div', { class: 'card empty' }, h('h2', {}, title), h('p', { class: 'muted' }, text), action);
}

// ---------- PREGLED ----------
function renderPregled() {
  const root = $('#view-pregled');
  if (!S.tx.length) {
    mount(root, empty('Še ni podatkov', 'Uvozi prvi mesečni izpisek iz Bank@Net (PDF). Prebere se samo na tem telefonu.',
      h('button', { class: 'btn primary block', type: 'button', onclick: () => go('uvoz') }, 'Uvozi izpisek')));
    return;
  }
  const st = monthStats(S.month);
  const net = st.income - st.spend;

  const prev = months().filter((m) => m < S.month).slice(-6);
  let compare = null;
  if (prev.length) {
    const avg = Math.round(prev.reduce((a, m) => a + monthStats(m).spend, 0) / prev.length);
    if (avg > 0) {
      const pct = Math.round(((st.spend - avg) / avg) * 100);
      compare = h('p', { class: 'muted small compare' },
        `Poraba je ${Math.abs(pct)} % ${pct >= 0 ? 'večja' : 'manjša'} od povprečja ${prev.length === 1 ? 'prejšnjega meseca' : `prejšnjih ${prev.length} mesecev`} (${money(avg)}).`);
    }
  }

  const maxExp = Math.max(1, ...st.exp.map((e) => e.v));
  const catRow = (e, total, isInc) => h('button', {
    class: `catrow${e.id === null ? ' unc' : ''}`,
    type: 'button',
    onclick: () => openTxFilter(e.id === null ? null : e.id),
  },
  h('span', { class: 'catname' }, e.id === null ? (isInc ? 'Nerazvrščeni prilivi' : 'Nerazvrščeno') : catName(e.id)),
  h('span', { class: 'catval' }, money(e.v)),
  h('span', { class: 'bar' }, h('span', { class: 'fill', style: { width: `${Math.max(1.5, (e.v / (isInc ? Math.max(1, ...st.inc.map((x) => x.v)) : maxExp)) * 100)}%` } })),
  h('span', { class: 'catpct muted' }, total > 0 ? `${Math.round((e.v / total) * 100)} %` : ''),
  );

  mount(root, 
    backupBanner(),
    monthBar(renderPregled),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi hero' }, h('span', { class: 'kpil' }, 'Poraba'), h('span', { class: 'kpiv' }, money(st.spend))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Prihodki'), h('span', { class: 'kpiv' }, money(st.income))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Razlika'), h('span', { class: `kpiv ${net < 0 ? 'neg' : 'pos'}` }, signed(net))),
    ),
    compare,
    st.unc ? h('button', { class: 'callout', type: 'button', onclick: () => openTxFilter(null) },
      h('span', { class: 'callout-icon', 'aria-hidden': 'true' }, '!'),
      h('span', {}, h('strong', {}, `${st.unc} ${st.unc === 1 ? 'transakcija' : st.unc === 2 ? 'transakciji' : st.unc < 5 ? 'transakcije' : 'transakcij'} brez kategorije.`), ' Tapni in jih razvrsti – aplikacija si zapomni izbiro.'),
    ) : null,
    h('div', { class: 'card' },
      h('h3', {}, 'Poraba po kategorijah'),
      st.exp.length ? h('div', { class: 'catlist' }, st.exp.map((e) => catRow(e, st.spend, false))) : h('p', { class: 'muted' }, 'Ta mesec ni odlivov.'),
    ),
    st.inc.length ? h('div', { class: 'card' }, h('h3', {}, 'Prihodki'), h('div', { class: 'catlist' }, st.inc.map((e) => catRow(e, st.income, true)))) : null,
    trendCard(),
  );
}

function trendCard() {
  const ms = months();
  if (!ms.length) return null;
  const last = ms.at(-1);
  const first = ms[0] > addMonths(last, -11) ? ms[0] : addMonths(last, -11);
  const range = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) range.push(m);
  const vals = range.map((m) => ({ m, v: monthStats(m).spend, has: ms.includes(m) }));
  const withData = vals.filter((x) => x.has);
  const avg = withData.length ? withData.reduce((a, x) => a + x.v, 0) / withData.length : 0;
  const max = Math.max(1, ...vals.map((x) => x.v));

  const W = 340;
  const H = 168;
  const top = 22;
  const base = 136;
  const band = W / Math.max(range.length, 6);
  const bw = Math.min(28, band - 8);
  const y = (v) => base - (v / max) * (base - top);
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trend', role: 'img', 'aria-label': `Poraba po mesecih, ${range.length} mesecev` });
  g.append(s('line', { x1: 0, x2: W, y1: base, y2: base, class: 'axis' }));
  if (withData.length > 1) {
    const ay = y(avg);
    g.append(s('line', { x1: 0, x2: W, y1: ay, y2: ay, class: 'avgline' }));
    g.append(s('text', { x: W - 2, y: ay - 4, class: 'avglabel', 'text-anchor': 'end' }, `povprečje ${money(Math.round(avg))}`));
  }
  vals.forEach((x, i) => {
    const cx = band * i + band / 2;
    const x0 = cx - bw / 2;
    const yt = y(x.v);
    const hgt = base - yt;
    const r = Math.min(4, hgt / 2, bw / 2);
    const sel = x.m === S.month;
    const grp = s('g', { class: `tbar${sel ? ' sel' : ''}${x.has ? '' : ' nodata'}` });
    grp.append(s('title', {}, `${monthName(x.m)}: ${x.has ? money(x.v) : 'ni podatkov'}`));
    if (hgt > 0.5) {
      grp.append(s('path', { d: `M${x0},${base} V${yt + r} A${r},${r} 0 0 1 ${x0 + r},${yt} H${x0 + bw - r} A${r},${r} 0 0 1 ${x0 + bw},${yt + r} V${base} Z`, class: 'tfill' }));
    }
    grp.append(s('text', { x: cx, y: base + 16, class: 'tlabel', 'text-anchor': 'middle' }, monthShort(x.m)));
    if (sel) grp.append(s('text', { x: Math.min(Math.max(cx, 34), W - 34), y: Math.max(12, yt - 6), class: 'tvalue', 'text-anchor': 'middle' }, money(x.v)));
    grp.append(s('rect', { x: band * i, y: 0, width: band, height: H, class: 'thit', onclick: () => { if (x.has) { S.month = x.m; renderPregled(); } } }));
    g.append(grp);
  });
  return h('div', { class: 'card' }, h('h3', {}, 'Poraba po mesecih'), g, h('p', { class: 'muted small' }, 'Tapni stolpec za izbiro meseca.'));
}

function openTxFilter(catId) {
  S.filter = { q: '', cat: catId, all: false };
  go('transakcije');
}

// ---------- TRANSAKCIJE ----------
function renderTx() {
  const root = $('#view-transakcije');
  if (!S.tx.length) {
    mount(root, empty('Ni transakcij', 'Najprej uvozi izpisek.', h('button', { class: 'btn primary block', type: 'button', onclick: () => go('uvoz') }, 'Uvozi izpisek')));
    return;
  }
  const f = S.filter;
  const q = f.q.trim().toLowerCase();
  let list = S.tx.filter((t) => (f.all || t.month === S.month));
  if (f.cat !== undefined) list = list.filter((t) => (f.cat === null ? !S.catMap[t.cat] : t.cat === f.cat));
  if (q) list = list.filter((t) => [t.display, t.name, t.opis, t.ref, catName(t.cat)].join(' ').toLowerCase().includes(q));
  list.sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order);

  const chips = h('div', { class: 'chips' },
    h('button', { class: `chip${f.cat === undefined ? ' on' : ''}`, type: 'button', onclick: () => { f.cat = undefined; renderTx(); } }, 'Vse'),
    h('button', { class: `chip${f.cat === null ? ' on' : ''}`, type: 'button', onclick: () => { f.cat = null; renderTx(); } }, 'Nerazvrščeno'),
    f.cat ? h('button', { class: 'chip on', type: 'button', onclick: () => { f.cat = undefined; renderTx(); } }, `${catName(f.cat)} ×`) : null,
    h('button', { class: `chip${f.all ? ' on' : ''}`, type: 'button', onclick: () => { f.all = !f.all; renderTx(); } }, 'Vsi meseci'),
  );
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Išči (prejemnik, opis, kategorija)', value: f.q, 'aria-label': 'Iskanje' });
  search.addEventListener('input', () => {
    f.q = search.value;
    clearTimeout(renderTx.t);
    renderTx.t = setTimeout(() => {
      renderTx();
      const el = $('#view-transakcije .search');
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 250);
  });

  const groups = [];
  let curDay = null;
  for (const t of list) {
    if (t.date !== curDay) {
      curDay = t.date;
      groups.push(h('h4', { class: 'dayhead' }, dayLabel(t.date)));
    }
    const unc = !S.catMap[t.cat];
    groups.push(h('button', { class: 'txrow', type: 'button', onclick: () => openTx(t) },
      h('span', { class: 'txmain' },
        h('span', { class: 'txname' }, t.display),
        h('span', { class: 'txsub' }, h('span', { class: `tag${unc ? ' warn' : ''}` }, catName(t.cat)), ' ', KIND_LABEL[t.kind] || ''),
      ),
      h('span', { class: `txamt${t.amount > 0 ? ' pos' : ''}` }, signed(t.amount)),
    ));
  }
  const total = list.reduce((a, t) => a + t.amount, 0);
  mount(root, 
    monthBar(renderTx, true),
    search,
    chips,
    h('p', { class: 'muted small' }, `${list.length} transakcij · skupaj ${signed(total)}`),
    list.length ? h('div', { class: 'txlist' }, groups) : h('p', { class: 'card muted' }, 'Ni zadetkov.'),
  );
}

function openTx(t) {
  const dlg = $('#txdlg');
  const key = nameKey(t.display);
  const existingRule = key ? S.rules.find((r) => r.op === 'je' && r.value === key) : null;
  const select = h('select', { class: 'select', 'aria-label': 'Kategorija' },
    h('option', { value: '' }, '— Nerazvrščeno —'),
    ['odhodek', 'prihodek', 'prenos'].map((type) => h('optgroup', { label: TYPE_LABEL[type] },
      S.cats.filter((c) => c.type === type).map((c) => h('option', { value: c.id, selected: c.id === t.cat ? true : null }, c.name)))),
  );
  const applyAll = h('input', { type: 'checkbox', checked: key ? true : null, disabled: key ? null : true });
  const srcText = {
    rocno: 'Kategorijo si izbral ročno.',
    pravilo: 'Kategorija po tvojem pravilu.',
    privzeto: 'Kategorija po vgrajenem pravilu.',
    samodejno: t.own ? 'Lasten prenos – samodejno.' : 'Samodejno po vrsti transakcije.',
    brez: 'Brez kategorije.',
  }[t.catSrc || 'brez'];
  const row = (label, val) => (val ? h('div', { class: 'dl' }, h('dt', {}, label), h('dd', {}, val)) : null);

  dlg.replaceChildren(h('form', { method: 'dialog', class: 'sheet-body' },
    h('div', { class: 'sheet-head' },
      h('div', {}, h('h2', { id: 'txdlg-title' }, t.display), h('p', { class: 'muted small' }, fmtDate(t.date))),
      h('span', { class: `bigamt${t.amount > 0 ? ' pos' : ''}` }, signed(t.amount)),
    ),
    h('label', { class: 'field' }, h('span', {}, 'Kategorija'), select),
    h('label', { class: 'check' }, applyAll, h('span', {}, key ? `Uporabi za vse transakcije »${key}« (zdaj in v prihodnje)` : 'Ta transakcija nima prejemnika za pravilo.')),
    h('p', { class: 'muted small' }, srcText, existingRule ? ` Obstaja pravilo za »${key}« → ${catName(existingRule.cat)}.` : ''),
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Zapri'),
      t.manualCat ? h('button', { class: 'btn', type: 'button', onclick: async () => { await saveCategory(t, null, false, true); dlg.close(); } }, 'Samodejno') : null,
      h('button', { class: 'btn primary', type: 'button', onclick: async () => { await saveCategory(t, select.value || null, applyAll.checked && !!key); dlg.close(); } }, 'Shrani'),
    ),
    h('details', { class: 'more' },
      h('summary', {}, 'Podrobnosti'),
      h('dl', {},
        row('Datum knjiženja', fmtDate(t.date)),
        row('Datum valute', fmtDate(t.date2)),
        row('Vrsta', KIND_LABEL[t.kind]),
        row('Prejemnik/plačnik', t.kind === 'kartica' ? '' : t.name),
        row('Opis', t.opis),
        row('IBAN', t.cpIban),
        row('Telefon', t.phone),
        row('Referenca', t.ref),
        row('Koda namena', t.purpose),
        row('Stanje po transakciji', t.stanje !== null && t.stanje !== undefined ? money(t.stanje) : ''),
        row('ID transakcije', t.txId),
        row('Izpisek št.', t.stmtNo),
      ),
    ),
  ));
  dlg.showModal();
}

async function saveCategory(t, catId, forAll, reset = false) {
  const key = nameKey(t.display);
  const ruleOps = { store: 'rules', put: [], del: [] };
  if (forAll && key) {
    const existing = S.rules.find((r) => r.op === 'je' && r.value === key);
    if (catId) {
      const rule = existing ? { ...existing, cat: catId } : { id: `u:${Date.now()}`, op: 'je', value: key, cat: catId, src: 'uporabnik', created: new Date().toISOString() };
      S.rules = S.rules.filter((r) => r.id !== rule.id).concat(rule);
      ruleOps.put.push(rule);
    } else if (existing) {
      S.rules = S.rules.filter((r) => r.id !== existing.id);
      ruleOps.del.push(existing.id);
    }
    t.manualCat = null;
  } else if (reset) {
    t.manualCat = null;
  } else {
    t.manualCat = catId;
  }
  const changed = recategorize();
  const put = [...new Map([t, ...changed].map((x) => [x.id, x])).values()];
  await db.commit([ruleOps, { store: 'tx', put }]);
  toast(forAll ? `Pravilo shranjeno · posodobljenih ${Math.max(changed.length, 1)} transakcij` : 'Shranjeno');
  render();
}

// ---------- UVOZ ----------
function renderUvoz() {
  const root = $('#view-uvoz');
  const p = S.pending;
  const pick = h('button', { class: 'btn primary block', type: 'button', onclick: () => $('#pdfpick').click() }, 'Izberi izpisek (PDF)');
  const parts = [
    h('div', { class: 'card' },
      h('h2', {}, 'Uvoz izpiska'),
      h('p', { class: 'muted' }, 'Mesečni izpisek iz Bank@Net/mBank@Net shrani v Datoteke in ga izberi tukaj. Prebere se samo na tem telefonu.'),
      pick,
    ),
  ];
  if (p?.status === 'reading') parts.push(h('p', { class: 'card' }, 'Berem izpisek …'));
  if (p?.error) parts.push(h('div', { class: 'card error' }, h('strong', {}, 'Izpiska ni bilo mogoče prebrati. '), p.error));
  if (p?.res) parts.push(importReport(p));
  parts.push(batchList());
  parts.push(h('p', { class: 'muted small center' }, 'Izpisek se ne prebere pravilno? ', h('a', { href: 'analiza.html' }, 'Orodje za analizo postavitve')));
  mount(root, ...parts);
}

async function pickStatement(file) {
  S.pending = { status: 'reading' };
  renderUvoz();
  try {
    const layout = await readPdf(file);
    const res = parseStatement(layout);
    const have = new Set(S.tx.map((t) => t.id));
    const fresh = res.transactions.filter((t) => !have.has(t.id));
    const overlap = S.batches.filter((b) => b.account === res.meta.iban && b.periodFrom && res.meta.periodFrom && b.periodFrom <= res.meta.periodTo && res.meta.periodFrom <= b.periodTo);
    const preview = fresh.map((t) => ({ ...t }));
    applyRules(preview, allRules(S.rules));
    S.pending = { res, fresh, dup: res.transactions.length - fresh.length, overlap, autoCat: preview.filter((t) => t.cat).length };
  } catch (err) {
    S.pending = { error: err?.message || String(err) };
  }
  renderUvoz();
}

function importReport(p) {
  const { res, fresh, dup, overlap } = p;
  const m = res.meta;
  const sm = res.summary;
  const check = (state, text) => h('li', { class: `chk ${state}` }, h('span', { class: 'chk-icon', 'aria-hidden': 'true' }, { ok: '✓', warn: '!', err: '✗' }[state]), h('span', {}, text));
  const checks = [];
  for (const e of res.errors) checks.push(check('err', e));
  if (res.ok) checks.push(check('ok', `Stanje se izide: ${money(sm.opening)} + promet ${signed(res.totals.net)} = ${money(sm.closing)}.`));
  if (sm && !res.rowMismatches.length && res.transactions.length) checks.push(check('ok', `Tekoče stanje se ujema v vseh ${res.transactions.length} vrsticah.`));
  for (const w of res.warnings) checks.push(check('warn', w));
  if (overlap.length) checks.push(check('warn', `Obdobje se prekriva z že uvoženim izpiskom${overlap[0].stmtNo ? ` št. ${overlap[0].stmtNo}` : ''}. Že uvožene transakcije bodo preskočene.`));
  if (dup) checks.push(check(fresh.length ? 'warn' : 'err', fresh.length ? `${dup} transakcij je že uvoženih – preskočim jih.` : 'Ta izpisek je že v celoti uvožen.'));

  const canImport = res.ok && fresh.length > 0;
  const row = (label, val) => h('div', { class: 'dl' }, h('dt', {}, label), h('dd', {}, val));
  return h('div', { class: 'card report' },
    h('h3', {}, `Izpisek${m.stmtNo ? ` št. ${m.stmtNo}` : ''} · ${res.bank}`),
    h('dl', {},
      row('Obdobje', m.periodFrom ? `${fmtDate(m.periodFrom)} – ${fmtDate(m.periodTo)}` : '—'),
      row('Račun', maskIban(m.iban)),
      row('Transakcij', `${res.transactions.length} (novih ${fresh.length})`),
      sm ? row('Začetno stanje', money(sm.opening)) : null,
      sm ? row('Bremenitve / dobropisi', `${money(sm.debit)} / ${money(sm.credit)}`) : null,
      sm ? row('Končno stanje', money(sm.closing)) : null,
      canImport ? row('Samodejno razvrščenih', `${p.autoCat} od ${fresh.length}`) : null,
    ),
    h('ul', { class: 'checks' }, checks),
    res.rowMismatches.length ? h('details', { class: 'more' }, h('summary', {}, 'Vrstice, kjer se stanje ne ujema'),
      h('ul', { class: 'small' }, res.rowMismatches.slice(0, 15).map((r) => h('li', {}, `${fmtDate(r.date)} ${r.display}: pričakovano ${money(r.expected)}, na izpisku ${money(r.actual)}`)))) : null,
    !res.ok ? h('p', { class: 'small' }, 'Izpiska ne uvozim, da se v podatke ne prikradejo napake. Če je banka spremenila obliko, v ', h('a', { href: 'analiza.html' }, 'orodju za analizo'), ' izvozi postavitev in jo pošlji v pogovor s Claudom.') : null,
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { S.pending = null; renderUvoz(); } }, 'Prekliči'),
      h('button', { class: 'btn primary', type: 'button', disabled: canImport ? null : true, onclick: confirmImport }, canImport ? `Uvozi ${fresh.length} transakcij` : 'Uvoz ni mogoč'),
    ),
  );
}

async function confirmImport() {
  const { res, fresh, dup } = S.pending;
  const now = new Date().toISOString();
  const id = `b:${Date.now()}`;
  for (const t of fresh) {
    t.batch = id;
    t.imported = now;
    t.manualCat = null;
  }
  applyRules(fresh, allRules(S.rules));
  const m = res.meta;
  const batch = {
    id,
    created: now,
    account: m.iban,
    stmtNo: m.stmtNo,
    stmtDate: m.stmtDate,
    periodFrom: m.periodFrom,
    periodTo: m.periodTo,
    opening: res.summary.opening,
    closing: res.summary.closing,
    count: fresh.length,
    skipped: dup,
  };
  try {
    await db.commit([
      { store: 'tx', put: fresh },
      { store: 'batches', put: [batch] },
      { store: 'meta', put: [{ k: 'lastImport', v: now }] },
    ]);
  } catch (err) {
    toast(`Shranjevanje ni uspelo: ${err?.message || err}`);
    return;
  }
  S.tx.push(...fresh);
  S.batches.push(batch);
  S.meta.lastImport = now;
  navigator.storage?.persist?.().catch?.(() => {});
  const counts = {};
  for (const t of fresh) counts[t.month] = (counts[t.month] || 0) + 1;
  S.month = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || months().at(-1);
  S.pending = null;
  toast(`Uvoženih ${fresh.length} transakcij`);
  go('pregled');
}

function batchList() {
  if (!S.batches.length) return null;
  const list = [...S.batches].sort((a, b) => (b.periodFrom || '').localeCompare(a.periodFrom || ''));
  return h('div', { class: 'card' },
    h('h3', {}, 'Uvoženi izpiski'),
    h('ul', { class: 'batches' }, list.map((b) => h('li', {},
      h('div', {},
        h('strong', {}, `${b.stmtNo ? `Št. ${b.stmtNo} · ` : ''}${b.periodFrom ? `${fmtDate(b.periodFrom)} – ${fmtDate(b.periodTo)}` : 'Izpisek'}`),
        h('span', { class: 'muted small block' }, `${b.count} transakcij · uvoženo ${fmtDate(b.created.slice(0, 10))}`),
      ),
      h('button', { class: 'btn small', type: 'button', onclick: () => undoBatch(b) }, 'Razveljavi'),
    ))),
  );
}

async function undoBatch(b) {
  const ids = S.tx.filter((t) => t.batch === b.id).map((t) => t.id);
  if (!confirm(`Razveljavim uvoz izpiska${b.stmtNo ? ` št. ${b.stmtNo}` : ''}? Odstranim ${ids.length} transakcij (tudi ročno izbrane kategorije teh transakcij). Pravila ostanejo.`)) return;
  await db.commit([{ store: 'tx', del: ids }, { store: 'batches', del: [b.id] }]);
  const gone = new Set(ids);
  S.tx = S.tx.filter((t) => !gone.has(t.id));
  S.batches = S.batches.filter((x) => x.id !== b.id);
  if (!months().includes(S.month)) S.month = months().at(-1) || null;
  toast('Uvoz razveljavljen');
  render();
}

// ---------- NASTAVITVE ----------
function renderNastavitve() {
  const root = $('#view-nastavitve');
  const used = {};
  for (const t of S.tx) if (t.cat) used[t.cat] = (used[t.cat] || 0) + 1;

  const newName = h('input', { class: 'input', placeholder: 'Nova kategorija', 'aria-label': 'Ime nove kategorije' });
  const newType = h('select', { class: 'select', 'aria-label': 'Vrsta nove kategorije' }, Object.entries(TYPE_LABEL).map(([v, l]) => h('option', { value: v }, l)));
  const ruleText = h('input', { class: 'input', placeholder: 'npr. ADMIRAL', 'aria-label': 'Besedilo pravila' });
  const ruleCat = h('select', { class: 'select', 'aria-label': 'Kategorija pravila' }, S.cats.map((c) => h('option', { value: c.id }, c.name)));
  const userRules = [...S.rules].sort((a, b) => a.value.localeCompare(b.value));

  mount(root, 
    h('div', { class: 'card' },
      h('h2', {}, 'Varnostna kopija'),
      h('p', { class: 'muted' }, 'Podatki so samo na tem telefonu. Kopijo shrani v Datoteke ali iCloud Drive – če aplikacijo izbrišeš z začetnega zaslona, se izbrišejo tudi podatki.'),
      h('p', { class: 'small' }, S.meta.lastBackup ? `Zadnja kopija: ${fmtDate(S.meta.lastBackup.slice(0, 10))}` : 'Kopije še nisi naredil.'),
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', onclick: exportBackup }, 'Izvozi varnostno kopijo (JSON)'),
        h('button', { class: 'btn', type: 'button', onclick: exportCsv }, 'Izvozi transakcije (CSV)'),
        h('button', { class: 'btn', type: 'button', onclick: () => $('#jsonpick').click() }, 'Obnovi iz kopije'),
      ),
    ),
    h('div', { class: 'card' },
      h('h2', {}, 'Kategorije'),
      h('ul', { class: 'setlist' }, S.cats.map((c) => h('li', {},
        h('div', {}, h('strong', {}, c.name), h('span', { class: 'muted small block' }, `${TYPE_LABEL[c.type]} · ${used[c.id] || 0} transakcij`)),
        h('div', { class: 'rowbtns' },
          h('button', { class: 'btn small', type: 'button', onclick: () => renameCat(c) }, 'Preimenuj'),
          PROTECTED_CATS.has(c.id) ? null : h('button', { class: 'btn small danger', type: 'button', onclick: () => deleteCat(c) }, 'Izbriši'),
        ),
      ))),
      h('div', { class: 'addrow' }, newName, newType, h('button', { class: 'btn', type: 'button', onclick: () => addCat(newName.value, newType.value) }, 'Dodaj')),
    ),
    h('div', { class: 'card' },
      h('h2', {}, 'Pravila'),
      h('p', { class: 'muted small' }, `Vgrajenih pravil: ${DEFAULT_RULES.length} (trgovci, gorivo, provizije …). Tvoja pravila imajo prednost, ročna izbira pa vedno zmaga.`),
      userRules.length ? h('ul', { class: 'setlist' }, userRules.map((r) => h('li', {},
        h('div', {}, h('strong', {}, `${r.op === 'je' ? 'Prejemnik je' : 'Vsebuje'} »${r.value}«`), h('span', { class: 'muted small block' }, `→ ${catName(r.cat)}`)),
        h('button', { class: 'btn small danger', type: 'button', onclick: () => deleteRule(r) }, 'Izbriši'),
      ))) : h('p', { class: 'muted small' }, 'Še nimaš svojih pravil. Nastanejo, ko transakciji izbereš kategorijo za vse od istega prejemnika.'),
      h('div', { class: 'addrow' }, h('span', { class: 'small' }, 'Če vsebuje'), ruleText, ruleCat, h('button', { class: 'btn', type: 'button', onclick: () => addRule(ruleText.value, ruleCat.value) }, 'Dodaj')),
    ),
    h('div', { class: 'card' },
      h('h2', {}, 'Podatki'),
      h('p', { class: 'small' }, `${S.tx.length} transakcij iz ${S.batches.length} izpiskov.`),
      h('p', { class: 'small' }, h('a', { href: 'analiza.html' }, 'Orodje za analizo postavitve izpiska')),
      h('button', { class: 'btn danger', type: 'button', onclick: wipeAll }, 'Izbriši vse podatke'),
    ),
    h('p', { class: 'muted small center' }, `Poraba ${VERSION} · brez strežnika in brez analitike · deluje brez povezave`),
  );
}

async function renameCat(c) {
  const name = prompt('Novo ime kategorije:', c.name);
  if (!name || !name.trim()) return;
  c.name = name.trim();
  await db.putMany('cats', [c]);
  setCats(S.cats);
  renderNastavitve();
}

async function deleteCat(c) {
  const n = S.tx.filter((t) => t.cat === c.id).length;
  if (!confirm(`Izbrišem kategorijo »${c.name}«? ${n} transakcij bo ostalo brez kategorije ali dobilo drugo po pravilih. Izbrisana bodo tudi tvoja pravila zanjo.`)) return;
  const rulesGone = S.rules.filter((r) => r.cat === c.id).map((r) => r.id);
  S.rules = S.rules.filter((r) => r.cat !== c.id);
  const manual = S.tx.filter((t) => t.manualCat === c.id);
  for (const t of manual) t.manualCat = null;
  setCats(S.cats.filter((x) => x.id !== c.id));
  const changed = recategorize();
  await db.commit([{ store: 'cats', del: [c.id] }, { store: 'rules', del: rulesGone }, { store: 'tx', put: [...new Set([...manual, ...changed])] }]);
  renderNastavitve();
}

async function addCat(name, type) {
  if (!name.trim()) return;
  const c = { id: `c:${Date.now()}`, name: name.trim(), type, order: S.cats.length };
  await db.putMany('cats', [c]);
  setCats([...S.cats, c]);
  renderNastavitve();
}

async function addRule(text, cat) {
  const v = text.trim();
  if (!v) return;
  const r = { id: `u:${Date.now()}`, op: 'vsebuje', value: v.toUpperCase(), cat, src: 'uporabnik', created: new Date().toISOString() };
  S.rules.push(r);
  const changed = recategorize();
  await db.commit([{ store: 'rules', put: [r] }, { store: 'tx', put: changed }]);
  toast(`Pravilo dodano · posodobljenih ${changed.length} transakcij`);
  renderNastavitve();
}

async function deleteRule(r) {
  S.rules = S.rules.filter((x) => x.id !== r.id);
  const changed = recategorize();
  await db.commit([{ store: 'rules', del: [r.id] }, { store: 'tx', put: changed }]);
  renderNastavitve();
}

async function wipeAll() {
  if (!confirm('Izbrišem VSE podatke (transakcije, kategorije, pravila)? Tega ni mogoče razveljaviti.')) return;
  if (!confirm('Si prepričan? Priporočam, da prej izvoziš varnostno kopijo.')) return;
  await db.clearAll();
  const c = DEFAULT_CATEGORIES.map((x, i) => ({ ...x, order: i }));
  await db.putMany('cats', c);
  setCats(c);
  Object.assign(S, { rules: [], tx: [], batches: [], meta: {}, month: null, pending: null });
  toast('Vsi podatki izbrisani');
  go('pregled');
}

// ---------- izvoz / uvoz kopije ----------
async function shareOrDownload(content, name, type) {
  for (const t of [type, 'text/plain']) {
    const file = new File([content], name, { type: t });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return true;
      } catch (err) {
        if (err?.name === 'AbortError') return false;
      }
    }
  }
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  return true;
}

async function exportBackup() {
  const now = new Date().toISOString();
  const data = { format: 'poraba-kopija', version: 1, app: VERSION, exported: now, data: { cats: S.cats, rules: S.rules, batches: S.batches, tx: S.tx } };
  const ok = await shareOrDownload(JSON.stringify(data), `poraba-kopija-${now.slice(0, 10)}.json`, 'application/json');
  if (!ok) return;
  S.meta.lastBackup = now;
  await db.setMeta('lastBackup', now);
  toast('Varnostna kopija izvožena');
  render();
}

async function exportCsv() {
  const esc = (v) => {
    const str = v === null || v === undefined ? '' : String(v);
    return /[";\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const num = (c) => (c / 100).toFixed(2).replace('.', ',');
  const head = ['Datum', 'Datum valute', 'Prejemnik/plačnik', 'Opis', 'Znesek', 'Kategorija', 'Vrsta', 'IBAN', 'Referenca', 'Koda namena', 'ID transakcije'];
  const rows = [...S.tx].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
    .map((t) => [t.date, t.date2, t.display, t.opis, num(t.amount), catName(t.cat), KIND_LABEL[t.kind] || '', t.cpIban, t.ref, t.purpose, t.txId].map(esc).join(';'));
  await shareOrDownload(`﻿${[head.join(';'), ...rows].join('\r\n')}`, `poraba-transakcije-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
}

async function restoreBackup(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    toast('Datoteka ni veljavna kopija.');
    return;
  }
  if (data?.format !== 'poraba-kopija' || !data.data || !Array.isArray(data.data.tx)) {
    toast('To ni varnostna kopija aplikacije Poraba.');
    return;
  }
  const d = data.data;
  if (!confirm(`Obnovim kopijo z dne ${fmtDate((data.exported || '').slice(0, 10))} (${d.tx.length} transakcij)? Trenutni podatki (${S.tx.length} transakcij) bodo zamenjani.`)) return;
  const cats = d.cats?.length ? d.cats : DEFAULT_CATEGORIES.map((x, i) => ({ ...x, order: i }));
  await db.commit([
    { store: 'cats', clear: true, put: cats },
    { store: 'rules', clear: true, put: d.rules || [] },
    { store: 'batches', clear: true, put: d.batches || [] },
    { store: 'tx', clear: true, put: d.tx },
    { store: 'meta', put: [{ k: 'lastBackup', v: data.exported || new Date().toISOString() }] },
  ]);
  setCats(cats);
  S.rules = d.rules || [];
  S.batches = d.batches || [];
  S.tx = d.tx;
  S.meta.lastBackup = data.exported;
  S.month = months().at(-1) || null;
  toast('Kopija obnovljena');
  go('pregled');
}

init();
