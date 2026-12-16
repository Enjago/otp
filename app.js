// app.js – Poraba: uvoz izpiskov, kategorije, pregled porabe, načrtovanje. Vse ostane na telefonu.
import { readPdf } from './pdfload.js';
import { parseStatement } from './parser.js';
import { DEFAULT_CATEGORIES, DEFAULT_RULES, allRules, applyRules, nameKey } from './categorize.js';
import {
  buildMonthIndex, monthStats as calcMonth, merchants, detectRecurring, groupKey, displayName,
  parts, claudeExport, parseClaudeRules, addMonths,
  PERIODS, periodRange, periodAnalysis, topTransactions, merchantsInCategory, periodInsights,
  markInternal, ownTargets, quickGroups, missingMonths,
} from './insights.js';
import { decodePdfBase64, isIban, normIban, analyzeImport, fixCardRows, periodFromTx } from './uvoz.js';
import * as db from './db.js';

const VERSION = '2.6.0';
const DATA_VERSION = 3; // 3: nakupi s kartico prek »OTP BANKA« niso več bančni stroški
const TITLES = { pregled: 'Pregled', transakcije: 'Transakcije', nacrt: 'Načrt', uvoz: 'Uvoz', nastavitve: 'Nastavitve' };
const BACKUP_DAYS = 30;
const PROTECTED_CATS = new Set(['prenosi', 'banka', 'osebe']);
const CATS_VERSION = 2;
const TYPE_LABEL = { odhodek: 'Odhodek', investicija: 'Investicije', prihodek: 'Prihodek', prenos: 'Ne šteje' };
const KIND_LABEL = { kartica: 'Kartica', nakazilo: 'Nakazilo', takojsnje: 'Takojšnje plačilo', banka: 'Banka', drugo: 'Drugo' };
const SPREAD_OPTIONS = [1, 2, 3, 4, 6, 12, 24];

const S = {
  cats: [],
  catMap: {},
  rules: [],
  tx: [],
  batches: [],
  meta: {},
  view: 'pregled',
  month: null,
  txMode: 'list',
  filter: { q: '', cat: undefined, all: false, gkey: null, tag: null },
  pending: null,
  pMode: 'mesec',
  period: '12',
  editLimits: false,
  showHidden: false,
  claudeAll: false,
  assign: null, // izbira pri dodeljevanju starih izpiskov računu
};

// ---------- pomožne funkcije ----------
const $ = (sel, el = document) => el.querySelector(sel);
const mount = (root, ...kids) => root.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));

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

