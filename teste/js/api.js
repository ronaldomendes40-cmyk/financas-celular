// "Cliente da API". Nesta versão não existe servidor: as chamadas são respondidas dentro do
// próprio aparelho (core/servidor.js), com os dados criptografados no IndexedDB.
import { armazenamentoIndexedDB } from './armazenamento.js';
import { Cofre } from './core/cofre.js';
import { criarServidor, ErroHttp } from './core/servidor.js';

export class ErroApi extends Error {
  constructor(status, corpo) {
    super((corpo && corpo.detail && (typeof corpo.detail === 'string' ? corpo.detail : 'Dados inválidos.')) || `Erro ${status}`);
    this.status = status;
    this.corpo = corpo || {};
  }
}

// O leitor de PDF (pdf.js) é grande: só é carregado na primeira importação de PDF.
let pdfjs = null;
async function getDocument() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs.getDocument;
}

export const cofre = new Cofre(armazenamentoIndexedDB);
// OCR (PDF escaneado ou foto): só é carregado quando precisa (vendor/ocr, ~5 MB na 1ª vez).
const ocr = {
  pdf: async (x) => (await import('./ocr.js')).ocrDoPdf(x, (p) => window.dispatchEvent(new CustomEvent('ocr-progresso', { detail: p }))),
  imagem: async (b) => (await import('./ocr.js')).ocrDaImagem(b, (p) => window.dispatchEvent(new CustomEvent('ocr-progresso', { detail: p }))),
};
const tratar = criarServidor(cofre, { getDocument, ocr });

let aoExpirar = () => {};
export function quandoSessaoExpirar(fn) { aoExpirar = fn; }

async function lerForm(form) {
  const out = {};
  for (const [k, v] of form.entries()) {
    if (typeof v === 'string') out[k] = v;
    else { out.nome = v.name; out.bytes = new Uint8Array(await v.arrayBuffer()); }
  }
  return out;
}

export async function api(caminho, { method = 'GET', json, form, params } = {}) {
  const p = {};
  if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p[k] = String(v);
  try {
    const r = await tratar(method, caminho, { json, form: form ? await lerForm(form) : {}, params: p });
    return r === undefined ? null : structuredClone(r);
  } catch (e) {
    if (e instanceof ErroHttp) {
      if (e.status === 401 && !caminho.startsWith('/api/auth/') && !caminho.startsWith('/api/backup')
        && caminho !== '/api/conferencia/comparar') aoExpirar(); // PIN do backup errado não é sessão expirada
      throw new ErroApi(e.status, e.corpo);
    }
    console.error(e);
    throw new ErroApi(500, { detail: 'Erro inesperado no aparelho. Tente de novo.' });
  }
}

// Cache simples dos cadastros (recarregado quando algo muda)
let cache = null;
export async function cadastros(forcar = false) {
  if (!cache || forcar) {
    const [pessoas, categorias, contas] = await Promise.all([
      api('/api/pessoas'), api('/api/categorias'), api('/api/contas'),
    ]);
    cache = { pessoas, categorias, contas };
  }
  return cache;
}
export function limparCache() { cache = null; }
