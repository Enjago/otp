// dom.js – skupni gradniki za izris in oblikovanje (DOM, zneski, datumi, sklanjanje).
export const $ = (sel, el = document) => el.querySelector(sel);
const kept = (k) => k !== null && k !== undefined && k !== false;
export const mount = (root, ...kids) => root.replaceChildren(...kids.flat(Infinity).filter(kept));

function fill(el, kids) {
  for (const kid of kids.flat(Infinity)) if (kept(kid)) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (!kept(v)) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  return fill(el, kids);
}

export function s(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (!kept(v)) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  return fill(el, kids);
}

// ---------- zneski (v centih) ----------
// Skriti zneski: vse oblikovalke vrnejo pike, zato se noben znesek ne izmuzne; grafi ohranijo obliko.
let hidden = false;
export const setHidden = (v) => { hidden = !!v; };
export const isHidden = () => hidden;
const DOTS = '•••\u00a0€';

const EUR = new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const EUR0 = new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' });
const EURC = new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
const INT = new Intl.NumberFormat('sl-SI', { maximumFractionDigits: 0, useGrouping: 'always' });
export const money = (c) => (hidden ? DOTS : EUR.format((c || 0) / 100));
export const signed = (c) => (c > 0 && !hidden ? '+' : '') + money(c);
export const m0 = (c) => (hidden ? DOTS : EUR0.format(Math.round((c || 0) / 100) || 0));
export const mAxis = (c) => (hidden ? '•••' : Math.abs(c) >= 100000 ? EURC.format(c / 100) : EUR0.format(c / 100));
export const mInt = (c) => (hidden ? '••' : INT.format(Math.round((c || 0) / 100) || 0)); // brez €, za matriko

export function parseEuro(str) {
  const v = String(str || '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
export const euroInput = (c) => (c ? (Math.abs(c) / 100).toFixed(2).replace('.', ',') : '');

// ---------- datumi ----------
const p2 = (n) => String(n).padStart(2, '0');
// Lokalni datum (ne UTC): ob 00:30 je v Sloveniji že nov dan.
export const localIso = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const isoLocalDay = (iso) => (iso ? localIso(new Date(iso)) : '');
const ymDate = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1);
};
const F_LONG = new Intl.DateTimeFormat('sl-SI', { month: 'long', year: 'numeric' });
const F_SHORT = new Intl.DateTimeFormat('sl-SI', { month: 'short' });
const F_DAY = new Intl.DateTimeFormat('sl-SI', { weekday: 'long', day: 'numeric', month: 'long' });
export const cap = (str) => str.charAt(0).toUpperCase() + str.slice(1);
export const monthName = (ym) => F_LONG.format(ymDate(ym));
export const monthShort = (ym) => F_SHORT.format(ymDate(ym)).replace('.', '');
export const monthShortYear = (ym) => `${monthShort(ym)} ${ym.slice(2, 4)}`;
export const fmtDate = (iso) => (iso ? `${+iso.slice(8, 10)}.\u00a0${+iso.slice(5, 7)}.\u00a0${iso.slice(0, 4)}` : '');
export const shortDate = (iso) => (iso ? `${+iso.slice(8, 10)}.\u00a0${+iso.slice(5, 7)}.` : '');
export const dayLabel = (iso) => cap(F_DAY.format(new Date(`${iso}T12:00:00`)));
export const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86400000) : Infinity);

export const maskIban = (iban) => (iban ? `${iban.slice(0, 4)} •••• ${iban.slice(-4)}` : '—');

// ---------- sklanjanje ----------
export const plural = (n, one, two, few, many) => {
  const m = n % 100;
  return m === 1 ? one : m === 2 ? two : m === 3 || m === 4 ? few : many;
};
export const txWord = (n) => `${n}\u00a0${plural(n, 'transakcija', 'transakciji', 'transakcije', 'transakcij')}`;