const EUR = new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const money = (c) => EUR.format((c || 0) / 100);
const signed = (c) => (c > 0 ? '+' : '') + money(c);
const ymDate = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1);
};
const monthName = (ym) => new Intl.DateTimeFormat('sl-SI', { month: 'long', year: 'numeric' }).format(ymDate(ym));
const monthShort = (ym) => new Intl.DateTimeFormat('sl-SI', { month: 'short' }).format(ymDate(ym)).replace('.', '');
const fmtDate = (iso) => (iso ? `${+iso.slice(8, 10)}. ${+iso.slice(5, 7)}. ${iso.slice(0, 4)}` : '');
const cap = (str) => str.charAt(0).toUpperCase() + str.slice(1);
const dayLabel = (iso) => cap(new Intl.DateTimeFormat('sl-SI', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${iso}T12:00:00`)));
const shortDate = (iso) => (iso ? `${+iso.slice(8, 10)}. ${+iso.slice(5, 7)}.` : '');
const maskIban = (iban) => (iban ? `${iban.slice(0, 4)} •••• ${iban.slice(-4)}` : '—');
const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86400000) : Infinity);
const plural = (n, one, two, few, many) => {
  const m = n % 100;
  return m === 1 ? one : m === 2 ? two : m === 3 || m === 4 ? few : many;
};
const txWord = (n) => `${n}\u00a0${plural(n, 'transakcija', 'transakciji', 'transakcije', 'transakcij')}`;

function parseEuro(str) {
  const v = String(str || '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
const euroInput = (c) => (c ? (Math.abs(c) / 100).toFixed(2).replace('.', ',') : '');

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

const aliases = () => S.meta.aliases || {};
const catName = (id) => (id && S.catMap[id] ? S.catMap[id].name : 'Nerazvrščeno');
const months = () => [...new Set(S.tx.map((t) => t.month).filter(Boolean))].sort();
const nameOf = (t) => displayName(t, aliases());
const tagsAll = () => [...new Set(S.tx.flatMap((t) => t.tags || []))].sort((a, b) => a.localeCompare(b, 'sl'));

let IDX = null;
let MAIN; // glavni račun (največ transakcij), izračunan ob izrisu
const index = () => (IDX ||= buildMonthIndex(S.tx));
const monthStats = (ym) => calcMonth(index(), ym, S.catMap);
const recurring = () => detectRecurring(S.tx, { catMap: S.catMap, aliases: aliases(), latestMonth: months().at(-1), hidden: S.meta.recHidden || [] });

// Označi prenose med lastnimi računi in znova razvrsti; vrne spremenjene transakcije.
function recategorize() {
  MAIN = undefined;
  const a = markInternal(S.tx, S.batches);
  const b = applyRules(S.tx, allRules(S.rules));
  return [...new Set([...a, ...b])];
}

// Glavni račun je tisti z največ transakcijami.
function mainAccount() {
  if (MAIN !== undefined) return MAIN;
  const counts = {};
  for (const t of S.tx) if (t.account) counts[t.account] = (counts[t.account] || 0) + 1;
  MAIN = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return MAIN;
}

// Imena računov (uporabnikovo ime, sicer »Glavni račun« ali končnica IBAN-a).
function accountName(iban) {
  if (!iban) return 'Brez računa';
  const named = S.meta.accounts?.[iban];
  if (named) return named;
  return iban === mainAccount() ? 'Glavni račun' : `Račun ••••${iban.slice(-4)}`;
}
const accountsList = () => {
  const accs = [...new Set(S.batches.map((b) => b.account).filter(Boolean))];
  const main = mainAccount();
  return accs.sort((a, b) => (b === main) - (a === main));
};

async function saveMeta(k, v) {
  S.meta[k] = v;
  await db.setMeta(k, v);
}

// ---------- platforma (iPhone, aplikacija na začetnem zaslonu) ----------
const standalone = () => !!(window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true);
const UPDATE_EVERY = 6 * 3600 * 1000;
let busy = 0; // branje, uvoz, dodeljevanje računa – med tem se aplikacija ne sme znova naložiti
let reloadWanted = false;
let swReg = null;
let lastUpdateCheck = Date.now();

async function whileBusy(fn) {
  busy++;
  try {
    return await fn();
  } finally {
    busy--;
    setTimeout(maybeReload, 0);
  }
}
const pendingImport = () => !!(S.pending && !S.pending.error);
const idle = () => !busy && !pendingImport() && !$('#txdlg')?.open;
function maybeReload() {
  if (reloadWanted && idle()) {
    reloadWanted = false;
    location.reload();
  }
}

function platformHooks() {
  $('#txdlg').addEventListener('close', () => setTimeout(maybeReload, 300));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (swReg && Date.now() - lastUpdateCheck > UPDATE_EVERY) {
        lastUpdateCheck = Date.now();
        swReg.update().catch(() => {});
      }
    } else maybeReload();
  });
  window.addEventListener('pagehide', () => {
    if (!busy) db.closeDb();
  });
  // Tipkovnica: spodnji meni skrijemo samo, ko je polje v fokusu in je tipkovnica res odprta.
  const kbd = () => {
    const a = document.activeElement;
    const typing = !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|file|range|color)$/i.test(a.type)));
    const vv = window.visualViewport;
    document.body.classList.toggle('kbd', typing && !!vv && vv.height < window.innerHeight - 150);
  };
  window.visualViewport?.addEventListener('resize', kbd);
  document.addEventListener('focusin', kbd);
  document.addEventListener('focusout', () => setTimeout(kbd, 60));
}

// ---------- zagon ----------
async function init() {
  registerSW();
  platformHooks();
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  $('#pdfpick').addEventListener('change', (e) => {
    const files = [...(e.target.files || [])]; // kopija, preden izbiro ponastavimo
    e.target.value = '';
    if (files.length) pickStatements(files);
  });
  $('#jsonpick').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) restoreBackup(f);
  });
  $('#rulepick').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) previewClaudeRules(await f.text());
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
    if ((S.meta.catsVersion || 1) < CATS_VERSION) await migrateCats();
    if ((S.meta.dataVersion || 0) < DATA_VERSION) await migrateData();
  } catch (err) {
    $('#main').replaceChildren(h('div', { class: 'card error' },
      h('p', {}, `Shramba ni dostopna: ${err?.message || err}`),
      h('button', { class: 'btn', type: 'button', onclick: () => { db.closeDb(); location.reload(); } }, 'Poskusi znova'),
    ));
    return;
  }
  if (standalone()) navigator.storage?.persist?.().catch(() => {});
  S.month = months().at(-1) || null;
  go('pregled');
}

// Enkraten popravek shranjenih podatkov: nakupi s kartico, knjiženi prek »OTP BANKA D.D.«, dobijo trgovca iz opisa.
// Vse v eni transakciji skupaj z dataVersion; ID-ji in računi ostanejo.
async function migrateData() {
  const fixed = fixCardRows(S.tx);
  const changed = recategorize();
  await db.commit([{ store: 'tx', put: [...new Set([...fixed, ...changed])] }, { store: 'meta', put: [{ k: 'dataVersion', v: DATA_VERSION }] }]);
  S.meta.dataVersion = DATA_VERSION;
}

// Nove privzete kategorije (npr. »Med osebami (Flik)«) dodamo obstoječim uporabnikom in znova razvrstimo.
async function migrateCats() {
  const have = new Set(S.cats.map((c) => c.id));
  const add = [];
  DEFAULT_CATEGORIES.forEach((c, i) => {
    if (!have.has(c.id)) add.push({ ...c, order: i - 0.5 });
  });
  if (add.length) setCats([...S.cats, ...add]);
  const changed = recategorize();
  await db.commit([{ store: 'cats', put: add }, { store: 'tx', put: changed }, { store: 'meta', put: [{ k: 'catsVersion', v: CATS_VERSION }] }]);
  S.meta.catsVersion = CATS_VERSION;
}

// Nova verzija: znova naložimo samo, ko uporabnik ne uvaža in nima odprtega okna – sicer po koncu.
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let seen = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || seen) return;
    seen = true;
    if (idle()) location.reload();
    else {
      reloadWanted = true;
      toast('Nova verzija je pripravljena – naložim jo po uvozu.');
    }
  });
  navigator.serviceWorker.register('./sw.js').then((r) => { swReg = r; }).catch(() => {});
}

async function checkUpdate() {
  if (navigator.onLine === false) return toast('Brez povezave – poskusi kasneje.');
  const reg = swReg || (await navigator.serviceWorker?.getRegistration?.().catch(() => null));
  if (!reg) return toast('Preverjanje posodobitev tukaj ni na voljo.');
  try {
    await reg.update();
  } catch {
    return toast('Brez povezave – poskusi kasneje.');
  }
  lastUpdateCheck = Date.now();
  toast(reg.installing || reg.waiting ? 'Nalagam novo verzijo …' : `Imaš najnovejšo verzijo (${VERSION}).`);
}

function go(view) {
  S.view = view;
  $('#title').textContent = TITLES[view];
  document.title = view === 'pregled' ? 'Poraba' : `${TITLES[view]} · Poraba`;
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== `view-${view}`));
  document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  render();
  window.scrollTo(0, 0);
}

function render() {
  IDX = null;
  MAIN = undefined;
  ({ pregled: renderPregled, transakcije: renderTx, nacrt: renderNacrt, uvoz: renderUvoz, nastavitve: renderNastavitve })[S.view]();
  laterReload();
}
// Čakajoča nova verzija: naložimo jo malo po izrisu (da se obvestilo še vidi), če je aplikacija takrat prosta.
function laterReload() {
  if (reloadWanted) setTimeout(maybeReload, 1500);
}

function needsBackup() {
  if (!S.tx.length) return false;
  const last = S.meta.lastBackup;
  return !last || (S.meta.lastImport && S.meta.lastImport > last) || daysSince(last) > BACKUP_DAYS;
}

// ---------- skupni gradniki ----------
function monthBar(onChange, allowAll = false) {
  const ms = months();
  const idx = ms.indexOf(S.month);
  const all = allowAll && S.filter.all;
  const label = all ? 'Vsi meseci' : S.month ? monthName(S.month) : '—';
  return h('div', { class: 'monthbar' },
    h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Prejšnji mesec', disabled: all || idx <= 0, onclick: () => { S.month = ms[idx - 1]; onChange(); } }, '‹'),
    h('h2', { class: 'monthlabel' }, label),
    h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Naslednji mesec', disabled: all || idx < 0 || idx >= ms.length - 1, onclick: () => { S.month = ms[idx + 1]; onChange(); } }, '›'),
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

// Odprto v Safariju (ne kot aplikacija na začetnem zaslonu): podatki so ločeni in jih Safari lahko izbriše.
function installHint() {
  if (standalone()) return null;
  try {
    if (sessionStorage.getItem('poraba.installhint') === 'skrij') return null;
  } catch { /* zasebno brskanje */ }
  return h('div', { class: 'installhint', role: 'note' },
    h('p', {}, h('strong', {}, 'Odprto v Safariju, ne kot aplikacija. '), 'Podatki tukaj so ločeni od aplikacije na začetnem zaslonu in jih Safari lahko izbriše. Namesti: ••• → Deli → Dodaj na začetni zaslon → vklopi »Odpri kot spletno aplikacijo« → Dodaj. Izpiske uvažaj samo v aplikaciji.'),
    h('button', { class: 'linkbtn small', type: 'button', onclick: () => {
      try { sessionStorage.setItem('poraba.installhint', 'skrij'); } catch { /* ni pomembno */ }
      render();
    } }, 'Skrij'),
  );
}

function empty(title, text, action) {
  return h('div', { class: 'card empty' }, h('h2', {}, title), h('p', { class: 'muted' }, text), action);
}

const importBtn = () => h('button', { class: 'btn primary block', type: 'button', onclick: () => go('uvoz') }, 'Uvozi izpisek');

function limitRow(c, spent) {
  const pct = c.limit > 0 ? spent / c.limit : 0;
  const state = pct > 1 ? 'over' : pct >= 0.8 ? 'near' : 'ok';
  const note = pct > 1 ? `prekoračeno za ${money(spent - c.limit)}` : `ostane ${money(c.limit - spent)}`;
  return h('div', { class: `limitrow ${state}` },
    h('span', { class: 'catname' }, c.name),
    h('span', { class: 'catval' }, money(spent), h('span', { class: 'of' }, ` / ${money(c.limit)}`)),
    h('span', { class: 'bar' }, h('span', { class: 'fill', style: { width: `${Math.min(100, Math.max(1.5, pct * 100))}%` } })),
    h('span', { class: 'limnote' }, state === 'over' ? '✗ ' : state === 'near' ? '! ' : '', `${note} · ${Math.round(pct * 100)}\u00a0%`),
  );
}

// ---------- PREGLED ----------
// Stolpčni graf (ena barva, izbrani stolpec poudarjen). items: [{ key, label, v, has, sel, title }]
function barChart({ items, avg = null, onTap = null, diverging = false, ariaLabel = '', showValue = true }) {
  const W = 340;
  const H = diverging ? 176 : 168;
  const top = 22;
  const bottom = H - 32;
  const n = items.length;
  const band = W / Math.max(n, 6);
  const bw = Math.max(3, Math.min(28, band - (n > 18 ? 3 : 8)));
  const maxAbs = Math.max(1, ...items.map((x) => Math.abs(x.v || 0)), avg ? Math.abs(avg) : 0);
  const minV = diverging ? Math.min(0, ...items.map((x) => x.v || 0)) : 0;
  const maxV = diverging ? Math.max(0, ...items.map((x) => x.v || 0)) : maxAbs;
  const span = Math.max(1, maxV - minV);
  const y = (v) => top + ((maxV - v) / span) * (bottom - top);
  const zero = y(0);
  const step = Math.ceil(n / 12);
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trend', role: 'img', 'aria-label': ariaLabel });
  g.append(s('line', { x1: 0, x2: W, y1: zero, y2: zero, class: 'axis' }));
  items.forEach((x, i) => {
    const cx = band * i + band / 2;
    const x0 = cx - bw / 2;
    const v = x.v || 0;
    const yv = y(v);
    const hgt = Math.abs(zero - yv);
    const r = Math.min(4, hgt / 2, bw / 2);
    const cls = `tbar${x.sel ? ' sel' : ''}${x.has ? '' : ' nodata'}${diverging ? (v < 0 ? ' neg' : ' pos') : ''}`;
    const grp = s('g', { class: cls });
    grp.append(s('title', {}, x.title || `${x.label}: ${x.has ? money(v) : 'ni podatkov'}`));
    if (hgt > 0.5) {
      const d = v >= 0
        ? `M${x0},${zero} V${yv + r} A${r},${r} 0 0 1 ${x0 + r},${yv} H${x0 + bw - r} A${r},${r} 0 0 1 ${x0 + bw},${yv + r} V${zero} Z`
        : `M${x0},${zero} V${yv - r} A${r},${r} 0 0 0 ${x0 + r},${yv} H${x0 + bw - r} A${r},${r} 0 0 0 ${x0 + bw},${yv - r} V${zero} Z`;
      grp.append(s('path', { d, class: 'tfill' }));
    }
    if (i % step === 0 || x.sel) grp.append(s('text', { x: cx, y: H - 12, class: 'tlabel', 'text-anchor': 'middle' }, x.label));
    if (x.sel && showValue && x.has) {
      const ty = v >= 0 ? Math.max(12, yv - 6) : Math.min(H - 26, yv + 14);
      grp.append(s('text', { x: Math.min(Math.max(cx, 36), W - 36), y: ty, class: 'tvalue', 'text-anchor': 'middle' }, diverging ? signed(v) : money(v)));
    }
    if (onTap) grp.append(s('rect', { x: band * i, y: 0, width: band, height: H, class: 'thit', onclick: () => onTap(x) }));
    g.append(grp);
  });
  // Črta povprečja nad stolpci, napis z obrobo v barvi ozadja, da je berljiv.
  if (avg !== null && items.filter((x) => x.has).length > 1) {
    const ay = y(avg);
    g.append(s('line', { x1: 0, x2: W, y1: ay, y2: ay, class: 'avgline' }));
    g.append(s('text', { x: 2, y: ay - 4, class: 'avglabel', 'text-anchor': 'start' }, `povprečje ${money(Math.round(avg))}`));
  }
  return g;
}

// Majhen stolpčni graf za vrstico kategorije (zadnji mesec poudarjen).
function spark(series) {
  const W = 84;
  const H = 26;
  const n = series.length;
  const band = W / Math.max(n, 1);
  const bw = Math.max(1.5, band - (n > 12 ? 1 : 2));
  const max = Math.max(1, ...series.map((v) => v || 0));
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'spark', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
  series.forEach((v, i) => {
    const hgt = v ? Math.max(1.5, (v / max) * (H - 2)) : 0;
    if (v === null) g.append(s('rect', { x: i * band, y: H - 1, width: bw, height: 1, class: 'sp-none' }));
    else if (hgt) g.append(s('rect', { x: i * band, y: H - hgt, width: bw, height: hgt, rx: Math.min(1.5, bw / 2), class: i === n - 1 ? 'sp-last' : 'sp' }));
  });
  return g;
}

function changeBadge(ch) {
  if (!ch) return h('span', { class: 'chg flat' }, '–');
  if (ch.isNew) return h('span', { class: 'chg up', title: ch.label }, 'novo');
  const p = Math.round(ch.pct * 100);
  if (Math.abs(p) < 5) return h('span', { class: 'chg flat', title: ch.label }, '≈ enako');
  return h('span', { class: `chg ${p > 0 ? 'up' : 'down'}`, title: ch.label }, `${p > 0 ? '↑' : '↓'} ${Math.abs(p)} %`);
}

const monthShortYear = (ym) => `${monthShort(ym)} ${ym.slice(2, 4)}`;

function modeSeg() {
  return h('div', { class: 'seg', role: 'tablist' },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.pMode !== 'obdobje'), class: S.pMode !== 'obdobje' ? 'on' : '', onclick: () => { S.pMode = 'mesec'; renderPregled(); } }, 'Mesec'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.pMode === 'obdobje'), class: S.pMode === 'obdobje' ? 'on' : '', onclick: () => { S.pMode = 'obdobje'; renderPregled(); } }, 'Obdobje in trendi'),
  );
}

function renderPregled() {
  const root = $('#view-pregled');
  if (!S.tx.length) {
    mount(root, installHint(), empty('Še ni podatkov', 'Uvozi prvi mesečni izpisek iz Bank@Net (PDF). Prebere se samo na tem telefonu.', importBtn()));
    return;
  }
  if (S.pMode === 'obdobje') return renderPeriod(root);
  const st = monthStats(S.month);
  const net = st.income - st.spend;
  const prev = months().filter((m) => m < S.month).slice(-6);
  let compare = null;
  if (prev.length) {
    const avg = Math.round(prev.reduce((a, m) => a + monthStats(m).spend, 0) / prev.length);
    if (avg > 0) {
      const pct = Math.round(((st.spend - avg) / avg) * 100);
      compare = h('p', { class: 'muted small compare' },
        `Poraba je ${Math.abs(pct)} % ${pct >= 0 ? 'večja' : 'manjša'} od povprečja ${prev.length === 1 ? 'prejšnjega meseca' : `prejšnjih ${prev.length} mesecev`} (${money(avg)}).`);
    }
  }

  const maxExp = Math.max(1, ...st.exp.map((e) => e.v));
  const maxInc = Math.max(1, ...st.inc.map((e) => e.v));
  const catRow = (e, total, isInc) => h('button', { class: `catrow${e.id === null ? ' unc' : ''}`, type: 'button', onclick: () => openTxFilter({ cat: e.id }) },
    h('span', { class: 'catname' }, e.id === null ? (isInc ? 'Nerazvrščeni prilivi' : 'Nerazvrščeno') : catName(e.id)),
    h('span', { class: 'catval' }, money(e.v)),
    h('span', { class: 'bar' }, h('span', { class: 'fill', style: { width: `${Math.max(1.5, (e.v / (isInc ? maxInc : maxExp)) * 100)}%` } })),
    h('span', { class: 'catpct muted' }, total > 0 ? `${Math.round((e.v / total) * 100)} %` : ''),
  );

  const limited = S.cats.filter((c) => c.type === 'odhodek' && c.limit > 0);
  const spentBy = Object.fromEntries(st.exp.map((e) => [e.id, e.v]));
  const limitsCard = limited.length ? h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('h3', {}, 'Limiti'), h('button', { class: 'linkbtn', type: 'button', onclick: () => { S.editLimits = true; go('nacrt'); } }, 'Uredi')),
    limited.map((c) => limitRow(c, spentBy[c.id] || 0)),
  ) : null;

  const rec = recurring().filter((r) => !r.hidden && r.status === 'aktivno');
  const recCard = rec.length ? h('button', { class: 'card linkcard', type: 'button', onclick: () => go('nacrt') },
    h('span', {}, h('strong', {}, 'Ponavljajoči stroški'), h('span', { class: 'muted small block' }, `${rec.length} ${plural(rec.length, 'aktiven', 'aktivna', 'aktivni', 'aktivnih')} · ${money(rec.reduce((a, r) => a + r.yearly, 0))} na leto`)),
    h('span', { class: 'linkval' }, `${money(rec.reduce((a, r) => a + r.monthly, 0))}`, h('span', { class: 'muted small block' }, 'na mesec')),
  ) : null;

  const top = merchants(S.tx, { aliases: aliases(), catMap: S.catMap, scope: (t) => t.month === S.month }).filter((m) => m.spend > 0).slice(0, 5);
  const topCard = top.length ? h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('h3', {}, 'Največ porabiš pri'), h('button', { class: 'linkbtn', type: 'button', onclick: () => { S.txMode = 'merchants'; S.filter = { q: '', cat: undefined, all: false, gkey: null, tag: null }; go('transakcije'); } }, 'Vsi')),
    h('ol', { class: 'toplist' }, top.map((m) => h('li', {}, h('button', { type: 'button', class: 'toprow', onclick: () => openTxFilter({ gkey: m.gkey, name: m.name }) },
      h('span', { class: 'catname' }, m.name), h('span', { class: 'muted small' }, `${m.count}×`), h('span', { class: 'catval' }, money(m.spend)))))),
  ) : null;

  mount(root,
    installHint(),
    backupBanner(),
    modeSeg(),
    monthBar(renderPregled),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi hero' }, h('span', { class: 'kpil' }, 'Poraba'), h('span', { class: 'kpiv' }, money(st.spend))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Prihodki'), h('span', { class: 'kpiv' }, money(st.income))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Investicije'), h('span', { class: 'kpiv' }, money(st.investment))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Razlika'), h('span', { class: `kpiv ${net < 0 ? 'neg' : 'pos'}` }, signed(net))),
    ),
    compare,
    st.spreadUsed ? h('p', { class: 'muted small compare' }, 'Vključuje dele stroškov, ki si jih razdelil na več mesecev.') : null,
    st.unc ? h('button', { class: 'callout', type: 'button', onclick: () => openQuick('unc') },
      h('span', { class: 'callout-icon', 'aria-hidden': 'true' }, '!'),
      h('span', {}, h('strong', {}, `${txWord(st.unc)} brez kategorije.`), ' Tapni za hitro razvrščanje po prejemnikih.'),
    ) : null,
    ownHint(S.month),
    limitsCard,
    h('div', { class: 'card' },
      h('h3', {}, 'Poraba po kategorijah'),
      st.exp.length ? h('div', { class: 'catlist' }, st.exp.map((e) => catRow(e, st.spend, false))) : h('p', { class: 'muted' }, 'Ta mesec ni odlivov.'),
    ),
    recCard,
    topCard,
    st.inc.length ? h('div', { class: 'card' }, h('h3', {}, 'Prihodki'), h('div', { class: 'catlist' }, st.inc.map((e) => catRow(e, st.income, true)))) : null,
    st.investments.length ? h('div', { class: 'card' }, h('h3', {}, 'Investicije'), h('div', { class: 'catlist' }, st.investments.map((e) => catRow(e, st.investment, false)))) : null,
    trendCard(),
  );
}

// Koliko je šlo ta mesec na tvoje druge račune, katerih izpiskov še nisi uvozil.
function ownHint(month) {
  const ot = ownTargets(S.tx.filter((t) => t.month === month));
  const sum = ot.accounts.reduce((a, x) => a + x.total, 0) + ot.flik.total;
  if (sum <= 0) return null;
  const parts2 = ot.accounts.map((a) => `••••${a.iban.slice(-4)}: ${money(a.total)}`);
  if (ot.flik.total) parts2.push(`Flik sebi: ${money(ot.flik.total)}`);
  return h('button', { class: 'hint wide', type: 'button', onclick: () => go('nastavitve') },
    h('p', {}, h('strong', {}, `${money(sum)} je šlo na tvoje druge račune`), ` (${parts2.join(', ')}). Kaj si s tem kupil, je na izpisku tistega računa – uvozi ga, pa bo vidno.`),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
  );
}

function trendCard() {
  const ms = months();
  if (!ms.length) return null;
  const range = periodRange(ms, '12');
  const items = range.map((m) => ({ key: m, label: monthShort(m), v: monthStats(m).spend, has: ms.includes(m), sel: m === S.month, title: `${monthName(m)}: ${money(monthStats(m).spend)}` }));
  const withData = items.filter((x) => x.has);
  const avg = withData.length ? withData.reduce((a, x) => a + x.v, 0) / withData.length : 0;
  return h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('h3', {}, 'Poraba po mesecih'), h('button', { class: 'linkbtn', type: 'button', onclick: () => { S.pMode = 'obdobje'; renderPregled(); window.scrollTo(0, 0); } }, 'Trendi')),
    barChart({ items, avg, onTap: (x) => { if (x.has) { S.month = x.key; renderPregled(); } }, ariaLabel: `Poraba po mesecih, ${range.length} mesecev` }),
    h('p', { class: 'muted small' }, 'Tapni stolpec za izbiro meseca.'),
  );
}

// ---------- PREGLED: obdobje in trendi ----------
function renderPeriod(root) {
  const ms = months();
  const avail = Object.fromEntries(PERIODS.map(([k]) => [k, periodRange(ms, k).filter((m) => ms.includes(m)).length]));
  if (!avail[S.period]) S.period = 'vse';
  const range = periodRange(ms, S.period);
  const pa = periodAnalysis(index(), range, S.catMap, ms);
  const cn = (id) => (id === null ? 'Nerazvrščeno' : catName(id));
  const rec = recurring().filter((r) => !r.hidden && r.status === 'aktivno');
  const topM = merchants(S.tx, { aliases: aliases(), catMap: S.catMap, scope: (t) => range.includes(t.month) }).filter((m) => m.spend > 0);
  const uncTx = S.tx.filter((t) => range.includes(t.month) && txMatchesCat(t, null)).length;
  const ins = periodInsights(pa, { names: cn, fmt: money, monthName, topMerchant: topM[0] || null, recurringMonthly: rec.reduce((a, r) => a + r.monthly, 0), uncTx });

  const chips = h('div', { class: 'chips' }, PERIODS.map(([k, label]) => h('button', {
    class: `chip${S.period === k ? ' on' : ''}`,
    type: 'button',
    disabled: avail[k] ? null : true,
    onclick: () => { S.period = k; renderPregled(); },
  }, label)));
  const rangeLabel = range.length ? `${monthShortYear(range[0])} – ${monthShortYear(range.at(-1))} · ${pa.n} ${plural(pa.n, 'mesec', 'meseca', 'meseci', 'mesecev')} s podatki` : '';

  const insightRow = (i) => {
    const act = i.cat !== undefined ? () => openCategory(i.cat, range)
      : i.month ? () => { S.pMode = 'mesec'; S.month = i.month; renderPregled(); window.scrollTo(0, 0); }
      : i.gkey ? () => openTxFilter({ gkey: i.gkey, name: i.name, all: true })
      : i.rec ? () => go('nacrt')
      : i.unc ? () => openTxFilter({ cat: null, all: true })
      : i.tip ? () => go('uvoz') : null;
    return h(act ? 'button' : 'div', { class: 'insight', type: act ? 'button' : null, onclick: act },
      h('span', { class: `ins-icon ${i.tone}`, 'aria-hidden': 'true' }, i.icon),
      h('span', { class: 'ins-text' }, i.text),
      act ? h('span', { class: 'chev', 'aria-hidden': 'true' }, '›') : null,
    );
  };

  const spendItems = pa.months.map((x) => ({ key: x.m, label: monthShort(x.m), v: x.spend, has: x.has, sel: x.has && x.m === S.month, title: `${monthName(x.m)}: ${x.has ? money(x.spend) : 'ni podatkov'}` }));
  const netItems = pa.months.map((x) => ({ key: x.m, label: monthShort(x.m), v: x.has ? x.income - x.spend : 0, has: x.has, sel: x.has && x.m === S.month, title: `${monthName(x.m)}: ${x.has ? signed(x.income - x.spend) : 'ni podatkov'}` }));
  const investmentItems = pa.months.map((x) => ({ key: x.m, label: monthShort(x.m), v: x.investment, has: x.has, sel: x.has && x.m === S.month, title: `${monthName(x.m)}: ${money(x.investment)} investicij` }));
  const toMonth = (x) => { if (x.has) { S.pMode = 'mesec'; S.month = x.key; renderPregled(); window.scrollTo(0, 0); } };

  const catRows = pa.categories.map((c) => h('button', { class: `trow${c.id === null ? ' unc' : ''}`, type: 'button', onclick: () => openCategory(c.id, range) },
    h('span', { class: 'tname' }, cn(c.id)),
    h('span', { class: 'ttotal' }, money(c.total)),
    h('span', { class: 'tmeta' }, `${money(c.avg)}/mes. · ${Math.round((c.total / Math.max(1, pa.spend)) * 100)} %`),
    spark(c.series),
    changeBadge(c.change),
  ));

  const topTx = topTransactions(S.tx, range, S.catMap, 8);
  const lastNet = pa.months.filter((x) => x.has).at(-1);
  mount(root,
    installHint(),
    backupBanner(),
    modeSeg(),
    chips,
    h('p', { class: 'muted small rangelabel' }, rangeLabel),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi hero' }, h('span', { class: 'kpil' }, 'Povprečna poraba na mesec'), h('span', { class: 'kpiv' }, money(pa.avgSpend))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Skupaj porabljeno'), h('span', { class: 'kpiv' }, money(pa.spend))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, 'Skupaj investirano'), h('span', { class: 'kpiv' }, money(pa.investment))),
      h('div', { class: 'kpi' }, h('span', { class: 'kpil' }, pa.avgNet < 0 ? 'Primanjkljaj na mesec' : pa.rate === null ? 'Ostane na mesec' : `Ostane na mesec · ${Math.round(pa.rate * 100)} %`), h('span', { class: `kpiv ${pa.avgNet < 0 ? 'neg' : 'pos'}` }, signed(pa.avgNet))),
    ),
    ins.length ? h('div', { class: 'card' }, h('h3', {}, 'Ugotovitve'), h('div', { class: 'insights' }, ins.map(insightRow))) : null,
    h('div', { class: 'card' },
      h('h3', {}, 'Poraba po mesecih'),
      barChart({ items: spendItems, avg: pa.avgSpend, onTap: toMonth, ariaLabel: 'Poraba po mesecih' }),
      h('p', { class: 'muted small' }, 'Tapni stolpec za podrobnosti meseca.'),
    ),
    pa.income > 0 ? h('div', { class: 'card' },
      h('h3', {}, 'Koliko ti ostane vsak mesec'),
      barChart({ items: netItems, diverging: true, onTap: toMonth, showValue: false, ariaLabel: 'Prihodki minus poraba po mesecih' }),
      lastNet ? h('p', { class: 'small chartnote' }, `${cap(monthName(lastNet.m))}: `, h('strong', { class: lastNet.income - lastNet.spend < 0 ? 'negt' : 'post' }, signed(lastNet.income - lastNet.spend))) : null,
      h('p', { class: 'muted small' }, 'Prihodki minus poraba. Zeleno: ostalo ti je, rdeče: porabil si več, kot si dobil.'),
    ) : null,
    pa.investment > 0 ? h('div', { class: 'card' }, h('h3', {}, 'Investicije po mesecih'), barChart({ items: investmentItems, onTap: toMonth, ariaLabel: 'Investicije po mesecih' }), h('p', { class: 'muted small' }, 'Investicije so ločene od porabe in prihodkov. Tapni mesec za pregled.')) : null,
    h('div', { class: 'card' },
      h('h3', {}, 'Kategorije skozi čas'),
      h('p', { class: 'muted small' }, pa.n >= 6 ? 'Puščica: zadnji 3 meseci proti prejšnjim 3. Tapni kategorijo za podrobnosti.' : 'Puščica: zadnji mesec proti povprečju prej. Tapni kategorijo za podrobnosti.'),
      pa.categories.length ? h('div', { class: 'tlist' }, catRows) : h('p', { class: 'muted' }, 'V obdobju ni odlivov.'),
    ),
    topM.length ? h('div', { class: 'card' },
      h('h3', {}, 'Največ porabe pri'),
      h('ol', { class: 'toplist ranked' }, topM.slice(0, 10).map((m, i) => h('li', {}, h('button', { type: 'button', class: 'toprow', onclick: () => openTxFilter({ gkey: m.gkey, name: m.name, all: true }) },
        h('span', { class: 'catname' }, h('span', { class: 'rank' }, `${i + 1}.`), m.name), h('span', { class: 'muted small' }, `${m.count}×`), h('span', { class: 'catval' }, money(m.spend)))))),
    ) : null,
    topTx.length ? h('div', { class: 'card' },
      h('h3', {}, 'Največji posamezni stroški'),
      h('ol', { class: 'toplist' }, topTx.map((t) => h('li', {}, h('button', { type: 'button', class: 'toprow', onclick: () => openTx(t) },
        h('span', { class: 'catname' }, nameOf(t), h('span', { class: 'muted small block' }, `${shortDate(t.date)} ${t.date.slice(0, 4)} · ${t.splits?.length ? 'razdeljeno' : catName(t.cat)}`)),
        h('span', {}),
        h('span', { class: 'catval' }, money(-t.amount)))))),
    ) : null,
  );
}

// Podrobnosti kategorije v obdobju.
function openCategory(catId, range) {
  const dlg = $('#txdlg');
  const ms = months();
  const pa = periodAnalysis(index(), range, S.catMap, ms);
  const c = pa.categories.find((x) => x.id === catId) || { total: 0, avg: 0, series: range.map(() => 0), change: null };
  const name = catId === null ? 'Nerazvrščeno' : catName(catId);
  const items = range.map((m, i) => ({ key: m, label: monthShort(m), v: c.series[i] || 0, has: ms.includes(m), sel: i === range.length - 1, title: `${monthName(m)}: ${money(c.series[i] || 0)}` }));
  const mer = merchantsInCategory(S.tx, range, catId, aliases()).slice(0, 8);
  const ch = c.change;
  const row = (label, val) => h('div', { class: 'dl' }, h('dt', {}, label), h('dd', {}, val));
  mount(dlg, h('form', { method: 'dialog', class: 'sheet-body' },
    h('div', { class: 'sheet-head' },
      h('div', {}, h('h2', { id: 'txdlg-title' }, name), h('p', { class: 'muted small' }, `${monthShortYear(range[0])} – ${monthShortYear(range.at(-1))}`)),
      h('span', { class: 'bigamt' }, money(c.total)),
    ),
    h('dl', {},
      row('Povprečno na mesec', money(c.avg)),
      c.maxMonth ? row('Največ', `${money(c.maxValue)} (${monthName(c.maxMonth)})`) : null,
      ch && ch.pct !== null ? row('Sprememba', `${ch.pct >= 0 ? '+' : '−'}${Math.abs(Math.round(ch.pct * 100))} % (${ch.label})`) : null,
      pa.spend ? row('Delež porabe', `${Math.round((c.total / pa.spend) * 100)} %`) : null,
    ),
    barChart({ items, avg: c.avg, ariaLabel: `${name} po mesecih` }),
    mer.length ? h('div', {}, h('h3', {}, 'Kje'), h('ol', { class: 'toplist' }, mer.map((m) => h('li', {}, h('button', { type: 'button', class: 'toprow', onclick: () => { dlg.close(); openTxFilter({ gkey: m.gkey, name: m.name, all: true }); } },
      h('span', { class: 'catname' }, m.name), h('span', { class: 'muted small' }, `${m.count}×`), h('span', { class: 'catval' }, money(m.total))))))) : null,
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Zapri'),
      catId === 'osebe' || catId === null ? h('button', { class: 'btn', type: 'button', onclick: () => openQuick(catId === 'osebe' ? 'osebe' : 'unc') }, 'Hitro razvrsti') : null,
      h('button', { class: 'btn primary', type: 'button', onclick: () => { dlg.close(); openTxFilter({ cat: catId, all: true }); } }, 'Transakcije'),
    ),
  ));
  if (!dlg.open) dlg.showModal();
}

function openTxFilter({ cat, gkey = null, name = '', tag = null, all = false }) {
  S.txMode = 'list';
  S.filter = { q: '', cat, all, gkey, gname: name, tag };
  go('transakcije');
}

// ---------- TRANSAKCIJE ----------
function txMatchesCat(t, cat) {
  const ps = parts(t);
  return cat === null ? ps.some((p) => !S.catMap[p.cat]) : ps.some((p) => p.cat === cat);
}

function renderTx() {
  const root = $('#view-transakcije');
  if (!S.tx.length) {
    mount(root, empty('Ni transakcij', 'Najprej uvozi izpisek.', importBtn()));
    return;
  }
  const seg = h('div', { class: 'seg', role: 'tablist' },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.txMode === 'list'), class: S.txMode === 'list' ? 'on' : '', onclick: () => { S.txMode = 'list'; renderTx(); } }, 'Transakcije'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.txMode === 'merchants'), class: S.txMode === 'merchants' ? 'on' : '', onclick: () => { S.txMode = 'merchants'; renderTx(); } }, 'Prejemniki'),
  );
  if (S.txMode === 'merchants') return renderMerchants(root, seg);

  const f = S.filter;
  const al = aliases();
  const q = f.q.trim().toLowerCase();
  let list = S.tx.filter((t) => f.all || t.month === S.month);
  if (f.cat !== undefined) list = list.filter((t) => txMatchesCat(t, f.cat));
  if (f.gkey) list = list.filter((t) => groupKey(t, al) === f.gkey);
  if (f.tag) list = list.filter((t) => (t.tags || []).includes(f.tag));
  if (q) list = list.filter((t) => [t.display, nameOf(t), t.name, t.opis, t.ref, catName(t.cat), ...(t.tags || [])].join(' ').toLowerCase().includes(q));
  list.sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order);

  const tags = tagsAll();
  const chips = h('div', { class: 'chips' },
    h('button', { class: `chip${f.cat === undefined && !f.gkey && !f.tag ? ' on' : ''}`, type: 'button', onclick: () => { Object.assign(f, { cat: undefined, gkey: null, tag: null }); renderTx(); } }, 'Vse'),
    h('button', { class: `chip${f.cat === null ? ' on' : ''}`, type: 'button', onclick: () => { f.cat = null; renderTx(); } }, 'Nerazvrščeno'),
    f.cat ? h('button', { class: 'chip on', type: 'button', onclick: () => { f.cat = undefined; renderTx(); } }, `${catName(f.cat)} ×`) : null,
    f.gkey ? h('button', { class: 'chip on', type: 'button', onclick: () => { f.gkey = null; renderTx(); } }, `${f.gname || 'Prejemnik'} ×`) : null,
    h('button', { class: `chip${f.all ? ' on' : ''}`, type: 'button', onclick: () => { f.all = !f.all; renderTx(); } }, 'Vsi meseci'),
    tags.map((tg) => h('button', { class: `chip tagchip${f.tag === tg ? ' on' : ''}`, type: 'button', onclick: () => { f.tag = f.tag === tg ? null : tg; renderTx(); } }, `#${tg}`)),
  );
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Išči prejemnika, opis, oznako …', value: f.q, 'aria-label': 'Iskanje', autocorrect: 'off', enterkeyhint: 'search' });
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

  const rows = [];
  const multiAcc = accountsList().length > 1;
  let curDay = null;
  for (const t of list) {
    if (t.date !== curDay) {
      curDay = t.date;
      rows.push(h('h4', { class: 'dayhead' }, dayLabel(t.date)));
    }
    const split = t.splits?.length;
    const unc = !split && !S.catMap[t.cat];
    rows.push(h('button', { class: 'txrow', type: 'button', onclick: () => openTx(t) },
      h('span', { class: 'txmain' },
        h('span', { class: 'txname' }, nameOf(t)),
        h('span', { class: 'txsub' },
          h('span', { class: `tag${unc ? ' warn' : ''}` }, split ? `Razdeljeno na ${split} ${plural(split, 'del', 'dela', 'dele', 'delov')}` : catName(t.cat)),
          t.spread > 1 ? h('span', { class: 'tag' }, `÷${t.spread} mes.`) : null,
          multiAcc ? h('span', { class: 'tag acc' }, accountName(t.account)) : null,
          (t.tags || []).map((tg) => h('span', { class: 'tag tagchip' }, `#${tg}`)),
          ' ', KIND_LABEL[t.kind] || ''),
      ),
      h('span', { class: `txamt${t.amount > 0 ? ' pos' : ''}` }, signed(t.amount)),
    ));
  }
  const total = list.reduce((a, t) => a + t.amount, 0);
  const uncCount = list.filter((t) => txMatchesCat(t, null)).length;
  mount(root,
    seg,
    monthBar(renderTx, true),
    search,
    chips,
    f.cat === null && uncCount ? h('div', { class: 'hint' },
      h('p', {}, h('strong', {}, 'Hitreje: '), 'razvrščaj po prejemnikih z enim tapom. Trgovce lahko pošlješ tudi Claudu (Nastavitve).'),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => openQuick('unc') }, 'Hitro razvrsti'),
    ) : null,
    f.cat === 'osebe' ? h('div', { class: 'hint' },
      h('p', {}, h('strong', {}, 'Plačila osebam: '), 'pojdi skozi osebe in jim določi, za kaj je bilo (npr. najemnina, večerja, vrnjen dolg).'),
      h('button', { class: 'btn small primary', type: 'button', onclick: () => openQuick('osebe') }, 'Razvrsti'),
    ) : null,
    h('p', { class: 'muted small' }, `${txWord(list.length)} · skupaj ${signed(total)}`),
    list.length ? h('div', { class: 'txlist' }, rows) : h('p', { class: 'card muted' }, 'Ni zadetkov.'),
  );
}

