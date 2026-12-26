// OCR no próprio aparelho (camada 4 da importação: PDF escaneado ou foto do extrato).
// Usa o Tesseract.js (vendor/ocr, ~5 MB), baixado só na primeira vez que precisa e depois guardado pelo app
// (service worker). Nada sai do celular: a imagem é lida aqui e descartada.
// Devolve as páginas como "palavras" posicionadas, no mesmo formato do pdf.js, para o leitor genérico.
const BASE = new URL('../vendor/ocr/', import.meta.url).href;
const MAX_PAGINAS = 10;
const ESCALA = 2.5; // ~180 dpi: o OCR erra bem menos que na escala 1

let trabalhador = null;
async function worker(aoProgresso) {
  if (!trabalhador) {
    const { default: Tesseract } = await import('../vendor/ocr/tesseract.esm.min.js');
    trabalhador = await Tesseract.createWorker('por', 1, {
      workerPath: `${BASE}worker.min.js`, corePath: `${BASE}tesseract-core-lstm.wasm.js`, langPath: BASE.replace(/\/$/, ''),
      workerBlobURL: false, cacheMethod: 'none', gzip: true,
      logger: (m) => { if (aoProgresso && m.status === 'recognizing text') aoProgresso(m.progress); },
    });
  }
  return trabalhador;
}

/** Fecha o OCR (libera a memória). */
export async function fecharOcr() {
  if (trabalhador) { const w = trabalhador; trabalhador = null; await w.terminate(); }
}

/** Uma imagem (canvas) -> {palavras, texto}, com as coordenadas divididas pela escala (como no PDF). */
async function lerCanvas(canvas, escala, aoProgresso) {
  const w = await worker(aoProgresso);
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
  const palavras = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    // todas as palavras da linha na mesma altura (a base da linha): o leitor genérico agrupa por altura
    const top = l.bbox.y1 / escala;
    for (const pw of l.words || []) {
      const t = (pw.text || '').trim();
      if (!t || pw.confidence < 20) continue;
      palavras.push({ text: t, x0: pw.bbox.x0 / escala, x1: pw.bbox.x1 / escala, top });
    }
  }
  return { palavras, texto: data.text || '' };
}

/** OCR das páginas de um PDF sem texto (doc do pdf.js). */
export async function ocrDoPdf({ doc, n }, aoProgresso) {
  const paginas = [];
  try {
    for (let i = 1; i <= Math.min(n, MAX_PAGINAS); i++) {
      const p = await doc.getPage(i);
      const vp = p.getViewport({ scale: ESCALA });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      await p.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      paginas.push(await lerCanvas(canvas, ESCALA, aoProgresso && ((x) => aoProgresso((i - 1 + x) / Math.min(n, MAX_PAGINAS)))));
      canvas.width = 0; canvas.height = 0; // libera a memória da imagem
    }
  } finally { await fecharOcr(); }
  return paginas;
}

/** OCR de uma foto (bytes de PNG/JPG/WEBP). */
export async function ocrDaImagem(bytes, aoProgresso) {
  const bmp = await createImageBitmap(new Blob([bytes]));
  // foto grande do celular: reduz para ~2500 px de largura; pequena: aumenta até 3x (o OCR precisa de letras grandes)
  const fator = Math.min(3, 2500 / bmp.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * fator); canvas.height = Math.round(bmp.height * fator);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  try { return [await lerCanvas(canvas, fator, aoProgresso)]; } finally { canvas.width = 0; await fecharOcr(); }
}
