// "Destino" (chave das regras de recorrência) e chave de deduplicação.
import { aparar, difDias, isoDe, normalizar, sha256hex } from './util.js';

const SUFIXO_DDMM = /(?<!\d)(\d{2})(\d{2})$/;
const PARCELA = /\s*\b(PARC(ELA)?\.?\s*)?\d{1,2}\s*(\/|DE)\s*\d{1,2}$/;
const PONTAS = ' -*/.';

/**
 * Identifica "o mesmo destino" entre meses diferentes.
 * Remove o sufixo DDMM colado em compras no débito ("DOCERIA BARR2511" -> "DOCERIA BARR"),
 * só quando é uma data até 60 dias antes do lançamento, e marcadores de parcela.
 */
export function destino(descricao, data = null) {
  let s = aparar(normalizar(descricao).replace(PARCELA, ''), PONTAS);
  const m = s.match(SUFIXO_DDMM);
  if (m && data) {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    const ano = Number(data.slice(0, 4));
    for (const a of [ano, ano - 1]) {
      const d = isoDe(a, mes, dia);
      if (!d) continue;
      const dif = difDias(data, d);
      if (dif >= 0 && dif <= 60) {
        s = aparar(s.slice(0, m.index), PONTAS);
        break;
      }
    }
  }
  return s;
}

/**
 * Destino gravado no lançamento. O salário ganha o prefixo "SALARIO " (pelo tipo do extrato),
 * para a regra do salário não se misturar com a dos PIX do mesmo pagador (mesma descrição).
 */
export function destinoLancamento(descricao, data = null, tipoTransacao = null) {
  const d = destino(descricao, data);
  return /\bSALARIO\b/.test(normalizar(tipoTransacao || '')) && !d.startsWith('SALARIO ') ? `SALARIO ${d}` : d;
}

export function chaveDedup(origem, contaId, ...partes) {
  return sha256hex([origem, String(contaId), ...partes.map(String)].join('|'));
}