function renderMerchants(root, seg) {
  const f = S.filter;
  const list = merchants(S.tx, { aliases: aliases(), catMap: S.catMap, scope: (t) => f.all || t.month === S.month });
  const total = list.reduce((a, m) => a + m.spend, 0);
  mount(root,
    seg,
    monthBar(renderTx, true),
    h('div', { class: 'chips' }, h('button', { class: `chip${f.all ? ' on' : ''}`, type: 'button', onclick: () => { f.all = !f.all; renderTx(); } }, 'Vsi meseci')),
    h('p', { class: 'muted small' }, `${list.length} prejemnikov · poraba ${money(total)}. Tapni prejemnika za transakcije ali preimenovanje.`),
    h('div', { class: 'txlist' }, list.map((m) => h('button', { class: 'txrow', type: 'button', onclick: () => openMerchant(m) },
      h('span', { class: 'txmain' },
        h('span', { class: 'txname' }, m.name),
        h('span', { class: 'txsub' }, h('span', { class: 'tag' }, catName(m.last?.cat)), ` ${m.count}×${m.keys.size > 1 ? ` · ${m.keys.size} imen združenih` : ''}`),
      ),
      h('span', { class: 'txamt' }, m.spend ? money(m.spend) : signed(m.income)),
    ))),
  );
}

