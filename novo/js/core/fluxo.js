// Fluxo do dinheiro no mês (gráfico principal do app novo): o saldo da conta corrente lançamento a lançamento,
// em ordem cronológica, do saldo do começo do mês até o fim, com os salários, quem foi beneficiado por cada saída,
// o momento em que o saldo fica negativo e o que aumentou o déficit depois. Linguagem neutra (sem culpados).
import { estaPendente, obter } from './dados.js';
import { ehSalario, previsao, previstosRealizados } from './previsao.js';
import { normalizar } from './util.js';

const PADRAO_FATURA = /\b(FATURA|PAGTO FATURA)\b|\bITAU (VISA|MASTER|MC)\b/;
const sinal = (l) => (l.tipo === 'entrada' ? l.valor_centavos : -l.valor_centavos);
const diasNoMes = (mes) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();
const PRIORIDADE = { saldo_dia: 2, extrato: 1 };

/**
 * Saldo das contas correntes no começo do mês, a partir do saldo mais confiável de cada uma (saldo do dia do
 * extrato > saldo do topo > informado). O saldo guardado vale para o FIM do dia dele.
 */
export function saldoNoInicio(db, mes) {
  const inicio = `${mes}-01`;
  let total = 0, conhecido = false;
  for (const c of db.contas.filter((x) => x.tipo === 'conta')) {
    const ancora = db.saldos.filter((s) => s.conta_id === c.id)
      .sort((a, b) => (PRIORIDADE[b.origem] || 0) - (PRIORIDADE[a.origem] || 0) || b.data.localeCompare(a.data))[0];
    if (!ancora) continue;
    conhecido = true;
    let v = ancora.valor_centavos;
    for (const l of db.lancamentos) {
      if (l.conta_id !== c.id) continue;
      if (l.data >= inicio && l.data <= ancora.data) v -= sinal(l);
      else if (l.data > ancora.data && l.data < inicio) v += sinal(l);
    }
    total += v;
  }
  return { valor: total, conhecido };
}

function grupoDe(db, l) {
  const c = obter(db, 'categorias', l.categoria_id);
  const raiz = c ? (obter(db, 'categorias', c.parent_id) || c) : null;
  const txt = normalizar(`${l.tipo_transacao || ''} ${l.descricao}`);
  if (l.tipo === 'entrada') {
    return (raiz && raiz.nome === 'Salário') || ehSalario(l.tipo_transacao, l.descricao) ? ['salario', 'Salário'] : ['entrada', 'Outras entradas'];
  }
  if (PADRAO_FATURA.test(txt)) return ['fatura', 'Fatura do cartão'];
  if (c && c.ignorar_dashboard) return ['transferencia', 'Transferências suas'];
  const p = obter(db, 'pessoas', l.pessoa_id);
  if (p) return [`p${p.id}`, p.nome];
  return ['sem', estaPendente(db, l) ? 'A identificar' : 'Sem pessoa'];
}

export function fluxoDoMes(db, mes, hoje) {
  const contas = new Set(db.contas.filter((c) => c.tipo === 'conta').map((c) => c.id));
  const ini = saldoNoInicio(db, mes);
  const reais = db.lancamentos.filter((l) => contas.has(l.conta_id) && l.data.slice(0, 7) === mes)
    .sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id)
    .map((l) => {
      const [grupo, grupoNome] = grupoDe(db, l);
      return { lancamento_id: l.id, data: l.data, descricao: l.descricao, valor: sinal(l), grupo, grupo_nome: grupoNome, previsto: false };
    });
  // o que ainda vai acontecer neste mês (lançamentos futuros do extrato, previstos, salário estimado)
  const futuros = [];
  if (mes >= hoje.slice(0, 7)) {
    const p = previsao(db, hoje);
    const m = p.meses.find((x) => x.mes === mes);
    const realizados = previstosRealizados(db);
    for (const it of (m ? m.itens : [])) {
      if (it.id && realizados.has(it.id)) continue;
      if (it.conta_id && !contas.has(it.conta_id)) continue; // fatura informada no cartão: sai da conta no pagamento
      const ent = it.tipo === 'entrada';
      futuros.push({
        lancamento_id: null, previsto_id: it.id, data: it.data, descricao: it.descricao, valor: ent ? it.valor_centavos : -it.valor_centavos,
        grupo: ent ? (it.salario ? 'salario' : 'entrada') : 'previsto', grupo_nome: ent ? (it.salario ? 'Salário' : 'Outras entradas') : 'Previsto',
        previsto: true,
      });
    }
    futuros.sort((a, b) => a.data.localeCompare(b.data) || b.valor - a.valor);
  }
  let saldo = ini.valor;
  const pontos = [...reais, ...futuros].map((x) => {
    const antes = saldo;
    saldo += x.valor;
    return { ...x, saldo_antes: antes, saldo_depois: saldo };
  });
  // o momento em que o saldo passou de positivo (ou zero) para negativo, e o que aumentou o déficit depois
  const ix = pontos.findIndex((x) => x.saldo_antes >= 0 && x.saldo_depois < 0);
  let pioraram = [];
  if (ix >= 0) {
    for (let i = ix + 1; i < pontos.length && pontos[i].saldo_depois < 0; i++) if (pontos[i].valor < 0) pioraram.push(i);
  }
  const grupos = new Map();
  for (const x of pontos) {
    if (x.valor >= 0) continue;
    const g = grupos.get(x.grupo) || { grupo: x.grupo, nome: x.grupo_nome, total: 0, quantos: 0 };
    g.total += -x.valor;
    g.quantos++;
    grupos.set(x.grupo, g);
  }
  const reaisPts = pontos.filter((x) => !x.previsto);
  return {
    mes, dias: diasNoMes(mes), saldo_inicio: ini.valor, saldo_conhecido: ini.conhecido,
    entrou: reais.filter((x) => x.valor > 0).reduce((a, x) => a + x.valor, 0),
    saiu: -reais.filter((x) => x.valor < 0).reduce((a, x) => a + x.valor, 0),
    saldo_hoje: reaisPts.length ? reaisPts.at(-1).saldo_depois : ini.valor,
    saldo_fim: pontos.length ? pontos.at(-1).saldo_depois : ini.valor,
    menor: pontos.reduce((m, x) => Math.min(m, x.saldo_depois), ini.valor),
    pontos, cruzou_zero: ix >= 0 ? ix : null, pioraram,
    deficit_depois: pioraram.reduce((a, i) => a - pontos[i].valor, 0),
    grupos: [...grupos.values()].sort((a, b) => b.total - a.total),
  };
}
