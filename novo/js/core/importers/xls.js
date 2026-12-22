// Leitor de planilha .xls antiga (Excel 97-2003, formato binário BIFF8) sem biblioteca externa.
// O .xls é um "arquivo composto" (CFB: setores + tabela FAT) com um fluxo "Workbook" de registros BIFF.
// Lê a 1ª aba: textos (SST/LABEL), números (NUMBER/RK/MULRK), fórmulas (resultado) e datas (pelo formato da célula).
// Devolve as linhas como listas de textos, no mesmo formato do leitor de .xlsx.
import { ErroImportacao } from '../util.js';

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const FIM = 0xfffffffe, LIVRE = 0xffffffff;

export const ehXls = (b) => b.length > 512 && u32(b, 0) === 0xe011cfd0 && u32(b, 4) === 0xe11ab1a1;

/** Abre o arquivo composto e devolve os bytes do fluxo pedido (ex.: "Workbook"). */
function fluxoCfb(b, nomes) {
  const tamSetor = 1 << u16(b, 30), tamMini = 1 << u16(b, 32);
  const setor = (n) => 512 + n * tamSetor;
  // FAT: setores listados no DIFAT (109 no cabeçalho + cadeia DIFAT)
  const difat = [];
  for (let i = 0; i < 109; i++) { const s = u32(b, 76 + i * 4); if (s < FIM) difat.push(s); }
  let d = u32(b, 68);
  for (let n = u32(b, 72); n > 0 && d < FIM; n--) {
    const base = setor(d);
    for (let i = 0; i < tamSetor / 4 - 1; i++) { const s = u32(b, base + i * 4); if (s < FIM) difat.push(s); }
    d = u32(b, base + tamSetor - 4);
  }
  const fat = [];
  for (const s of difat) for (let i = 0; i < tamSetor / 4; i++) fat.push(u32(b, setor(s) + i * 4));
  const cadeia = (ini, tabela, tam, ler) => {
    const partes = [];
    const vistos = new Set();
    for (let s = ini; s < FIM && s !== LIVRE && !vistos.has(s); s = tabela[s]) { vistos.add(s); partes.push(ler(s, tam)); }
    const out = new Uint8Array(partes.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of partes) { out.set(p, o); o += p.length; }
    return out;
  };
  const doFat = (ini) => cadeia(ini, fat, tamSetor, (s) => b.subarray(setor(s), setor(s) + tamSetor));
  const dir = doFat(u32(b, 48));
  const entradas = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = u16(dir, o + 64);
    const nome = new TextDecoder('utf-16le').decode(dir.subarray(o, o + Math.max(0, nl - 2)));
    entradas.push({ nome, tipo: dir[o + 66], ini: u32(dir, o + 116), tam: u32(dir, o + 120) });
  }
  const raiz = entradas.find((e) => e.tipo === 5);
  const alvo = entradas.find((e) => e.tipo === 2 && nomes.includes(e.nome));
  if (!alvo) return null;
  if (alvo.tam >= u32(b, 56) || !raiz) return doFat(alvo.ini).subarray(0, alvo.tam);
  // fluxo pequeno: fica no "mini fluxo" (setores de 64 bytes dentro do fluxo da raiz)
  const miniFat = [];
  const mf = doFat(u32(b, 60));
  for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(u32(mf, i));
  const mini = doFat(raiz.ini);
  return cadeia(alvo.ini, miniFat, tamMini, (s) => mini.subarray(s * tamMini, (s + 1) * tamMini)).subarray(0, alvo.tam);
}

/** Valor RK (número compactado do Excel). */
function rk(v) {
  let n;
  if (v & 2) n = (v >> 2); // inteiro de 30 bits com sinal
  else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setUint32(4, v & 0xfffffffc, true);
    n = buf.getFloat64(0, true);
  }
  return v & 1 ? n / 100 : n;
}