function openMerchant(m) {
  const dlg = $('#txdlg');
  const al = aliases();
  const keys = [...m.keys];
  const hasAlias = keys.some((k) => al[k]);
  const input = h('input', { class: 'input', value: hasAlias ? m.name : '', placeholder: m.name, 'aria-label': 'Prikazno ime' });
  mount(dlg, h('form', { method: 'dialog', class: 'sheet-body' },
    h('div', { class: 'sheet-head' }, h('div', {}, h('h2', { id: 'txdlg-title' }, m.name), h('p', { class: 'muted small' }, `${m.count}× · ${money(m.spend)}`))),
    h('label', { class: 'field' }, h('span', {}, 'Prikazno ime'), input),
    h('p', { class: 'muted small' }, 'Ime se pokaže namesto opisa z izpiska (izvirnik ostane shranjen). Če več prejemnikom daš isto ime, se združijo. ', keys.length > 1 ? `Združeni ključi: ${keys.join(', ')}.` : `Ključ: ${keys[0]}.`),
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Zapri'),
      h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); openTxFilter({ gkey: m.gkey, name: m.name, all: S.filter.all }); } }, 'Transakcije'),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        const next = { ...al };
        const v = input.value.trim();
        for (const k of keys) {
          if (v) next[k] = v;
          else delete next[k];
        }
        await saveMeta('aliases', next);
        dlg.close();
        toast(v ? 'Ime shranjeno' : 'Ime odstranjeno');
        render();
      } }, 'Shrani ime'),
    ),
  ));
  dlg.showModal();
}

// ---------- hitro razvrščanje ----------
function openQuick(mode) {
  const dlg = $('#txdlg');
  const filter = mode === 'osebe'
    ? (t) => t.cat === 'osebe' && !t.manualCat && !(t.splits && t.splits.length)
    : (t) => !(t.splits && t.splits.length) && !S.catMap[t.cat];
  const groups = quickGroups(S.tx, filter, aliases());
  if (!groups.length) {
    toast('Ni česa razvrstiti.');
    return;
  }
  const st = { gi: 0, one: false, ti: 0, done: 0 };

  const catButtons = (onPick, current) => {
    const types = [['odhodek', 'Stroški'], ['investicija', 'Investicije'], ['prihodek', 'Prihodki'], ['prenos', 'Ne šteje']];
    return types.map(([type, label]) => {
      const cs = S.cats.filter((c) => c.type === type && !(mode === 'osebe' && c.id === 'osebe'));
      return cs.length ? h('div', { class: 'qgroup' }, h('span', { class: 'qlabel' }, label),
        h('div', { class: 'qgrid' }, cs.map((c) => h('button', { type: 'button', class: `qcat${c.id === current ? ' on' : ''}`, onclick: () => onPick(c.id) }, c.name)))) : null;
    });
  };

  async function save(txs, cat, remember, key) {
    const ruleOps = { store: 'rules', put: [], del: [] };
    if (remember && key) {
      const existing = S.rules.find((r) => r.op === 'je' && r.value === key);
      const rule = existing ? { ...existing, cat, src: 'uporabnik' } : { id: `u:${Date.now()}`, op: 'je', value: key, cat, src: 'uporabnik', created: new Date().toISOString() };
      S.rules = S.rules.filter((r) => r.id !== rule.id).concat(rule);
      ruleOps.put.push(rule);
      for (const t of txs) t.manualCat = null;
    } else {
      for (const t of txs) t.manualCat = cat;
    }
    const changed = recategorize();
    await db.commit([ruleOps, { store: 'tx', put: [...new Set([...txs, ...changed])] }]);
    st.done += txs.length;
  }

  function next() {
    st.gi++;
    st.one = false;
    st.ti = 0;
    step();
  }

  function step() {
    if (st.gi >= groups.length) {
      dlg.close();
      toast(st.done ? `Razvrščeno: ${txWord(st.done)}` : 'Končano');
      render();
      return;
    }
    const g = groups[st.gi];
    const live = g.txs.filter(filter);
    if (!live.length) return next();
    const progress = h('p', { class: 'muted small qprog' }, `${st.gi + 1} / ${groups.length} · ${mode === 'osebe' ? 'plačila osebam' : 'nerazvrščeno'}`);
    const sumTxt = [g.out ? `odliv ${money(g.out)}` : '', g.inn ? `priliv ${money(g.inn)}` : ''].filter(Boolean).join(' · ');
    if (!st.one) {
      const remember = h('input', { type: 'checkbox', checked: !g.person && g.key ? true : null, disabled: g.key ? null : true });
      mount(dlg, h('div', { class: 'sheet-body' },
        progress,
        h('div', { class: 'sheet-head' }, h('div', {}, h('h2', { id: 'txdlg-title' }, g.name), h('p', { class: 'muted small' }, `${txWord(live.length)} · ${sumTxt}`))),
        h('ul', { class: 'qtx' }, live.slice(0, 6).map((t) => h('li', {},
          h('span', {}, `${shortDate(t.date)} ${t.date.slice(0, 4)}`, t.opis && t.opis !== t.display ? h('span', { class: 'muted block small' }, t.opis) : null),
          h('span', { class: `txamt${t.amount > 0 ? ' pos' : ''}` }, signed(t.amount))))),
        live.length > 6 ? h('p', { class: 'muted small' }, `… in še ${live.length - 6}`) : null,
        h('label', { class: 'check small' }, remember, h('span', {}, g.person ? 'Zapomni si za to osebo tudi v prihodnje' : 'Zapomni si za tega prejemnika tudi v prihodnje')),
        catButtons(async (cat) => { await save(live, cat, remember.checked, g.key); next(); }),
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); render(); } }, 'Končaj'),
          live.length > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => { st.one = true; st.ti = 0; step(); } }, 'Ena po ena') : null,
          h('button', { class: 'btn', type: 'button', onclick: next }, 'Preskoči'),
        ),
      ));
    } else {
      if (st.ti >= live.length) return next();
      const t = live[st.ti];
      mount(dlg, h('div', { class: 'sheet-body' },
        progress,
        h('div', { class: 'sheet-head' },
          h('div', {}, h('h2', { id: 'txdlg-title' }, g.name), h('p', { class: 'muted small' }, `${st.ti + 1}. od ${live.length} · ${fmtDate(t.date)}`, t.opis && t.opis !== t.display ? ` · ${t.opis}` : '', t.ref ? ` · ${t.ref}` : '')),
          h('span', { class: `bigamt${t.amount > 0 ? ' pos' : ''}` }, signed(t.amount)),
        ),
        catButtons(async (cat) => { await save([t], cat, false, null); step(); }),
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); render(); } }, 'Končaj'),
          h('button', { class: 'btn', type: 'button', onclick: () => { st.one = false; step(); } }, 'Nazaj'),
          h('button', { class: 'btn', type: 'button', onclick: () => { st.ti++; step(); } }, 'Preskoči'),
        ),
      ));
    }
    dlg.scrollTop = 0;
  }
  step();
  if (!dlg.open) dlg.showModal();
}

