// Leitor de planilha do Excel (.xlsx) sem biblioteca externa: o .xlsx é um ZIP de arquivos XML.
// Lê a 1ª aba e devolve o texto em CSV (";"), que segue pelo mesmo leitor de CSV (colunas, mapeamento, sinais).
// Datas do Excel (número de dias desde 30/12/1899) viram dd/mm/aaaa; números viram "1234,56".
// O .xls antigo (formato binário) não é lido: a mensagem pede para salvar como .xlsx ou .csv.
import { ErroImportacao } from '../util.js';

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

export const ehZip = (bytes) => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
export const ehXlsAntigo = (bytes) => bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

async function inflar(dados) {
  const ds = new DecompressionStream('deflate-raw');
  const saida = new Blob([dados]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(saida).arrayBuffer());
}

/** Lista os arquivos do ZIP (pelo diretório central) e devolve uma função que extrai um pelo nome. */
function abrirZip(b) {
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new ErroImportacao('Planilha danificada (não é um .xlsx válido).');
  const n = u16(b, fim + 10);
  let p = u32(b, fim + 16);
  const arquivos = new Map();
  for (let k = 0; k < n && u32(b, p) === 0x02014b50; k++) {
    const metodo = u16(b, p + 10), tam = u32(b, p + 20), nl = u16(b, p + 28), el = u16(b, p + 30), cl = u16(b, p + 32);
    const local = u32(b, p + 42);
    const nome = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    arquivos.set(nome, { metodo, tam, local });
    p += 46 + nl + el + cl;
  }
  return async (nome) => {
    const a = arquivos.get(nome);
    if (!a) return null;
    const ini = a.local + 30 + u16(b, a.local + 26) + u16(b, a.local + 28);
    const dados = b.subarray(ini, ini + a.tam);
    const bruto = a.metodo === 0 ? dados : a.metodo === 8 ? await inflar(dados) : null;
    if (!bruto) throw new ErroImportacao('Planilha com compactação desconhecida. Salve como .csv e importe de novo.');
    return new TextDecoder().decode(bruto);
  };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e] ?? m;
});
const textos = (xml) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => desescapar(m[1])).join('');
const attr = (s, nome) => { const m = s.match(new RegExp(`\\b${nome}="([^"]*)"`)); return m ? m[1] : null; };

// Formatos de número que são datas: os embutidos do Excel e os personalizados com d/m/y fora de aspas.
const DATAS_EMBUTIDAS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
function estilosDeData(xml) {
  if (!xml) return new Set();
  const personal = new Map([...xml.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((m) => [Number(attr(m[1], 'numFmtId')), desescapar(attr(m[1], 'formatCode') || '')]));
  const ehData = (id) => DATAS_EMBUTIDAS.has(id) || (personal.has(id) && /[dmy]/i.test(personal.get(id).replace(/"[^"]*"|\[[^\]]*\]/g, '')));
  const xfs = (xml.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/) || [''])[0];
  const out = new Set();
  [...xfs.matchAll(/<xf\b([^>]*)/g)].forEach((m, i) => { if (ehData(Number(attr(m[1], 'numFmtId')))) out.add(i); });
  return out;
}

function dataExcel(n) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400000));
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
const numero = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
};
const colunaIdx = (ref) => { let n = 0; for (const c of ref.replace(/\d+$/, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const celulaCsv = (s) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** .xlsx -> texto CSV com ";" (1ª aba). */
export async function xlsxParaCsv(bytes) {
  const ler = abrirZip(bytes);
  const wb = await ler('xl/workbook.xml');
  if (!wb) throw new ErroImportacao('Este arquivo não é uma planilha do Excel (.xlsx).');
  const rels = (await ler('xl/_rels/workbook.xml.rels')) || '';
  const prim = wb.match(/<sheet\b([^>]*)\/?>/);
  let alvo = 'worksheets/sheet1.xml';
  if (prim) {
    const rid = attr(prim[1], 'r:id');
    const rel = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].find((m) => attr(m[1], 'Id') === rid);
    if (rel) alvo = attr(rel[1], 'Target').replace(/^\/?xl\//, '').replace(/^\//, '');
  }
  const folha = await ler(`xl/${alvo}`);
  if (!folha) throw new ErroImportacao('Não achei a primeira aba da planilha.');
  const ss = await ler('xl/sharedStrings.xml');
  const compartilhadas = ss ? [...ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textos(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''))) : [];
  const datas = estilosDeData(await ler('xl/styles.xml'));
  const linhas = [];
  for (const r of folha.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cel = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = c[1], corpo = c[2] || '';
      const ref = attr(a, 'r');
      const idx = ref ? colunaIdx(ref) : cel.length;
      const t = attr(a, 't'), s = Number(attr(a, 's') || 0);
      const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let txt = '';
      if (t === 's') txt = compartilhadas[Number(v)] ?? '';
      else if (t === 'inlineStr') txt = textos(corpo);
      else if (t === 'str' || t === 'e') txt = desescapar(v || '');
      else if (t === 'b') txt = v === '1' ? 'VERDADEIRO' : 'FALSO';
      else if (v !== undefined) txt = datas.has(s) ? dataExcel(Number(v)) : numero(v);
      cel[idx] = txt.trim();
    }
    linhas.push(Array.from(cel, (x) => celulaCsv(x || '')).join(';'));
  }
  return linhas.join('\r\n');
}
