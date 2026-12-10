// Leitor de OFX tolerante: SGML (v1) e XML (v2). Só lê as transações;
// dados da conta (ACCTID, BANKID, BRANCHID) são ignorados.
import { decodificar, ErroImportacao, parseValor } from '../util.js';

const BLOCO = /<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi;
const CAMPO = /<(\w+)>([^<\r\n]*)/g;

export function lerOfx(bytes) {
  const cab = new TextDecoder('latin1').decode(bytes.slice(0, 600));
  let enc = null;
  const m = cab.match(/CHARSET:\s*(\S+)|encoding="([^"]+)"/i);
  if (m) {
    const v = (m[1] || m[2] || '').trim().toLowerCase();
    enc = { 1252: 'windows-1252', '8859-1': 'latin1', none: null }[v] ?? v;
  }
  const texto = decodificar(bytes, enc);
  if (!texto.toUpperCase().includes('<OFX>')) throw new ErroImportacao('Arquivo OFX inválido (tag <OFX> não encontrada).');
  const tipoConta = /<CCACCTFROM>|<CCSTMTRS>/i.test(texto) ? 'cartao' : 'conta';
  const transacoes = [];
  for (const [, bloco] of texto.matchAll(BLOCO)) {
    const c = {};
    for (const [, k, v] of bloco.matchAll(CAMPO)) c[k.toUpperCase()] = v.trim();
    if (!c.DTPOSTED || !c.TRNAMT) continue;
    const name = c.NAME || '';
    const memo = c.MEMO || '';
    let desc;
    if (name && memo && !name.toUpperCase().includes(memo.toUpperCase()) && !memo.toUpperCase().includes(name.toUpperCase())) {
      desc = `${name} ${memo}`;
    } else desc = name.length >= memo.length ? name : memo;
    const d = c.DTPOSTED;
    transacoes.push({
      data: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
      valor: parseValor(c.TRNAMT),
      descricao: desc.split(/\s+/).filter(Boolean).join(' ') || c.TRNTYPE || 'SEM DESCRIÇÃO',
      tipoTransacao: c.TRNTYPE || null,
      fitid: c.FITID || null,
    });
  }
  if (!transacoes.length && !/<STMTTRN>/i.test(texto)) throw new ErroImportacao('Nenhuma transação encontrada no OFX.');
  return { transacoes, formato: 'ofx', tipoConta, ignorados: 0, avisos: [] };
}
