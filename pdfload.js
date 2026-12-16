// pdfload.js – prebere PDF s pdf.js (lokalno, brez omrežja) in vrne postavitev besedila.
import * as pdfjsLib from './pdf.min.js';
import { extractLayout } from './layout.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.js', import.meta.url).href;

export async function readPdf(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjsLib.getDocument({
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
  try {
    const pdf = await task.promise;
    const info = (await pdf.getMetadata().catch(() => null))?.info || {};
    const layout = await extractLayout(pdf);
    return { ...layout, meta: { producer: info.Producer || '', creator: info.Creator || '' } };
  } finally {
    task.destroy();
  }
}