function openTx(t) {
  const dlg = $('#txdlg');
  const key = nameKey(t.display);
  const existingRule = key ? S.rules.find((r) => r.op === 'je' && r.value === key) : null;
  const catOptions = (sel) => [
    h('option', { value: '' }, '— Nerazvrščeno —'),
    ['odhodek', 'investicija', 'prihodek', 'prenos'].map((type) => h('optgroup', { label: TYPE_LABEL[type] },
      S.cats.filter((c) => c.type === type).map((c) => h('option', { value: c.id, selected: c.id === sel ? true : null }, c.name)))),
  ];
  const select = h('select', { class: 'select', 'aria-label': 'Kategorija' }, catOptions(t.cat));
  const applyAll = h('input', { type: 'checkbox', checked: key ? true : null, disabled: key ? null : true });
  const spread = h('select', { class: 'select', 'aria-label': 'Razdeli na mesece' },
    SPREAD_OPTIONS.map((n) => h('option', { value: String(n), selected: (t.spread || 1) === n ? true : null }, n === 1 ? 'Ne, ves znesek v tem mesecu' : `${n} ${plural(n, 'mesec', 'meseca', 'mesece', 'mesecev')} · ${money(Math.round(Math.abs(t.amount) / n))}/mes.`)));
  const tagInput = h('input', { class: 'input', value: (t.tags || []).join(', '), placeholder: 'brez oznak', list: 'taglist', 'aria-label': 'Oznake', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  const tagList = h('datalist', { id: 'taglist' }, tagsAll().map((tg) => h('option', { value: tg })));

  // urejevalnik delitve med kategorije
  const abs = Math.abs(t.amount);
  const splitRows = h('div', { class: 'splitrows' });
  const remain = h('p', { class: 'small' });
  const addSplitRow = (cat = '', amount = '') => {
    const sel = h('select', { class: 'select', 'aria-label': 'Kategorija dela' }, catOptions(cat));
    const inp = h('input', { class: 'input amount', inputmode: 'decimal', value: amount, placeholder: '0,00 €', 'aria-label': 'Znesek dela' });
    const del = h('button', { class: 'iconbtn small', type: 'button', 'aria-label': 'Odstrani vrstico', onclick: () => { row.remove(); updRemain(); } }, '×');
    const row = h('div', { class: 'splitrow' }, sel, inp, del);
    inp.addEventListener('input', updRemain);
    splitRows.append(row);
  };
  const readSplits = () => [...splitRows.children].map((r) => ({ cat: r.querySelector('select').value || null, c: parseEuro(r.querySelector('input').value) }));
  function updRemain() {
    const rows = readSplits();
    const sum = rows.reduce((a, r) => a + (Number.isFinite(r.c) && r.c ? r.c : 0), 0);
    const left = abs - sum;
    remain.textContent = left === 0 ? '✓ Razdeljeno do centa.' : left > 0 ? `Nerazporejeno še ${money(left)}.` : `Preveč za ${money(-left)}.`;
    remain.className = `small ${left === 0 ? 'okt' : 'warnt'}`;
  }
  if (t.splits?.length) t.splits.forEach((p) => addSplitRow(p.cat || '', euroInput(p.amount)));
  else {
    addSplitRow(t.cat || '', euroInput(abs));
    addSplitRow('', '');
  }
  updRemain();
  const splitBox = h('details', { class: 'more', open: t.splits?.length ? true : null },
    h('summary', {}, t.splits?.length ? `Razdeljeno na ${t.splits.length} ${plural(t.splits.length, 'del', 'dela', 'dele', 'delov')}` : 'Razdeli med več kategorij'),
    h('p', { class: 'muted small' }, `Skupaj ${money(abs)}. Npr. nakup v trgovini: del hrana, del dom.`),
    splitRows,
    remain,
    h('div', { class: 'sheet-actions left' },
      h('button', { class: 'btn small', type: 'button', onclick: () => { addSplitRow(); updRemain(); } }, '+ Vrstica'),
      t.splits?.length ? h('button', { class: 'btn small danger', type: 'button', onclick: async () => { await saveTx(t, { splits: [] }); dlg.close(); } }, 'Odstrani delitev') : null,
    ),
  );

  const srcText = {
    rocno: 'Kategorijo si izbral ročno.',
    pravilo: 'Kategorija po tvojem pravilu.',
    privzeto: 'Kategorija po vgrajenem pravilu.',
    samodejno: t.own ? 'Lasten prenos – samodejno.' : 'Samodejno po vrsti transakcije.',
    brez: 'Brez kategorije.',
  }[t.catSrc || 'brez'];
  const row = (label, val) => (val ? h('div', { class: 'dl' }, h('dt', {}, label), h('dd', {}, val)) : null);

  async function onSave() {
    let splits;
    if (splitBox.open) {
      const rows = readSplits().filter((r) => r.c || r.cat);
      const filled = rows.filter((r) => Number.isFinite(r.c) && r.c > 0);
      const changedSplit = filled.length > 1 || (t.splits?.length && filled.length);
      if (changedSplit) {
        if (rows.some((r) => !Number.isFinite(r.c) || r.c <= 0)) return toast('Vpiši veljavne zneske delitve.');
        const sum = filled.reduce((a, r) => a + r.c, 0);
        if (sum !== abs) return toast(`Delitev mora dati skupaj ${money(abs)}.`);
        const sign = t.amount < 0 ? -1 : 1;
        splits = filled.length > 1 ? filled.map((r) => ({ cat: r.cat, amount: sign * r.c })) : [];
      }
    }
    const tags = [...new Set(tagInput.value.split(',').map((x) => x.trim().replace(/^#/, '')).filter(Boolean))].slice(0, 10);
    const newCat = select.value || null;
    const catChanged = newCat !== (t.cat || null);
    // Kategorijo (in pravilo) spremenimo samo, če jo je uporabnik dejansko spremenil.
    await saveTx(t, { catId: catChanged ? newCat : undefined, forAll: applyAll.checked && !!key, splits, spread: Number(spread.value), tags });
    dlg.close();
  }

  mount(dlg, h('form', { method: 'dialog', class: 'sheet-body' },
    h('div', { class: 'sheet-head' },
      h('div', {}, h('h2', { id: 'txdlg-title' }, nameOf(t)), h('p', { class: 'muted small' }, fmtDate(t.date), nameOf(t) !== t.display ? ` · ${t.display}` : '')),
      h('span', { class: `bigamt${t.amount > 0 ? ' pos' : ''}` }, signed(t.amount)),
    ),
    h('label', { class: 'field' }, h('span', {}, 'Kategorija'), select),
    h('label', { class: 'check' }, applyAll, h('span', {}, key ? `Uporabi za vse transakcije »${key}« (zdaj in v prihodnje)` : 'Ta transakcija nima prejemnika za pravilo.')),
    h('p', { class: 'muted small' }, srcText, existingRule ? ` Obstaja pravilo za »${key}« → ${catName(existingRule.cat)}.` : ''),
    splitBox,
    h('label', { class: 'field' }, h('span', {}, 'Razdeli na mesece'), h('span', { class: 'fieldhelp' }, 'Za letne in občasne stroške (zavarovanje, registracija …).'), spread),
    h('label', { class: 'field' }, h('span', {}, 'Oznake'), h('span', { class: 'fieldhelp' }, 'Ločene z vejico, npr. dopust, kombi.'), tagInput, tagList),
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Zapri'),
      t.manualCat ? h('button', { class: 'btn', type: 'button', onclick: async () => { await saveTx(t, { reset: true }); dlg.close(); } }, 'Samodejno') : null,
      h('button', { class: 'btn primary', type: 'button', onclick: onSave }, 'Shrani'),
    ),
    h('details', { class: 'more' },
      h('summary', {}, 'Podrobnosti'),
      h('dl', {},
        row('Opis na izpisku', t.display),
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
        row('Račun', `${accountName(t.account)} (${maskIban(t.account)})`),
        t.own && t.cpIban ? row('Na tvoj račun', `${maskIban(t.cpIban)}${accountsList().includes(t.cpIban) ? ` · ${accountName(t.cpIban)}` : ' · izpisek še ni uvožen'}`) : null,
        t.internal ? row('Prenos', 'Med tvojimi uvoženimi računi – ne šteje v porabo.') : null,
      ),
    ),
  ));
  dlg.showModal();
}

// Shrani spremembe transakcije. catId/forAll: kategorija (in pravilo); splits: [] odstrani delitev; spread; tags; reset: nazaj na samodejno.
async function saveTx(t, { catId, forAll = false, splits, spread, tags, reset = false }) {
  const key = nameKey(t.display);
  const ruleOps = { store: 'rules', put: [], del: [] };
  if (reset) {
    t.manualCat = null;
  } else if (catId !== undefined) {
    if (forAll && key) {
      const existing = S.rules.find((r) => r.op === 'je' && r.value === key);
      if (catId) {
        const rule = existing ? { ...existing, cat: catId, src: 'uporabnik' } : { id: `u:${Date.now()}`, op: 'je', value: key, cat: catId, src: 'uporabnik', created: new Date().toISOString() };
        S.rules = S.rules.filter((r) => r.id !== rule.id).concat(rule);
        ruleOps.put.push(rule);
      } else if (existing) {
        S.rules = S.rules.filter((r) => r.id !== existing.id);
        ruleOps.del.push(existing.id);
      }
      t.manualCat = null;
    } else if (catId !== t.cat || t.manualCat) {
      t.manualCat = catId;
    }
  }
  if (splits !== undefined) {
    if (splits.length) t.splits = splits;
    else delete t.splits;
  }
  if (spread !== undefined) {
    if (spread > 1) t.spread = spread;
    else delete t.spread;
  }
  if (tags !== undefined) {
    if (tags.length) t.tags = tags;
    else delete t.tags;
  }
  const changed = recategorize();
  const put = [...new Map([t, ...changed].map((x) => [x.id, x])).values()];
  await db.commit([ruleOps, { store: 'tx', put }]);
  toast(ruleOps.put.length ? `Pravilo shranjeno · posodobljenih ${Math.max(changed.length, 1)} transakcij` : 'Shranjeno');
  render();
}

// ---------- NAČRT ----------
function renderNacrt() {
  const root = $('#view-nacrt');
  if (!S.tx.length) {
    mount(root, empty('Še ni podatkov', 'Limiti, ponavljajoči in letni stroški se pokažejo po prvem uvozu.', importBtn()));
    return;
  }
  const st = monthStats(S.month);
  const spentBy = Object.fromEntries(st.exp.map((e) => [e.id, e.v]));
  const expCats = S.cats.filter((c) => c.type === 'odhodek');

  // limiti
  let limitsCard;
  if (S.editLimits) {
    const inputs = expCats.map((c) => [c, h('input', { class: 'input amount', inputmode: 'decimal', value: euroInput(c.limit), placeholder: 'brez', 'aria-label': `Limit za ${c.name}` })]);
    limitsCard = h('div', { class: 'card' },
      h('h3', {}, 'Mesečni limiti'),
      h('p', { class: 'muted small' }, 'Vpiši mesečni znesek za kategorije, ki jih želiš spremljati. Prazno = brez limita.'),
      h('div', { class: 'limitedit' }, inputs.map(([c, inp]) => h('label', { class: 'limitfield' }, h('span', {}, c.name), h('span', { class: 'withunit' }, inp, h('span', { class: 'unit' }, '€'))))),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { S.editLimits = false; renderNacrt(); } }, 'Prekliči'),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          const changed = [];
          for (const [c, inp] of inputs) {
            const v = parseEuro(inp.value);
            if (Number.isNaN(v)) return toast(`Neveljaven znesek pri »${c.name}«.`);
            const lim = v && v > 0 ? v : 0;
            if ((c.limit || 0) !== lim) {
              if (lim) c.limit = lim;
              else delete c.limit;
              changed.push(c);
            }
          }
          if (changed.length) await db.putMany('cats', changed);
          S.editLimits = false;
          toast('Limiti shranjeni');
          renderNacrt();
        } }, 'Shrani'),
      ),
    );
  } else {
    const limited = expCats.filter((c) => c.limit > 0);
    limitsCard = h('div', { class: 'card' },
      h('div', { class: 'cardhead' }, h('h3', {}, `Limiti · ${S.month ? monthName(S.month) : ''}`), h('button', { class: 'linkbtn', type: 'button', onclick: () => { S.editLimits = true; renderNacrt(); } }, limited.length ? 'Uredi' : 'Nastavi')),
      limited.length ? limited.map((c) => limitRow(c, spentBy[c.id] || 0)) : h('p', { class: 'muted small' }, 'Še nimaš limitov. Npr. »Hrana in trgovine 400 €« – v pregledu boš videl, koliko ti ostane.'),
      limited.length ? h('p', { class: 'muted small' }, `Skupaj limiti ${money(limited.reduce((a, c) => a + c.limit, 0))} / mesec.`) : null,
    );
  }

  // ponavljajoči stroški
  const recAll = recurring();
  const rec = recAll.filter((r) => S.showHidden || !r.hidden);
  const active = recAll.filter((r) => !r.hidden && r.status === 'aktivno');
  const hiddenCount = recAll.filter((r) => r.hidden).length;
  const setHidden = async (key, hide) => {
    const set = new Set(S.meta.recHidden || []);
    if (hide) set.add(key);
    else set.delete(key);
    await saveMeta('recHidden', [...set]);
    renderNacrt();
  };
  const recCard = h('div', { class: 'card' },
    h('h3', {}, 'Ponavljajoči stroški'),
    recAll.length ? h('p', { class: 'recsum' },
      h('strong', {}, `${money(active.reduce((a, r) => a + r.monthly, 0))} na mesec`),
      h('span', { class: 'muted small' }, `${money(active.reduce((a, r) => a + r.yearly, 0))} na leto · ${active.length}\u00a0${plural(active.length, 'aktiven', 'aktivna', 'aktivni', 'aktivnih')}`),
    ) : h('p', { class: 'muted small' }, 'Za prepoznavo potrebujem vsaj dva meseca podatkov. Naročnine, trajniki in položnice se pokažejo, ko se plačilo istemu prejemniku ponovi.'),
    rec.length ? h('ul', { class: 'reclist' }, rec.map((r) => h('li', { class: r.hidden ? 'dim' : '' },
      h('div', { class: 'recmain' },
        h('span', { class: 'rectitle' }, r.name),
        h('span', { class: 'recmeta' }, `${cap(r.cadence)} · ${money(r.avg)} · ${catName(r.cat)}`),
        h('span', { class: 'recmeta' },
          h('span', { class: `status ${r.status}` }, r.status === 'aktivno' ? '● Aktivno' : '○ Ustavljeno?'),
          ` · zadnjič ${shortDate(r.lastDate)}`,
          r.sure ? '' : ' · iz 2 plačil'),
      ),
      h('div', { class: 'recside' },
        h('span', { class: 'recamt' }, money(r.monthly)),
        h('span', { class: 'recper' }, 'na mesec'),
        h('button', { class: 'linkbtn small', type: 'button', onclick: () => setHidden(r.key, !r.hidden) }, r.hidden ? 'Pokaži' : 'Skrij'),
      ),
    ))) : null,
    hiddenCount ? h('button', { class: 'linkbtn small', type: 'button', onclick: () => { S.showHidden = !S.showHidden; renderNacrt(); } }, S.showHidden ? 'Skrij skrite' : `Pokaži skrite (${hiddenCount})`) : null,
  );

  // letni / občasni stroški
  const spreadTx = S.tx.filter((t) => t.spread > 1).sort((a, b) => b.date.localeCompare(a.date));
  const now = months().at(-1);
  const activeSpread = spreadTx.filter((t) => addMonths(t.month, t.spread - 1) >= now);
  const reserve = activeSpread.reduce((a, t) => a + Math.round(-t.amount / t.spread), 0);
  const yearlySuggest = recAll.filter((r) => r.gap >= 6 && !r.hidden).filter((r) => S.tx.some((t) => r.txIds.includes(t.id) && !(t.spread > 1)));
  const spreadCard = h('div', { class: 'card' },
    h('h3', {}, 'Letni in občasni stroški'),
    h('p', { class: 'muted small' }, 'Zavarovanje, registracija, letne naročnine … V transakciji izberi »razdeli na mesece«, pa se strošek enakomerno porazdeli in en mesec ne izgleda predrag.'),
    activeSpread.length ? h('p', { class: 'recsum' }, h('strong', {}, `${money(reserve)} na mesec`), h('span', { class: 'muted small' }, ' – toliko bi si mesečno odlagal za te stroške')) : null,
    spreadTx.length ? h('ul', { class: 'reclist' }, spreadTx.map((t) => h('li', {},
      h('button', { class: 'recmain plain', type: 'button', onclick: () => openTx(t) },
        h('span', { class: 'rectitle' }, nameOf(t)),
        h('span', { class: 'recmeta' }, `${money(-t.amount)} · ${shortDate(t.date)} ${t.date.slice(0, 4)}`),
        h('span', { class: 'recmeta' }, `Na ${t.spread} ${plural(t.spread, 'mesec', 'meseca', 'mesece', 'mesecev')}, do ${monthName(addMonths(t.month, t.spread - 1))}`),
      ),
      h('div', { class: 'recside' }, h('span', { class: 'recamt' }, money(Math.round(-t.amount / t.spread))), h('span', { class: 'recper' }, 'na mesec')),
    ))) : h('p', { class: 'muted small' }, 'Še nisi razdelil nobenega stroška.'),
    yearlySuggest.length ? h('div', { class: 'hint' },
      h('p', {}, h('strong', {}, 'Predlog: '), `${yearlySuggest.map((r) => r.name).join(', ')} – plačuješ ${yearlySuggest.length > 1 ? 'jih' : 'ga'} redko. Razdelim na mesece?`),
      h('button', { class: 'btn small', type: 'button', onclick: async () => {
        const put = [];
        for (const r of yearlySuggest) for (const t of S.tx) if (r.txIds.includes(t.id) && !(t.spread > 1)) { t.spread = Math.min(24, r.gap); put.push(t); }
        await db.putMany('tx', put);
        toast(`Razdeljenih ${txWord(put.length)}`);
        renderNacrt();
      } }, 'Razdeli'),
    ) : null,
  );

  // oznake
  const tagTotals = {};
  for (const t of S.tx) for (const tg of t.tags || []) {
    tagTotals[tg] ||= { spend: 0, count: 0 };
    tagTotals[tg].count++;
    if (t.amount < 0) tagTotals[tg].spend -= t.amount;
  }
  const tagEntries = Object.entries(tagTotals).sort((a, b) => b[1].spend - a[1].spend);
  const tagCard = h('div', { class: 'card' },
    h('h3', {}, 'Oznake'),
    tagEntries.length ? h('ul', { class: 'reclist' }, tagEntries.map(([tg, v]) => h('li', {},
      h('button', { class: 'recmain plain', type: 'button', onclick: () => openTxFilter({ tag: tg, all: true }) }, h('span', { class: 'rectitle' }, `#${tg}`), h('span', { class: 'recmeta' }, txWord(v.count))),
      h('div', { class: 'recside' }, h('span', { class: 'recamt' }, money(v.spend))),
    ))) : h('p', { class: 'muted small' }, 'Oznake dodaš v transakciji (npr. »dopust«, »kombi«). Tukaj vidiš, koliko te je stal vsak projekt ali potovanje – čez vse mesece in kategorije.'),
  );

  mount(root, monthBar(renderNacrt), limitsCard, recCard, spreadCard, tagCard);
}

// ---------- UVOZ ----------
const izpiskov = (n) => `${n} ${plural(n, 'izpisek', 'izpiska', 'izpiski', 'izpiskov')}`;
const izpiskeAcc = (n) => `${n} ${plural(n, 'izpisek', 'izpiska', 'izpiske', 'izpiskov')}`;
const check = (state, text, extra = null) => h('li', { class: `chk ${state}` },
  h('span', { class: 'chk-icon', 'aria-hidden': 'true' }, { ok: '✓', warn: '!', err: '✗' }[state]),
  h('span', {}, text, extra ? h('span', { class: 'muted small block' }, extra) : null));
const IBAN_WARN = 'Ne najdem številke računa (IBAN) v naslovu izpiska.';

// Obdobje izpiska: cel mesec kot »november 2026«, sicer datumi; ocenjeno obdobje je označeno.
function periodLabel(from, to, guessed = false) {
  if (!from) return 'obdobje neznano';
  const full = from.slice(8) === '01' && from.slice(0, 7) === (to || '').slice(0, 7) && periodFromTx([{ month: to.slice(0, 7) }])?.periodTo === to;
  return `${full ? monthName(from.slice(0, 7)) : `${fmtDate(from)} – ${fmtDate(to)}`}${guessed ? ' (ocena)' : ''}`;
}
const accLabel = (acc) => (acc ? accountName(acc) : 'Račun ?');
const GEN = ['januarja', 'februarja', 'marca', 'aprila', 'maja', 'junija', 'julija', 'avgusta', 'septembra', 'oktobra', 'novembra', 'decembra'];
const monthGen = (ym) => `${GEN[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`; // »od oktobra 2026«

function renderUvoz() {
  const root = $('#view-uvoz');
  const p = S.pending;
  const reading = p?.status === 'reading';
  mount(root,
    installHint(),
    h('div', { class: 'card' },
      h('h2', {}, 'Uvoz izpiska'),
      h('p', { class: 'muted' }, 'Mesečne izpiske iz Bank@Net/mBank@Net shrani v Datoteke in jih izberi tukaj – lahko več naenkrat. Preberejo se samo na tem telefonu.'),
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary block', type: 'button', disabled: reading || null, onclick: () => $('#pdfpick').click() }, 'Izberi izpisek (PDF)'),
        h('button', { class: 'btn block', type: 'button', disabled: reading || null, onclick: pasteStatement }, 'Prilepi izpisek (iz bližnjice)'),
      ),
      shortcutHelp(),
    ),
    reading ? h('p', { class: 'card', role: 'status' }, p.n > 1 ? `Berem izpisek ${p.i}/${p.n} …` : 'Berem izpisek …') : null,
    p?.error ? h('div', { class: 'card error' }, h('strong', {}, p.paste ? 'Izpiska ni bilo mogoče prilepiti. ' : 'Izpiska ni bilo mogoče prebrati. '), p.error) : null,
    p?.an ? (p.an.items.length === 1 ? importReport(p) : multiReport(p)) : null,
    missingCard(),
    batchList(),
    h('p', { class: 'muted small center' }, 'Izpisek se ne prebere pravilno? ', h('a', { href: 'analiza.html' }, 'Orodje za analizo postavitve')),
  );
  laterReload();
}

