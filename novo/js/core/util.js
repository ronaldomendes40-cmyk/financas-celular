// Utilitários puros (sem DOM): normalização de texto, valores, datas, hash.

export class ErroImportacao extends Error {
  constructor(msg, detalhes = {}) {
    super(msg);
    this.detalhes = detalhes;
  }
}

/** Maiúsculas, sem acentos e sem caracteres fora do ASCII, espaços simples. */
export function normalizar(texto) {
  return (texto || '')
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .toUpperCase()
    .split(/\s+/).filter(Boolean).join(' ');
}

/** Normalizado e sem a letra H, para comparar nomes escritos de jeitos diferentes (NATHALIA = NATALIA). */
export const semH = (texto) => normalizar(texto).replace(/H/g, '');

/** Como str.strip(chars) do Python. */
export function aparar(s, chars) {
  let i = 0, j = s.length;
  while (i < j && chars.includes(s[i])) i++;
  while (j > i && chars.includes(s[j - 1])) j--;
  return s.slice(i, j);
}

/** '1.234,56' | '-1234.56' | 'R$ 1.234,56' | '(12,30)' | '123,45-' -> centavos com sinal. */
export function parseValor(txt) {
  if (txt === null || txt === undefined) throw new Error('valor vazio');
  let s = String(txt).trim();
  let negativo = false;
  if (s.endsWith('-')) { negativo = true; s = s.slice(0, -1); }
  const up = s.toUpperCase();
  if (up.endsWith(' D')) { negativo = true; s = s.slice(0, -2); } else if (up.endsWith(' C')) s = s.slice(0, -2);
  s = s.replace(/[^\d,.\-+()]/g, '');
  if (s.startsWith('(') && s.endsWith(')')) { negativo = true; s = s.slice(1, -1); }
  if (s.startsWith('-')) { negativo = !negativo; s = s.slice(1); }
  s = s.replace(/^\++/, '');
  if (!s || !/\d/.test(s)) throw new Error(`valor inválido: ${txt}`);
  let dec;
  if (s.includes(',') && s.includes('.')) dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
  else if (s.includes(',')) dec = ',';
  else if (s.includes('.')) dec = /^\d{1,3}(\.\d{3})+$/.test(s) ? '' : '.';
  else dec = '';
  let c;
  if (dec) {
    const milhar = dec === ',' ? '.' : ',';
    s = s.split(milhar).join('');
    const [inteiro, frac = ''] = s.split(dec);
    if (!/^\d*$/.test(inteiro) || !/^\d*$/.test(frac)) throw new Error(`valor inválido: ${txt}`);
    if (frac.length <= 2) c = Number(inteiro || 0) * 100 + Number((frac + '00').slice(0, 2));
    else c = Math.round(Number(`${inteiro || 0}.${frac}`) * 100);
  } else {
    s = s.replace(/[.,]/g, '');
    if (!/^\d+$/.test(s)) throw new Error(`valor inválido: ${txt}`);
    c = Number(s) * 100;
  }
  return negativo ? -c : c;
}

const pad = (n) => String(n).padStart(2, '0');

function dataValida(a, m, d) {
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Aceita dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd, dd-mm-aaaa, dd.mm.aaaa, aaaa/mm/dd -> 'AAAA-MM-DD'. */
export function parseData(txt) {
  const s = String(txt || '').trim().split(/[ T]/)[0];
  let m;
  let a, me, d;
  if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) [a, me, d] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    [d, me, a] = [+m[1], +m[2], +m[3]];
    if (m[3].length === 2) a += 2000;
  } else throw new Error(`data inválida: ${txt}`);
  if (!dataValida(a, me, d)) throw new Error(`data inválida: ${txt}`);
  return `${a}-${pad(me)}-${pad(d)}`;
}

export function isoDe(a, m, d) {
  return dataValida(a, m, d) ? `${a}-${pad(m)}-${pad(d)}` : null;
}

/** Diferença em dias entre duas datas ISO (a - b). */
export function difDias(a, b) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}

export async function sha256hex(texto) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Decodifica bytes: tenta a codificação indicada, depois UTF-8 estrito, depois Windows-1252. */
export function decodificar(bytes, preferida) {
  for (const enc of [preferida, 'utf-8', 'windows-1252'].filter(Boolean)) {
    try {
      let t = new TextDecoder(enc, { fatal: true }).decode(bytes);
      if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
      return t;
    } catch { /* tenta a próxima */ }
  }
  return new TextDecoder('latin1').decode(bytes);
}

export function agoraIso() { return new Date().toISOString(); }

/** SHA-256 dos bytes de um arquivo (para avisar quando o mesmo arquivo é importado de novo). */
export async function sha256Hex(bytes) {
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