const DATAS_EMBUTIDAS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** .xls -> linhas da 1ª aba (lista de listas de texto). Datas como dd/mm/aaaa; números como "1234,56". */
export function xlsParaLinhas(bytes) {
  const wb = fluxoCfb(bytes, ['Workbook', 'Book']);
  if (!wb) throw new ErroImportacao('Planilha .xls danificada ou protegida (não achei os dados).');
  // registros, juntando os CONTINUE (0x003C) ao registro anterior e guardando onde cada pedaço começa
  const regs = [];
  for (let o = 0; o + 4 <= wb.length;) {
    const tipo = u16(wb, o), tam = u16(wb, o + 2);
    const dados = wb.subarray(o + 4, o + 4 + tam);
    if (tipo === 0x003c && regs.length) regs[regs.length - 1].partes.push(dados);
    else regs.push({ tipo, partes: [dados], pos: o });
    o += 4 + tam;
  }
  if (regs.some((r) => r.tipo === 0x002f)) throw new ErroImportacao('Planilha .xls protegida por senha. Abra no Excel, tire a senha e salve como .xlsx.');
  const formatos = new Map(), xfs = [];
  let sst = [], data1904 = false, primeiraAba = null;
  for (const r of regs) {
    const d = r.partes[0];
    if (r.tipo === 0x0022) data1904 = u16(d, 0) === 1;
    else if (r.tipo === 0x041e) formatos.set(u16(d, 0), lerTexto16(d, 2).texto);
    else if (r.tipo === 0x00e0) xfs.push(u16(d, 2));
    else if (r.tipo === 0x0085 && primeiraAba === null && d[5] === 0) primeiraAba = u32(d, 0);
    else if (r.tipo === 0x00fc) sst = lerSst(r.partes);
  }
  const ehData = (xf) => {
    const f = xfs[xf];
    if (f === undefined) return false;
    if (DATAS_EMBUTIDAS.has(f)) return true;
    const cod = formatos.get(f);
    return !!cod && /[dmy]/i.test(cod.replace(/"[^"]*"|\[[^\]]*\]/g, ''));
  };
  const dataExcel = (n) => {
    const d = new Date(Date.UTC(data1904 ? 1904 : 1899, data1904 ? 0 : 11, data1904 ? 1 : 30) + Math.round(n * 86400000));
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
  };
  const numero = (n, xf) => {
    if (ehData(xf)) return dataExcel(n);
    return Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
  };
  const linhas = [];
  const por = (row, col, txt) => { (linhas[row] ||= [])[col] = String(txt ?? '').trim(); };
  let dentro = false, formulaPendente = null;
  for (const r of regs) {
    if (!dentro) { if (r.tipo === 0x0809 && r.pos === primeiraAba) dentro = true; continue; }
    const d = r.partes[0];
    if (r.tipo === 0x000a) break; // EOF da aba
    if (r.tipo === 0x00fd) por(u16(d, 0), u16(d, 2), sst[u32(d, 6)]);
    else if (r.tipo === 0x0203) por(u16(d, 0), u16(d, 2), numero(new DataView(d.buffer, d.byteOffset + 6, 8).getFloat64(0, true), u16(d, 4)));
    else if (r.tipo === 0x027e) por(u16(d, 0), u16(d, 2), numero(rk(u32(d, 6)), u16(d, 4)));
    else if (r.tipo === 0x00bd) {
      const row = u16(d, 0), c0 = u16(d, 2), n = (d.length - 6) / 6;
      for (let i = 0; i < n; i++) por(row, c0 + i, numero(rk(u32(d, 4 + i * 6 + 2)), u16(d, 4 + i * 6)));
    } else if (r.tipo === 0x0204) por(u16(d, 0), u16(d, 2), lerTexto16(d, 6).texto);
    else if (r.tipo === 0x0006) {
      const row = u16(d, 0), col = u16(d, 2), xf = u16(d, 4);
      if (u16(d, 12) === 0xffff) { // resultado não numérico
        if (d[6] === 0) formulaPendente = { row, col }; // texto: vem no registro STRING seguinte
        else if (d[6] === 1) por(row, col, d[8] ? 'VERDADEIRO' : 'FALSO');
      } else por(row, col, numero(new DataView(d.buffer, d.byteOffset + 6, 8).getFloat64(0, true), xf));
    } else if (r.tipo === 0x0207 && formulaPendente) { por(formulaPendente.row, formulaPendente.col, lerTexto16(d, 0).texto); formulaPendente = null; }
  }
  return Array.from(linhas, (l) => Array.from(l || [], (x) => x || ''));
}

/** Texto BIFF8 com tamanho de 16 bits: [tam u16][flags u8][caracteres]. */
function lerTexto16(d, o) {
  const n = u16(d, o), flags = d[o + 2];
  const largo = flags & 1;
  const ini = o + 3;
  const texto = largo ? new TextDecoder('utf-16le').decode(d.subarray(ini, ini + n * 2)) : latin1(d.subarray(ini, ini + n));
  return { texto, fim: ini + n * (largo ? 2 : 1) };
}
const latin1 = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s; };

/** Tabela de textos compartilhados (SST), que pode continuar em registros CONTINUE (com novo byte de flags). */
function lerSst(partes) {
  let p = 0, o = 8; // pula total e únicos
  const out = [];
  const total = u32(partes[0], 4);
  const byte = () => { if (o >= partes[p].length) { p++; o = 0; } return partes[p][o++]; };
  const pular = (n) => { while (n > 0) { if (o >= partes[p].length) { p++; o = 0; } const k = Math.min(n, partes[p].length - o); o += k; n -= k; } };
  for (let i = 0; i < total && p < partes.length; i++) {
    if (o >= partes[p].length) { p++; o = 0; if (p >= partes.length) break; }
    const n = byte() | (byte() << 8);
    let flags = byte();
    const rico = flags & 8 ? byte() | (byte() << 8) : 0;
    let ext = 0;
    if (flags & 4) ext = byte() | (byte() << 8) | (byte() << 16) | (byte() << 24);
    let s = '';
    let largo = flags & 1;
    for (let c = 0; c < n; c++) {
      if (o >= partes[p].length) { p++; o = 0; largo = partes[p][o++] & 1; } // novo CONTINUE: byte de flags
      if (largo) { const lo = partes[p][o++]; if (o >= partes[p].length) { p++; o = 0; } const hi = partes[p][o++]; s += String.fromCharCode(lo | (hi << 8)); }
      else s += String.fromCharCode(partes[p][o++]);
    }
    pular(rico * 4 + ext);
    out.push(s);
  }
  return out;
}