function shortcutHelp() {
  return h('details', { class: 'more shortcut' },
    h('summary', {}, 'Kako nastavim bližnjico?'),
    h('p', { class: 'muted small' }, 'Z bližnjico izpisek iz Bank@Net pošlješ v Porabo brez shranjevanja v Datoteke. Nastaviš jo enkrat:'),
    h('ol', { class: 'steps small' },
      h('li', {}, 'Bližnjice (Shortcuts) → + → ime »V Porabo«.'),
      h('li', {}, 'ⓘ → »Pokaži na listu za deljenje« (Show in Share Sheet), vnos samo PDF.'),
      h('li', {}, 'Dodaj »Kodiraj z Base64« (Base64 Encode), prelomi vrstic: Brez (Line Breaks: None).'),
      h('li', {}, 'Dodaj »Kopiraj v odložišče« (Copy to Clipboard) in vklopi »Samo lokalno« (Local Only), če je na voljo.'),
      h('li', {}, 'Dodaj »Pokaži obvestilo« (Show Notification): »Izpisek kopiran – odpri Porabo.«'),
    ),
    h('p', { class: 'small' }, h('strong', {}, 'Uporaba: '), 'Bank@Net → izpisek → Deli → V Porabo → odpri Porabo → Uvoz → Prilepi izpisek. iPhone vpraša za dovoljenje – tapni »Prilepi«.'),
    h('p', { class: 'muted small' }, 'Izpisek gre samo skozi odložišče tega telefona; aplikacija ga ne shrani, shrani le transakcije, ko potrdiš uvoz.'),
  );
}

// Prilepi izpisek iz odložišča (bližnjica ga kodira v Base64). readText mora biti prvi await, sicer iOS zavrne dostop.
async function pasteStatement() {
  if (S.pending?.status === 'reading') return;
  const fail = (msg) => {
    S.pending = { error: msg, paste: true };
    renderUvoz();
  };
  if (!navigator.clipboard?.readText) return fail('Odložišča ni mogoče brati – uporabi »Izberi izpisek«.');
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch (err) {
    return fail(err?.name === 'NotAllowedError' ? 'Dostop do odložišča ni dovoljen – tapni »Prilepi«, ko ga iPhone ponudi.' : 'Odložišča ni mogoče brati – uporabi »Izberi izpisek«.');
  }
  let bytes;
  try {
    bytes = decodePdfBase64(text);
  } catch (err) {
    return fail(err.message);
  } finally {
    text = null;
  }
  pickStatements([new File([bytes], 'odložišče.pdf', { type: 'application/pdf' })]);
}

// Prebere izbrane izpiske enega za drugim (nikoli vzporedno) in pripravi poročilo.
async function pickStatements(files) {
  if (S.pending?.status === 'reading') return toast('Počakaj – berem izpisek …');
  const n = files.length;
  S.pending = { status: 'reading', n, i: 0 };
  renderUvoz();
  const items = [];
  await whileBusy(async () => {
    for (let i = 0; i < n; i++) {
      S.pending.i = i + 1;
      if (n > 1) renderUvoz();
      try {
        items.push({ name: files[i].name, res: parseStatement(await readPdf(files[i])) });
      } catch (err) {
        items.push({ name: files[i].name, error: err?.message || String(err) });
      }
    }
  });
  if (n === 1 && items[0].error) S.pending = { error: items[0].error };
  else {
    S.pending = { items, orphanAcc: '', accMode: '', ibanText: '', accName: '' };
    try {
      analyze();
    } catch (err) {
      S.pending = { error: err?.message || String(err) };
    }
  }
  renderUvoz();
}

// Analiza brez ponovnega branja PDF-jev (podvojene, prekrivanje, prenosi med računi) – znova ob izbiri računa.
function analyze() {
  const p = S.pending;
  p.an = analyzeImport({ items: p.items, orphanAcc: p.orphanAcc, tx: S.tx, batches: S.batches, rules: S.rules });
}

// Izbira računa za izpiske brez IBAN-a (uvoz) ali za stare izpiske brez računa (Nastavitve → Računi).
// st: { accMode, ibanText, accName, orphanAcc }; onSelect: ob izbiri v seznamu; onInput: ob vnosu IBAN-a (brez izrisa).
function accountPicker(st, { onSelect, onInput, label = 'Kateri račun je to?' }) {
  const accs = accountsList();
  const targets = ownTargets(S.tx).accounts.filter((a) => !accs.includes(a.iban));
  const opt = (value, text) => h('option', { value, selected: st.accMode === value ? true : null }, text);
  const sel = h('select', { class: 'select', 'aria-label': label },
    opt('', '— izberi račun —'),
    targets.length ? h('optgroup', { label: 'Računi, na katere nakazuješ' }, targets.map((a) => opt(a.iban, `Račun ••••${a.iban.slice(-4)}${a.label ? ` · ${a.label}` : ''} · ${a.count} ${plural(a.count, 'prenos', 'prenosa', 'prenosi', 'prenosov')}`))) : null,
    accs.length ? h('optgroup', { label: 'Že uvoženi računi' }, accs.map((iban) => opt(iban, `${accountName(iban)} · ${maskIban(iban)}`))) : null,
    opt('__new', 'Drug račun (vpišem IBAN)'),
  );
  const ibanIn = h('input', { class: 'input', value: st.ibanText || '', placeholder: 'SI56 …', 'aria-label': 'IBAN računa', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false' });
  const err = h('p', { class: 'small warnt', role: 'alert' }, 'IBAN ni veljaven.');
  const showErr = (force) => {
    const v = normIban(ibanIn.value);
    err.hidden = !v || isIban(v) || (!force && v.length < 15);
  };
  showErr(true);
  ibanIn.addEventListener('input', () => {
    st.ibanText = ibanIn.value;
    showErr(false);
    const v = isIban(ibanIn.value) ? normIban(ibanIn.value) : '';
    if (v !== st.orphanAcc) {
      st.orphanAcc = v;
      onInput?.();
    }
  });
  ibanIn.addEventListener('change', () => showErr(true));
  sel.addEventListener('change', () => {
    st.accMode = sel.value;
    st.orphanAcc = sel.value === '__new' ? (isIban(st.ibanText) ? normIban(st.ibanText) : '') : sel.value;
    onSelect?.();
  });
  const isNew = st.orphanAcc ? !accs.includes(st.orphanAcc) : st.accMode === '__new' || targets.some((a) => a.iban === st.accMode);
  const nameIn = h('input', { class: 'input', value: st.accName || '', placeholder: 'npr. Kartica', 'aria-label': 'Ime računa', autocomplete: 'off' });
  nameIn.addEventListener('input', () => { st.accName = nameIn.value; });
  return h('div', { class: 'accpick' },
    h('label', { class: 'field' }, h('span', {}, label), sel),
    st.accMode === '__new' ? h('label', { class: 'field' }, h('span', {}, 'IBAN'), ibanIn, err) : null,
    st.accMode && isNew ? h('label', { class: 'field' }, h('span', {}, 'Ime računa (neobvezno)'), nameIn) : null,
  );
}

// Poročilo za en izpisek (enako kot prej, dodana izbira računa, če IBAN-a ni v glavi).
function importReport(p) {
  const body = h('div', { class: 'reportbody' });
  const a0 = p.an.items[0];
  const picker = a0.needsAcc && a0.res.ok ? accountPicker(p, { onSelect: () => { analyze(); renderUvoz(); }, onInput: () => { analyze(); build(); } }) : null;
  const m0 = a0.res.meta;
  const card = h('div', { class: 'card report' }, h('h3', {}, `Izpisek${m0.stmtNo ? ` št. ${m0.stmtNo}` : ''} · ${a0.res.bank}`), picker, body);
  function build() {
    const a = p.an.items[0];
    const { res, fresh, dup, overlap, legacyDup } = a;
    const m = res.meta;
    const sm = res.summary;
    const checks = [];
    for (const e of res.errors) checks.push(check('err', e));
    if (res.ok) checks.push(check('ok', `Stanje se izide: ${money(sm.opening)} + promet ${signed(res.totals.net)} = ${money(sm.closing)}.`));
    if (sm && !res.rowMismatches.length && res.transactions.length) checks.push(check('ok', `Tekoče stanje se ujema v vseh ${res.transactions.length} vrsticah.`));
    for (const w of res.warnings) if (!(a.needsAcc && w === IBAN_WARN)) checks.push(check('warn', w));
    if (overlap.length) checks.push(check('warn', `Obdobje se prekriva z že uvoženim izpiskom${overlap[0].stmtNo ? ` št. ${overlap[0].stmtNo}` : ''}. Že uvožene transakcije bodo preskočene.`));
    if (legacyDup) checks.push(check(fresh.length ? 'warn' : 'err', 'Ta izpisek je že uvožen brez računa – dodeli ga v Nastavitve → Računi.'));
    else if (dup) checks.push(check(fresh.length ? 'warn' : 'err', fresh.length ? `${dup} transakcij je že uvoženih – preskočim jih.` : 'Ta izpisek je že v celoti uvožen.'));
    if (p.an.internalNew) checks.push(check('ok', `${txWord(p.an.internalNew)} je prenosov med tvojimi računi – ne štejejo v porabo, da nič ni šteto dvakrat.`));
    const needAcc = a.needsAcc && !a.acc && res.ok && fresh.length > 0;
    const canImport = a.importable;
    const row = (label, val) => h('div', { class: 'dl' }, h('dt', {}, label), h('dd', {}, val));
    const accText = !a.acc ? 'ni v glavi izpiska – izberi ga zgoraj'
      : a.newAccount && accountsList().length ? `${maskIban(a.acc)} · nov račun`
        : `${maskIban(a.acc)}${accountsList().includes(a.acc) ? ` · ${accountName(a.acc)}` : ''}`;
    mount(body,
      h('dl', {},
        row('Obdobje', m.periodFrom ? `${fmtDate(m.periodFrom)} – ${fmtDate(m.periodTo)}${m.periodGuessed ? ' (ocena iz datumov)' : ''}` : '—'),
        row('Račun', accText),
        row('Transakcij', `${res.transactions.length} (novih ${fresh.length})`),
        sm ? row('Začetno stanje', money(sm.opening)) : null,
        sm ? row('Bremenitve / dobropisi', `${money(sm.debit)} / ${money(sm.credit)}`) : null,
        sm ? row('Končno stanje', money(sm.closing)) : null,
        canImport ? row('Samodejno razvrščenih', `${a.autoCat} od ${fresh.length}`) : null,
      ),
      h('ul', { class: 'checks' }, checks),
      res.rowMismatches.length ? h('details', { class: 'more' }, h('summary', {}, 'Vrstice, kjer se stanje ne ujema'),
        h('ul', { class: 'small' }, res.rowMismatches.slice(0, 15).map((r) => h('li', {}, `${fmtDate(r.date)} ${r.display}: pričakovano ${money(r.expected)}, na izpisku ${money(r.actual)}`)))) : null,
      !res.ok ? h('p', { class: 'small' }, 'Izpiska ne uvozim, da se v podatke ne prikradejo napake. Če je banka spremenila obliko, v ', h('a', { href: 'analiza.html' }, 'orodju za analizo'), ' izvozi postavitev in jo pošlji v pogovor s Claudom.') : null,
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { S.pending = null; renderUvoz(); } }, 'Prekliči'),
        h('button', { class: 'btn primary', type: 'button', disabled: canImport ? null : true, onclick: confirmImport }, canImport ? `Uvozi ${txWord(fresh.length)}` : needAcc ? 'Najprej izberi račun' : 'Uvoz ni mogoč'),
      ),
    );
  }
  build();
  return card;
}

// Poročilo za več izpiskov: ena vrstica na datoteko (ime datoteke samo na zaslonu, nikoli se ne shrani).
function multiReport(p) {
  const body = h('div', { class: 'reportbody' });
  const picker = p.an.needsAcc ? accountPicker(p, { label: 'Kateri račun so izpiski brez IBAN-a?', onSelect: () => { analyze(); renderUvoz(); }, onInput: () => { analyze(); build(); } }) : null;
  const card = h('div', { class: 'card report' }, h('h3', {}, `Izpiski: ${p.an.items.length}`), picker, body);
  function build() {
    const an = p.an;
    const rows = an.items.map((a) => {
      if (a.error) return check('err', `${a.name}: ${a.error}`);
      const m = a.res.meta;
      const per = periodLabel(m.periodFrom, m.periodTo, m.periodGuessed);
      if (!a.res.ok) return check('err', `${a.name}: ${a.res.errors[0] || 'izpiska ni mogoče uvoziti.'}`);
      if (a.needsAcc && !a.acc) return check('warn', `${per} · ni številke računa – izberi račun zgoraj`);
      const label = `${accLabel(a.acc)} · ${per}`;
      if (!a.fresh.length) return check('warn', a.legacyDup ? `${label} · že uvožen brez računa – dodeli ga v Nastavitve → Računi.` : `${label} · že uvožen`);
      const notes = a.res.warnings.filter((w) => !(a.needsAcc && w === IBAN_WARN) && !w.startsWith('Obdobje ni v glavi'));
      return check('ok', `${label} · ${a.fresh.length} ${plural(a.fresh.length, 'nova', 'novi', 'nove', 'novih')}${a.dup ? ` (${a.dup} že uvoženih)` : ''}`, notes.length ? notes.join(' ') : null);
    });
    const k = an.importable.length;
    const blocked = an.needsAcc && !p.orphanAcc;
    const can = k > 0 && !blocked;
    mount(body,
      h('ul', { class: 'checks' }, rows,
        can && an.internalNew ? check('ok', `${txWord(an.internalNew)} je prenosov med tvojimi računi – ne štejejo v porabo.`) : null),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { S.pending = null; renderUvoz(); } }, 'Prekliči'),
        h('button', { class: 'btn primary', type: 'button', disabled: can ? null : true, onclick: confirmImport },
          can ? `Uvozi ${izpiskeAcc(k)} (${txWord(an.totalFresh)})` : blocked && an.items.some((a) => a.res?.ok) ? 'Najprej izberi račun' : 'Uvoz ni mogoč'),
      ),
    );
  }
  build();
  return card;
}

