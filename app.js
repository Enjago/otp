// app.js – uporabniški vmesnik faze 1 (analiza postavitve izpiska).
import * as pdfjsLib from './pdf.min.js';
import { extractLayout, groupLines, lineText, maskText, buildExport } from './layout.js';

const APP_VERSION = 'faza1-1.0.0';
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.js', import.meta.url).href;

const $ = (sel) => document.querySelector(sel);
const state = { pages: [], items: [], lines: [], minX: {}, meta: {}, revealed: new Set() };

$('#ver').textContent = `· ${APP_VERSION}`;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

function setStatus(msg, isError = false) {
  const el = $('#status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

$('#file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) await analyze(file);
});

async function analyze(file) {
  $('#result').hidden = true;
  setStatus('Berem PDF …');
  let task;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    task = pdfjsLib.getDocument({
      data,
      useWasm: false,
      disableFontFace: true,
      useSystemFonts: false,
      disableWorkerRendering: true,
      isOffscreenCanvasSupported: false,
      verbosity: 0,
    });
    task.onPassword = (update, reason) => {
      const msg = reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
        ? 'Napačno geslo. Poskusi znova:'
        : 'PDF je zaščiten z geslom. Vnesi geslo (nikamor se ne shrani):';
      const pw = window.prompt(msg);
      update(pw === null ? new Error('Preklicano.') : pw);
    };
    const pdf = await task.promise;
    const info = (await pdf.getMetadata().catch(() => null))?.info || {};
    const { pages, items } = await extractLayout(pdf);
    await task.destroy();

    state.pages = pages;
    state.items = items;
    state.lines = groupLines(items);
    state.minX = {};
    for (const it of items) state.minX[it.p] = Math.min(state.minX[it.p] ?? Infinity, it.x);
    state.meta = { producer: info.Producer || '', creator: info.Creator || '' };
    state.revealed = new Set();

    if (!items.length) {
      setStatus('V PDF-ju ni besedila (verjetno je skeniran). Za tak izpisek bi rabili OCR.', true);
      return;
    }
    setStatus('');
    render();
  } catch (err) {
    setStatus(`Napaka: ${err?.message || err}`, true);
    task?.destroy?.();
  }
}

function render() {
  const { pages, items, lines, meta } = state;
  $('#summary').textContent = `${pages.length} ${plural(pages.length, 'stran', 'strani', 'strani', 'strani')} · ${lines.length} vrstic · ${items.length} besedilnih elementov`;
  const metaParts = [];
  if (meta.producer) metaParts.push(`Izdelal: ${meta.producer}`);
  if (meta.creator) metaParts.push(`Program: ${meta.creator}`);
  $('#meta').textContent = metaParts.join(' · ');

  const preview = document.createElement('div');
  preview.className = 'rows';
  $('#preview').replaceChildren(preview);
  let lastPage = 0;
  lines.forEach((line, idx) => {
    if (line.p !== lastPage) {
      lastPage = line.p;
      const h = document.createElement('p');
      h.className = 'page-title';
      h.textContent = `Stran ${line.p}`;
      preview.append(h);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'line';
    btn.dataset.ln = String(idx);
    preview.append(btn);
    paintLine(btn, idx);
  });
  updateRevealCount();
  $('#result').hidden = false;
}

function paintLine(btn, idx) {
  const shown = state.revealed.has(idx);
  const line = state.lines[idx];
  const originX = state.minX[line.p];
  btn.textContent = shown ? lineText(line, (it) => it.t, originX) : lineText(line, (it) => maskText(it.t), originX);
  btn.classList.toggle('revealed', shown);
  btn.setAttribute('aria-pressed', String(shown));
}

$('#preview').addEventListener('click', (e) => {
  const btn = e.target.closest('.line');
  if (!btn) return;
  const idx = Number(btn.dataset.ln);
  if (state.revealed.has(idx)) state.revealed.delete(idx);
  else state.revealed.add(idx);
  paintLine(btn, idx);
  updateRevealCount();
});

function updateRevealCount() {
  const n = state.revealed.size;
  $('#revealCount').textContent = n ? `Razkritih vrstic: ${n}` : 'Vse vrstice so zamaskirane.';
}

function exportJson() {
  return JSON.stringify(buildExport({ ...state, appVersion: APP_VERSION }));
}

function exportName() {
  return `postavitev-izpiska-${new Date().toISOString().slice(0, 10)}.json`;
}

function download(json, name) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

$('#share').addEventListener('click', async () => {
  const json = exportJson();
  const name = exportName();
  for (const type of ['application/json', 'text/plain']) {
    const file = new File([json], name, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Postavitev izpiska' });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
  }
  download(json, name);
  setStatus('Deljenje ni na voljo – datoteka je prenesena.');
});

$('#download').addEventListener('click', () => download(exportJson(), exportName()));

$('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(exportJson());
    flash($('#copy'), 'Kopirano ✓');
  } catch {
    flash($('#copy'), 'Ni uspelo');
  }
});

function flash(btn, text) {
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => (btn.textContent = old), 1500);
}

function plural(n, one, two, few, many) {
  const m = n % 100;
  if (m === 1) return one;
  if (m === 2) return two;
  if (m === 3 || m === 4) return few;
  return many;
}
