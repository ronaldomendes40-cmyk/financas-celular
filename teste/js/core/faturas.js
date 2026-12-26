// Faturas dos cartões (pedido do usuário em 13/12/2026).
//
// Toda compra no cartão tem DUAS datas:
// - a data da compra (`data_compra`): o dia em que a despesa foi feita (na parcela, o dia da compra original);
// - o mês da fatura (`fatura`, "AAAA-MM"): o mês da fatura em que ela é cobrada (e paga no vencimento).
// O campo `data` do lançamento NÃO muda (continua sendo a data usada nos gráficos, na busca e para não
// duplicar). Quando o arquivo diz a fatura (demonstrativo "FATURA JAN 27", CSV "(Fatura Jan/27)", PDF da fatura
// com o vencimento), ela fica gravada; senão o app ESTIMA pelo dia de fechamento do cartão, aprendido das
// faturas já importadas (sem nenhuma: mês seguinte ao da compra), e a tela mostra "estimada".
import { obter } from './dados.js';
import { marcaParcela, mesmaCompra, somaMesesData } from './parcelas.js';
import { somaMeses } from './previsao.js';

const ehCartao = (db, contaId) => (obter(db, 'contas', contaId) || {}).tipo === 'cartao';
const ehTransferencia = (db, l) => { const c = obter(db, 'categorias', l.categoria_id); return !!(c && c.ignorar_dashboard); };
const mesesEntre = (de, ate) => (+ate.slice(0, 4) - +de.slice(0, 4)) * 12 + (+ate.slice(5, 7) - +de.slice(5, 7));

/** Data da compra: a gravada; na parcela k, k-1 meses antes da data da parcela; senão a própria data. */
export function dataCompra(l) {
  if (l.data_compra) return l.data_compra;
  const p = marcaParcela(l.descricao);
  return p && p.k > 1 ? somaMesesData(l.data, -(p.k - 1)) : l.data;
}

/**
 * Dia de fechamento de cada cartão, aprendido das compras à vista com fatura conhecida: compra até o dia F
 * cai na fatura do mês seguinte; depois de F, na outra. Escolhe o maior F que não contradiz nenhuma compra.
 */
function fechamentos(db) {
  const cache = db.__fechamentos;
  const assinatura = db.lancamentos.length + ':' + db.lancamentos.reduce((a, l) => a + (l.fatura ? 1 : 0), 0);
  if (cache && cache.assinatura === assinatura) return cache.mapa;
  const lim = new Map(); // conta -> {max1, min2}
  for (const l of db.lancamentos) {
    if (!l.fatura || marcaParcela(l.descricao)) continue;
    const c = dataCompra(l);
    const off = mesesEntre(c.slice(0, 7), l.fatura);
    const dia = +c.slice(8, 10);
    const x = lim.get(l.conta_id) || { max1: 0, min2: 32 };
    if (off === 1) x.max1 = Math.max(x.max1, dia);
    else if (off === 2) x.min2 = Math.min(x.min2, dia);
    lim.set(l.conta_id, x);
  }
  const mapa = new Map();
  for (const [conta, x] of lim) {
    if (x.min2 <= 31 && x.min2 - 1 >= x.max1) mapa.set(conta, x.min2 - 1);
    else if (x.max1) mapa.set(conta, x.max1);
  }
  Object.defineProperty(db, '__fechamentos', { value: { assinatura, mapa }, configurable: true, enumerable: false, writable: true });
  return mapa;
}

/** {fatura: "AAAA-MM", estimada} de uma despesa do cartão; null fora de cartão. */
export function faturaDe(db, l) {
  if (!ehCartao(db, l.conta_id)) return null;
  if (l.fatura) return { fatura: l.fatura, estimada: false };
  // parcela: a fatura de outra parcela da mesma compra, com a diferença de meses
  const p = marcaParcela(l.descricao);
  if (p) {
    const irma = db.lancamentos.find((x) => x.fatura && x.id !== l.id && mesmaCompra(x, l));
    if (irma) return { fatura: somaMeses(irma.fatura, p.k - marcaParcela(irma.descricao).k), estimada: false };
  }
  const f = fechamentos(db).get(l.conta_id);
  const dia = +l.data.slice(8, 10);
  return { fatura: somaMeses(l.data.slice(0, 7), f && dia > f ? 2 : 1), estimada: true };
}

/**
 * Ao importar: completa a data da compra e a fatura de um lançamento que já existia (só se estiverem vazias;
 * nada que já existe é trocado) e das outras parcelas da mesma compra.
 */
export function completarFatura(db, l, t) {
  if (!l || !ehCartao(db, l.conta_id)) return 0;
  let n = 0;
  if (t.dataCompra && !l.data_compra) { l.data_compra = t.dataCompra; n++; }
  if (t.fatura && !l.fatura) {
    l.fatura = t.fatura; n++;
    const p = marcaParcela(l.descricao);
    if (p) {
      for (const x of db.lancamentos) {
        if (x.id === l.id || x.fatura || !mesmaCompra(x, l)) continue;
        x.fatura = somaMeses(t.fatura, marcaParcela(x.descricao).k - p.k);
        if (!x.data_compra && l.data_compra) x.data_compra = l.data_compra;
      }
    }
  }
  return n;
}

/**
 * Faturas dos cartões mês a mês: de `inicio` ("AAAA-MM") por `meses` meses. Cada mês tem os cartões, com o
 * total (compras − estornos; pagamentos da fatura e transferências ficam de fora), a fatura que o banco informou
 * (previsto do cartão naquele mês, se houver) e as despesas com a data da compra.
 */
export function faturas(db, inicio, meses = 6) {
  const lista = Array.from({ length: meses }, (_, i) => somaMeses(inicio, i));
  const porMes = new Map(lista.map((m) => [m, new Map()]));
  for (const l of db.lancamentos) {
    if (!ehCartao(db, l.conta_id) || ehTransferencia(db, l)) continue;
    const f = faturaDe(db, l);
    const mes = porMes.get(f.fatura);
    if (!mes) continue;
    const conta = obter(db, 'contas', l.conta_id);
    const cartao = mes.get(conta.id) || { conta_id: conta.id, cartao: conta.apelido, total: 0, estimadas: 0, itens: [] };
    cartao.total += l.tipo === 'saida' ? l.valor_centavos : -l.valor_centavos;
    if (f.estimada) cartao.estimadas++;
    cartao.itens.push(l);
    mes.set(conta.id, cartao);
  }
  return lista.map((m) => {
    const cartoes = [...porMes.get(m).values()].sort((a, b) => b.total - a.total);
    for (const c of cartoes) {
      const banco = (db.previstos || []).filter((x) => x.conta_id === c.conta_id && x.data.slice(0, 7) === m && x.tipo === 'saida');
      c.fatura_banco = banco.length ? banco.reduce((a, x) => a + x.valor_centavos, 0) : null;
      c.itens.sort((a, b) => dataCompra(a).localeCompare(dataCompra(b)) || a.id - b.id);
    }
    return { mes: m, total: cartoes.reduce((a, c) => a + c.total, 0), cartoes };
  });
}