async function confirmImport() {
  const p = S.pending;
  if (!p?.an || p.saving) return;
  const an = p.an;
  const list = an.importable;
  if (!list.length || (an.needsAcc && !p.orphanAcc)) return;
  p.saving = true;
  const ms = Date.now();
  const now = new Date(ms).toISOString();
  const fresh = [];
  const batches = list.map((a, i) => {
    const id = `b:${ms}:${i}`;
    for (const t of a.fresh) {
      t.batch = id;
      t.imported = now;
      t.manualCat = null;
    }
    fresh.push(...a.fresh);
    const m = a.res.meta;
    const b = { id, created: now, account: a.acc, stmtNo: m.stmtNo, stmtDate: m.stmtDate, periodFrom: m.periodFrom, periodTo: m.periodTo, opening: a.res.summary.opening, closing: a.res.summary.closing, count: a.fresh.length, skipped: a.dup };
    if (m.periodGuessed) b.periodGuessed = true;
    return b;
  });
  const prevAccounts = S.meta.accounts;
  const metaPut = [{ k: 'lastImport', v: now }];
  const nm = (p.accName || '').trim();
  if (nm && p.orphanAcc && list.some((a) => a.needsAcc) && !accountsList().includes(p.orphanAcc)) {
    S.meta.accounts = { ...(S.meta.accounts || {}), [p.orphanAcc]: nm };
    metaPut.push({ k: 'accounts', v: S.meta.accounts });
  }
  S.tx.push(...fresh);
  S.batches.push(...batches);
  const changed = recategorize();
  try {
    await whileBusy(() => db.commit([{ store: 'tx', put: [...new Set([...fresh, ...changed])] }, { store: 'batches', put: batches }, { store: 'meta', put: metaPut }]));
  } catch (err) {
    const ids = new Set(fresh.map((t) => t.id));
    const bids = new Set(batches.map((x) => x.id));
    S.tx = S.tx.filter((t) => !ids.has(t.id));
    S.batches = S.batches.filter((x) => !bids.has(x.id));
    S.meta.accounts = prevAccounts;
    recategorize();
    p.saving = false;
    toast(`Shranjevanje ni uspelo: ${err?.message || err}`);
    renderUvoz();
    return;
  }
  S.meta.lastImport = now;
  navigator.storage?.persist?.().catch(() => {});
  if (list.length === 1) {
    const counts = {};
    for (const t of fresh) counts[t.month] = (counts[t.month] || 0) + 1;
    S.month = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || months().at(-1);
  } else {
    S.month = fresh.map((t) => t.month).filter(Boolean).sort().at(-1) || months().at(-1);
  }
  S.pending = null;
  toast(list.length > 1 ? `Uvoženo: ${izpiskov(list.length)}, ${txWord(fresh.length)}` : `Uvoženo: ${txWord(fresh.length)}`);
  go('pregled');
}

// Kateri meseci po računih nimajo izpiska.
function missingCard() {
  const mm = missingMonths(S.batches, S.tx, new Date());
  if (!mm.length) return null;
  const many = mm.length > 1;
  const list = (ms) => (ms.length > 12 ? `${ms.slice(0, 12).map(monthName).join(', ')} in še ${ms.length - 12}` : ms.map(monthName).join(', '));
  const lack = (n) => `${plural(n, 'manjka', 'manjkata', 'manjkajo', 'manjka')} ${izpiskov(n)}`;
  return h('div', { class: 'card' },
    h('h3', {}, 'Manjkajoči izpiski'),
    h('ul', { class: 'checks' }, mm.map((x) => (x.missing.length
      ? check('warn', `${accountName(x.account)}: ${lack(x.missing.length)} – ${list(x.missing)}`)
      : check('ok', `${many ? `${accountName(x.account)}: vsi` : 'Vsi'} izpiski od ${monthGen(x.from)} do ${monthGen(x.to)} so uvoženi.`)))),
    mm.some((x) => x.missing.length) ? h('p', { class: 'muted small' }, 'Prenesi jih v Bank@Net in uvozi tukaj – lahko več naenkrat.') : null,
  );
}

// Obdobje izpiska; za stare izpiske brez obdobja ga ocenimo iz njihovih transakcij.
function batchPeriod(b) {
  if (b.periodFrom) return { from: b.periodFrom, to: b.periodTo, guessed: !!b.periodGuessed };
  const g = periodFromTx(S.tx.filter((t) => t.batch === b.id));
  return g ? { from: g.periodFrom, to: g.periodTo, guessed: true } : null;
}

function batchList() {
  if (!S.batches.length) return null;
  const groups = new Map([...accountsList(), ''].map((k) => [k, []]));
  for (const b of S.batches) {
    const k = b.account || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ b, per: batchPeriod(b) });
  }
  const used = [...groups].filter(([, l]) => l.length);
  const heads = used.length > 1 || used[0][0] === '';
  return h('div', { class: 'card' },
    h('h3', {}, 'Uvoženi izpiski'),
    used.map(([acc, list]) => [
      heads ? h('h4', { class: 'grouphead' }, acc ? `${accountName(acc)} · ${maskIban(acc)}` : 'Brez računa') : null,
      h('ul', { class: 'batches' }, list.sort((x, y) => (y.per?.from || '').localeCompare(x.per?.from || '')).map(({ b, per }) => h('li', {},
        h('div', {},
          h('strong', {}, `${b.stmtNo ? `Št. ${b.stmtNo} · ` : ''}${per ? `${fmtDate(per.from)} – ${fmtDate(per.to)}` : 'Izpisek'}`),
          h('span', { class: 'muted small block' }, `${txWord(b.count)} · uvoženo ${fmtDate(b.created.slice(0, 10))}${per?.guessed ? ' · obdobje ocenjeno' : ''}`),
        ),
        h('button', { class: 'btn small', type: 'button', onclick: () => undoBatch(b) }, 'Razveljavi'),
      ))),
    ]),
    used.some(([acc]) => acc === '') ? h('p', { class: 'muted small' }, 'Izpiske brez računa dodeliš v Nastavitve → Računi.') : null,
  );
}

async function undoBatch(b) {
  const ids = S.tx.filter((t) => t.batch === b.id).map((t) => t.id);
  if (!confirm(`Razveljavim uvoz izpiska${b.stmtNo ? ` št. ${b.stmtNo}` : ''}? Odstranim ${ids.length} transakcij (z ročnimi kategorijami, delitvami in oznakami vred). Pravila ostanejo.`)) return;
  await db.commit([{ store: 'tx', del: ids }, { store: 'batches', del: [b.id] }]);
  const gone = new Set(ids);
  S.tx = S.tx.filter((t) => !gone.has(t.id));
  S.batches = S.batches.filter((x) => x.id !== b.id);
  const changed = recategorize();
  if (changed.length) await db.putMany('tx', changed);
  if (!months().includes(S.month)) S.month = months().at(-1) || null;
  toast('Uvoz razveljavljen');
  render();
}

// ---------- NASTAVITVE ----------
function renderNastavitve() {
  const root = $('#view-nastavitve');
  const used = {};
  for (const t of S.tx) for (const p of parts(t)) if (p.cat) used[p.cat] = (used[p.cat] || 0) + 1;
  const newName = h('input', { class: 'input', placeholder: 'Nova kategorija', 'aria-label': 'Ime nove kategorije' });
  const newType = h('select', { class: 'select', 'aria-label': 'Vrsta nove kategorije' }, Object.entries(TYPE_LABEL).map(([v, l]) => h('option', { value: v }, l)));
  const ruleText = h('input', { class: 'input', placeholder: 'npr. ADMIRAL', 'aria-label': 'Besedilo pravila' });
  const ruleCat = h('select', { class: 'select', 'aria-label': 'Kategorija pravila' }, S.cats.map((c) => h('option', { value: c.id }, c.name)));
  const userRules = [...S.rules].sort((a, b) => a.value.localeCompare(b.value));
  const ex = claudeExport(S.tx, S.cats, { includeCategorized: S.claudeAll });
  const allBox = h('input', { type: 'checkbox', checked: S.claudeAll ? true : null, onchange: (e) => { S.claudeAll = e.target.checked; renderNastavitve(); } });
  const srcLabel = { uporabnik: '', claude: ' · Claude' };

  mount(root,
    h('div', { class: 'card' },
      h('h2', {}, 'Razvrščanje s Claudom'),
      h('p', { class: 'muted small' }, 'Aplikacija pripravi seznam prejemnikov (trgovine, podjetja): ime, kratek opis plačila, število plačil in skupni znesek. Brez IBAN-ov, referenc in imen oseb. Pošlješ ga Claudu, on vrne pravila, ti jih uvoziš. Aplikacija sama ostane brez povezave.'),
      h('ol', { class: 'steps small' },
        h('li', {}, 'Tapni »Kopiraj za Claude« in besedilo prilepi v pogovor s Claudom.'),
        h('li', {}, 'Claude odgovori z JSON-om – kopiraj njegov odgovor.'),
        h('li', {}, 'Tapni »Uvozi odgovor«, prilepi in potrdi.'),
      ),
      h('label', { class: 'check small' }, allBox, h('span', {}, 'Vključi tudi prejemnike, ki jih je razvrstilo vgrajeno pravilo (da jih Claude preveri)')),
      h('p', { class: 'small' }, ex.count ? `Na seznamu: ${ex.count} ${plural(ex.count, 'prejemnik', 'prejemnika', 'prejemniki', 'prejemnikov')}.` : 'Ni prejemnikov za razvrščanje.', ex.persons ? ` ${txWord(ex.persons)} osebam ni vključenih – te razvrsti ročno.` : ''),
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', disabled: ex.count ? null : true, onclick: () => copyForClaude(ex) }, 'Kopiraj za Claude'),
        h('button', { class: 'btn', type: 'button', disabled: ex.count ? null : true, onclick: () => shareOrDownload(JSON.stringify(ex.payload, null, 1), 'prejemniki-za-claude.json', 'application/json') }, 'Deli kot datoteko'),
        h('button', { class: 'btn', type: 'button', onclick: () => openRuleImport() }, 'Uvozi odgovor'),
      ),
    ),
    accountsCard(),
    h('div', { class: 'card' },
      h('h2', {}, 'Varnostna kopija'),
      h('p', { class: 'muted' }, 'Podatki so samo na tem telefonu. Kopijo shrani v Datoteke ali iCloud Drive – če aplikacijo izbrišeš z začetnega zaslona, se izbrišejo tudi podatki.'),
      h('p', { class: 'small' }, 'Preden aplikacijo izbrišeš ali znova dodaš na začetni zaslon, izvozi kopijo – nova namestitev je prazna, nato »Obnovi iz kopije«.'),
      h('p', { class: 'small' }, S.meta.lastBackup ? `Zadnja kopija: ${fmtDate(S.meta.lastBackup.slice(0, 10))}` : 'Kopije še nisi naredil.'),
      storageInfo(),
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', onclick: exportBackup }, 'Izvozi varnostno kopijo (JSON)'),
        h('button', { class: 'btn', type: 'button', onclick: exportCsv }, 'Izvozi transakcije (CSV)'),
        h('button', { class: 'btn', type: 'button', onclick: () => $('#jsonpick').click() }, 'Obnovi iz kopije'),
      ),
    ),
    h('div', { class: 'card' },
      h('h2', {}, 'Kategorije'),
      h('ul', { class: 'setlist' }, S.cats.map((c) => h('li', {},
        h('div', {}, h('strong', {}, c.name), h('span', { class: 'muted small block' }, `${TYPE_LABEL[c.type]} · ${used[c.id] || 0} transakcij${c.limit ? ` · limit ${money(c.limit)}` : ''}`)),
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
        h('div', {}, h('strong', {}, `${r.op === 'je' ? 'Prejemnik je' : 'Vsebuje'} »${r.value}«`), h('span', { class: 'muted small block' }, `→ ${catName(r.cat)}${srcLabel[r.src] || ''}`)),
        h('button', { class: 'btn small danger', type: 'button', onclick: () => deleteRule(r) }, 'Izbriši'),
      ))) : h('p', { class: 'muted small' }, 'Še nimaš svojih pravil. Nastanejo, ko transakciji izbereš kategorijo za vse od istega prejemnika ali ko uvoziš Claudov odgovor.'),
      h('div', { class: 'addrow' }, h('span', { class: 'small' }, 'Če vsebuje'), ruleText, ruleCat, h('button', { class: 'btn', type: 'button', onclick: () => addRule(ruleText.value, ruleCat.value) }, 'Dodaj')),
    ),
    h('div', { class: 'card' },
      h('h2', {}, 'Podatki'),
      h('p', { class: 'small' }, `${S.tx.length} transakcij iz ${S.batches.length} izpiskov.`),
      h('p', { class: 'small' }, h('a', { href: 'analiza.html' }, 'Orodje za analizo postavitve izpiska')),
      h('button', { class: 'btn danger', type: 'button', onclick: wipeAll }, 'Izbriši vse podatke'),
    ),
    h('div', { class: 'footer' },
      h('p', { class: 'muted small center' }, `Poraba ${VERSION} · brez strežnika in brez analitike · deluje brez povezave`),
      h('button', { class: 'linkbtn small', type: 'button', onclick: checkUpdate }, 'Preveri posodobitev'),
    ),
  );
}

// Trajna shramba in zasedenost (če brskalnik to pove).
function storageInfo() {
  const el = h('p', { class: 'small muted', hidden: true });
  const st = navigator.storage;
  Promise.all([
    st?.persisted ? st.persisted().catch(() => null) : null,
    st?.estimate ? st.estimate().catch(() => null) : null,
  ]).then(([persisted, est]) => {
    const parts2 = [];
    if (persisted === true) parts2.push('Trajna shramba: potrjena');
    else if (persisted === false) parts2.push('Trajna shramba: ni potrjena – redno izvažaj kopijo');
    if (typeof est?.usage === 'number') parts2.push(`Zasedeno: ${(est.usage / 1048576).toFixed(1).replace('.', ',')} MB`);
    el.textContent = parts2.join(' · ');
    el.hidden = !parts2.length;
  });
  return el;
}

function accountsCard() {
  const accs = accountsList();
  const orphans = S.batches.filter((b) => !b.account);
  const ot = ownTargets(S.tx);
  const miss = new Map(missingMonths(S.batches, S.tx, new Date()).map((x) => [x.account, x]));
  const rename = async (iban) => {
    const name = prompt('Ime računa (npr. Glavni račun, Kartica):', accountName(iban));
    if (!name || !name.trim()) return;
    await saveMeta('accounts', { ...(S.meta.accounts || {}), [iban]: name.trim() });
    render();
  };
  return h('div', { class: 'card' },
    h('h2', {}, 'Računi'),
    accs.length ? h('ul', { class: 'setlist' }, accs.map((iban) => {
      const bs = S.batches.filter((b) => b.account === iban).map(batchPeriod).filter(Boolean).sort((a, b) => a.from.localeCompare(b.from));
      const n = miss.get(iban)?.missing.length || 0;
      return h('li', {},
        h('div', {}, h('strong', {}, accountName(iban)), h('span', { class: 'muted small block' }, `${maskIban(iban)} · ${izpiskov(S.batches.filter((b) => b.account === iban).length)}${bs.length ? ` · ${fmtDate(bs[0].from)} – ${fmtDate(bs.at(-1).to)}` : ''}`, n ? h('span', { class: 'warnt' }, ` · manjka ${n}`) : null)),
        h('button', { class: 'btn small', type: 'button', onclick: () => rename(iban) }, 'Preimenuj'),
      );
    })) : h('p', { class: 'muted small' }, 'Še ni uvoženega računa z IBAN-om.'),
    orphans.length ? orphanSection(orphans) : null,
    ot.accounts.length || ot.flik.count ? h('div', { class: 'hint col' },
      h('p', {}, h('strong', {}, 'Denar, ki ga pošiljaš sebi'), ' – kaj si z njim kupil, je na izpisku tistega računa. V Bank@Net poišči račun s spodnjo končnico, prenesi njegove izpiske in jih uvozi tukaj. Prenosi se potem ne štejejo dvakrat.'),
      h('ul', { class: 'setlist compact' },
        ot.accounts.map((a) => h('li', {}, h('span', {}, `Račun ••••${a.iban.slice(-4)}`, a.label ? h('span', { class: 'muted small block' }, a.label) : null), h('span', { class: 'small' }, `${money(a.total)} · ${a.count}×`))),
        ot.flik.count ? h('li', {}, h('span', {}, 'Takojšnja plačila sebi (Flik)', h('span', { class: 'muted small block' }, 'verjetno na račun pri drugi banki, npr. Revolut')), h('span', { class: 'small' }, `${money(ot.flik.total)} · ${ot.flik.count}×`)) : null,
      ),
    ) : h('p', { class: 'muted small' }, accs.length > 1 ? 'Prenosi med temi računi se samodejno izločijo iz porabe.' : 'Uvoziš lahko tudi izpiske drugih računov ali kartic v isti obliki – prenosi med njimi se ne bodo šteli dvakrat.'),
  );
}

// Stari izpiski brez računa (npr. kartica, uvožena pred 2.5): uporabnik jih dodeli računu.
function orphanSection(orphans) {
  const ids = orphans.map((b) => b.id);
  const key = [...ids].sort().join('|');
  if (S.assign?.key !== key) S.assign = { key, sel: new Set(ids), accMode: '', ibanText: '', accName: '', orphanAcc: '' };
  const st = S.assign;
  const btn = h('button', { class: 'btn primary block', type: 'button', onclick: () => assignBatches() }, 'Dodeli račun');
  const upd = () => { btn.disabled = !(st.orphanAcc && st.sel.size); };
  upd();
  const list = orphans.map((b) => ({ b, per: batchPeriod(b) })).sort((x, y) => (y.per?.from || '').localeCompare(x.per?.from || ''));
  return h('div', { class: 'orphans' },
    h('h3', {}, 'Izpiski brez računa'),
    h('p', { class: 'muted small' }, 'Uvoženi so bili brez številke računa (npr. izpiski kartice). Izberi, kateremu računu pripadajo – potem se prenosi med računi ne štejejo dvakrat.'),
    h('ul', { class: 'setlist' }, list.map(({ b, per }) => {
      const cb = h('input', { type: 'checkbox', checked: st.sel.has(b.id) ? true : null, 'aria-label': 'Izberi izpisek' });
      cb.addEventListener('change', () => {
        if (cb.checked) st.sel.add(b.id);
        else st.sel.delete(b.id);
        upd();
      });
      return h('li', {}, h('label', { class: 'check' }, cb, h('span', {},
        h('strong', {}, per ? `${fmtDate(per.from)} – ${fmtDate(per.to)}` : 'Izpisek'),
        h('span', { class: 'muted small block' }, `${txWord(S.tx.filter((t) => t.batch === b.id).length)}${b.stmtNo ? ` · št. ${b.stmtNo}` : ''} · uvoženo ${fmtDate(b.created.slice(0, 10))}`),
      )));
    })),
    accountPicker(st, { label: 'Kateremu računu pripadajo?', onSelect: () => renderNastavitve(), onInput: upd }),
    btn,
  );
}

async function assignBatches() {
  const st = S.assign;
  const acc = st?.orphanAcc;
  if (!acc || !st.sel.size) return;
  const bs = S.batches.filter((b) => st.sel.has(b.id) && !b.account);
  const bids = new Set(bs.map((b) => b.id));
  const txs = S.tx.filter((t) => bids.has(t.batch));
  const nm = (st.accName || '').trim();
  const name = nm || accountName(acc);
  const isNewAcc = !accountsList().includes(acc);
  if (!confirm(`Dodelim ${izpiskeAcc(bs.length)} (${txWord(txs.length)}) računu ${name}? Prenosi med računi se preračunajo.${needsBackup() ? ' Pred tem priporočam varnostno kopijo.' : ''}`)) return;
  const snapTx = S.tx.map((t) => ({ ...t }));
  const snapB = S.batches.map((b) => ({ ...b }));
  const prevAccounts = S.meta.accounts;
  for (const b of bs) {
    b.account = acc;
    if (!b.periodFrom) {
      const g = periodFromTx(txs.filter((t) => t.batch === b.id));
      if (g) Object.assign(b, g, { periodGuessed: true });
    }
  }
  for (const t of txs) t.account = acc; // ID-ji ostanejo
  const ops = [{ store: 'batches', put: bs }];
  if (nm && isNewAcc) S.meta.accounts = { ...(S.meta.accounts || {}), [acc]: nm };
  if (S.meta.accounts !== prevAccounts) ops.push({ store: 'meta', put: [{ k: 'accounts', v: S.meta.accounts }] });
  const changed = recategorize();
  ops.push({ store: 'tx', put: [...new Set([...txs, ...changed])] });
  try {
    await whileBusy(() => db.commit(ops));
  } catch (err) {
    S.tx = snapTx;
    S.batches = snapB;
    S.meta.accounts = prevAccounts;
    MAIN = undefined;
    toast(`Shranjevanje ni uspelo: ${err?.message || err}`);
    render();
    return;
  }
  S.assign = null;
  toast(`Dodeljeno: ${izpiskov(bs.length)}, ${txWord(txs.length)}`);
  render();
}

async function copyForClaude(ex) {
  const text = `Razvrsti prejemnike iz moje aplikacije za spremljanje porabe v kategorije. ${ex.payload.navodila}\n\n${JSON.stringify(ex.payload)}`;
  try {
    await navigator.clipboard.writeText(text);
    toast(`Kopirano (${ex.count} prejemnikov) – prilepi v pogovor s Claudom`);
  } catch {
    await shareOrDownload(JSON.stringify(ex.payload, null, 1), 'prejemniki-za-claude.json', 'application/json');
  }
}

function openRuleImport() {
  const dlg = $('#txdlg');
  const area = h('textarea', { class: 'input area', rows: '8', placeholder: 'Sem prilepi Claudov odgovor (JSON z »pravila«)', 'aria-label': 'Claudov odgovor' });
  mount(dlg, h('form', { method: 'dialog', class: 'sheet-body' },
    h('h2', { id: 'txdlg-title' }, 'Uvozi Claudova pravila'),
    area,
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Zapri'),
      h('button', { class: 'btn', type: 'button', onclick: () => $('#rulepick').click() }, 'Iz datoteke'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => previewClaudeRules(area.value) }, 'Naprej'),
    ),
  ));
  if (!dlg.open) dlg.showModal();
}

function previewClaudeRules(text) {
  const dlg = $('#txdlg');
  let parsed;
  try {
    parsed = parseClaudeRules(text, S.cats);
  } catch (err) {
    toast(`Ne razumem odgovora: ${err.message}`);
    return;
  }
  const { rules, skipped } = parsed;
  const keysInData = new Map();
  for (const t of S.tx) {
    const k = nameKey(t.display);
    if (k) keysInData.set(k, (keysInData.get(k) || 0) + 1);
  }
  const affected = rules.reduce((a, r) => a + (keysInData.get(r.key) || 0), 0);
  mount(dlg, h('form', { method: 'dialog', class: 'sheet-body' },
    h('h2', { id: 'txdlg-title' }, `${rules.length} pravil`),
    h('p', { class: 'muted small' }, `Velja za ${txWord(affected)}. Ročno izbrane kategorije ostanejo.${skipped.length ? ` Preskočenih ${skipped.length} (neznana kategorija ali ključ).` : ''}`),
    h('ul', { class: 'setlist compact' }, rules.slice(0, 200).map((r) => h('li', {}, h('span', {}, r.key), h('span', { class: 'muted small' }, `→ ${catName(r.cat)}${keysInData.get(r.key) ? '' : ' (ni v podatkih)'}`)))),
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Prekliči'),
      h('button', { class: 'btn primary', type: 'button', disabled: rules.length ? null : true, onclick: async () => {
        const now = new Date().toISOString();
        const put = [];
        rules.forEach((r, i) => {
          const existing = S.rules.find((x) => x.op === 'je' && x.value === r.key);
          if (existing && existing.src === 'uporabnik') return; // tvoja pravila imajo prednost
          const rule = existing ? { ...existing, cat: r.cat, src: 'claude' } : { id: `c:${Date.now()}:${i}`, op: 'je', value: r.key, cat: r.cat, src: 'claude', created: now };
          S.rules = S.rules.filter((x) => x.id !== rule.id).concat(rule);
          put.push(rule);
        });
        const changed = recategorize();
        await db.commit([{ store: 'rules', put }, { store: 'tx', put: changed }]);
        dlg.close();
        toast(`Dodanih ${put.length} pravil · razvrščenih ${txWord(changed.length)}`);
        render();
      } }, 'Dodaj pravila'),
    ),
  ));
  if (!dlg.open) dlg.showModal();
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
  const n = S.tx.filter((t) => parts(t).some((p) => p.cat === c.id)).length;
  if (!confirm(`Izbrišem kategorijo »${c.name}«? ${n} transakcij bo ostalo brez kategorije ali dobilo drugo po pravilih. Izbrisana bodo tudi pravila zanjo.`)) return;
  const rulesGone = S.rules.filter((r) => r.cat === c.id).map((r) => r.id);
  S.rules = S.rules.filter((r) => r.cat !== c.id);
  const touched = [];
  for (const t of S.tx) {
    let hit = false;
    if (t.manualCat === c.id) { t.manualCat = null; hit = true; }
    if (t.splits?.some((p) => p.cat === c.id)) { t.splits = t.splits.map((p) => (p.cat === c.id ? { ...p, cat: null } : p)); hit = true; }
    if (hit) touched.push(t);
  }
  setCats(S.cats.filter((x) => x.id !== c.id));
  const changed = recategorize();
  await db.commit([{ store: 'cats', del: [c.id] }, { store: 'rules', del: rulesGone }, { store: 'tx', put: [...new Set([...touched, ...changed])] }]);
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
  if (!confirm('Izbrišem VSE podatke (transakcije, kategorije, pravila, limite)? Tega ni mogoče razveljaviti.')) return;
  if (!confirm('Si prepričan? Priporočam, da prej izvoziš varnostno kopijo.')) return;
  await db.clearAll();
  const c = DEFAULT_CATEGORIES.map((x, i) => ({ ...x, order: i }));
  await db.putMany('cats', c);
  setCats(c);
  Object.assign(S, { rules: [], tx: [], batches: [], meta: {}, month: null, pending: null, assign: null });
  await db.setMeta('dataVersion', DATA_VERSION);
  S.meta.dataVersion = DATA_VERSION;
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
        // iOS: deljenje po čakanju (await) nima več »dotika« uporabnika – ponudimo gumb, ki deli takoj.
        if (err?.name === 'NotAllowedError') return shareSheet(file, name);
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

function shareSheet(file, name) {
  return new Promise((resolve) => {
    const dlg = $('#txdlg');
    let result = false;
    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      resolve(result);
    };
    mount(dlg, h('form', { method: 'dialog', class: 'sheet-body' },
      h('h2', { id: 'txdlg-title' }, 'Datoteka je pripravljena'),
      h('p', { class: 'muted small' }, `${name} – tapni »Deli zdaj« in jo shrani v Datoteke ali iCloud Drive (ali jo pošlji Claudu).`),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Prekliči'),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          try {
            await navigator.share({ files: [file], title: name });
            result = true;
          } catch (err) {
            if (err?.name !== 'AbortError') toast('Deljenje ni uspelo.');
          }
          dlg.close();
        } }, 'Deli zdaj'),
      ),
    ));
    dlg.addEventListener('close', onClose);
    if (!dlg.open) dlg.showModal();
  });
}

async function exportBackup() {
  const now = new Date().toISOString();
  const data = {
    format: 'poraba-kopija',
    version: 2,
    app: VERSION,
    exported: now,
    data: { cats: S.cats, rules: S.rules, batches: S.batches, tx: S.tx, settings: { aliases: aliases(), recHidden: S.meta.recHidden || [], accounts: S.meta.accounts || {}, catsVersion: S.meta.catsVersion || 1, dataVersion: S.meta.dataVersion || DATA_VERSION } },
  };
  const ok = await shareOrDownload(JSON.stringify(data), `poraba-kopija-${now.slice(0, 10)}.json`, 'application/json');
  if (!ok) return;
  await saveMeta('lastBackup', now);
  toast('Varnostna kopija izvožena');
  render();
}

async function exportCsv() {
  const esc = (v) => {
    const str = v === null || v === undefined ? '' : String(v);
    return /[";\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const num = (c) => (c / 100).toFixed(2).replace('.', ',');
  const head = ['Datum', 'Datum valute', 'Prejemnik/plačnik', 'Opis na izpisku', 'Opis', 'Znesek', 'Kategorija', 'Delitev', 'Razdeljeno na mesecev', 'Oznake', 'Vrsta', 'IBAN', 'Referenca', 'Koda namena', 'ID transakcije'];
  const rows = [...S.tx].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
    .map((t) => [t.date, t.date2, nameOf(t), t.display, t.opis, num(t.amount), t.splits?.length ? 'Razdeljeno' : catName(t.cat),
      (t.splits || []).map((p) => `${catName(p.cat)} ${num(p.amount)}`).join(' | '), t.spread || 1, (t.tags || []).join(', '),
      KIND_LABEL[t.kind] || '', t.cpIban, t.ref, t.purpose, t.txId].map(esc).join(';'));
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
  const settings = d.settings || {};
  const meta = [
    { k: 'lastBackup', v: data.exported || new Date().toISOString() },
    { k: 'aliases', v: settings.aliases || {} },
    { k: 'recHidden', v: settings.recHidden || [] },
    { k: 'accounts', v: settings.accounts || {} },
    { k: 'catsVersion', v: settings.catsVersion || 1 },
    { k: 'dataVersion', v: settings.dataVersion || 1 },
  ];
  await whileBusy(async () => {
    await db.commit([
      { store: 'cats', clear: true, put: cats },
      { store: 'rules', clear: true, put: d.rules || [] },
      { store: 'batches', clear: true, put: d.batches || [] },
      { store: 'tx', clear: true, put: d.tx },
      { store: 'meta', put: meta },
    ]);
    setCats(cats);
    S.rules = d.rules || [];
    S.batches = d.batches || [];
    S.tx = d.tx;
    S.pending = null;
    S.assign = null;
    for (const m of meta) S.meta[m.k] = m.v;
    if ((S.meta.catsVersion || 1) < CATS_VERSION) await migrateCats();
    if ((S.meta.dataVersion || 0) < DATA_VERSION) await migrateData();
  });
  S.month = months().at(-1) || null;
  toast('Kopija obnovljena');
  go('pregled');
}

init();
