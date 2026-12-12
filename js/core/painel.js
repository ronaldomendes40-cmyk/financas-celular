// Dados do dashboard: gastos (saídas) do mês por pessoa, por categoria e por dia;
// entradas por tipo (categoria) e quanto entrou de transferências suas (à parte).
// Transferências/pagamento de fatura (ignorar_dashboard) ficam de fora. O dinheiro da empresa (VW, reembolsável;
// ver ehEmpresa) também fica fora das contas da família e aparece à parte em `vw`.
import { saldosDosMeses } from './previsao.js';
import { ehEmpresa, estaPendente, lancamentoOut, obter } from './dados.js';

const SEM = 0; // id de "Sem categoria" / "Sem pessoa"

export function intervaloMes(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(mes || '');
  if (!m || +m[2] < 1 || +m[2] > 12) throw Object.assign(new Error('Mês inválido (use AAAA-MM).'), { status: 422 });
  return [mes, +m[1], +m[2]];
}

const transferencia = (db, l) => { const c = obter(db, 'categorias', l.categoria_id); return !!(c && c.ignorar_dashboard); };

/** Lançamentos do mês que contam no Início: os da família ou, com `empresa`, só os da VW. */
function doMes(db, mes, empresa = false) {
  return db.lancamentos
    .filter((l) => l.data.slice(0, 7) === mes)
    .filter((l) => !transferencia(db, l) && ehEmpresa(db, l) === empresa)
    .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
}

function raiz(db, l) {
  const c = obter(db, 'categorias', l.categoria_id);
  if (!c) return [SEM, 'Sem categoria'];
  const pai = obter(db, 'categorias', c.parent_id);
  return pai ? [pai.id, pai.nome] : [c.id, c.nome];
}

function agrupa(itens, chave) {
  const tot = new Map();
  for (const l of itens) {
    const [k, nome] = chave(l);
    const atual = tot.get(k) || { id: k, nome, total: 0 };
    atual.total += l.valor_centavos;
    tot.set(k, atual);
  }
  return [...tot.values()].sort((a, b) => b.total - a.total);
}

const pessoaDe = (db, l) => { const p = obter(db, 'pessoas', l.pessoa_id); return p ? [p.id, p.nome] : [SEM, 'Sem pessoa']; };

/** Entradas em Transferência (resgates, poupança, PIX entre contas suas), só das contas correntes. */
function transferenciasRecebidas(db, mes) {
  return db.lancamentos.filter((l) => {
    if (l.tipo !== 'entrada' || l.data.slice(0, 7) !== mes) return false;
    const c = obter(db, 'categorias', l.categoria_id);
    const conta = obter(db, 'contas', l.conta_id);
    return c && c.ignorar_dashboard && (!conta || conta.tipo === 'conta');
  }).reduce((a, l) => a + l.valor_centavos, 0);
}

/**
 * Entrou x saiu nos 6 meses até `mes` (mesmas regras: sem transferências) e o saldo da conta corrente no fim
 * de cada mês e no pior momento (o negativo que se acumula; ver saldosDosMeses).
 */
function historico(db, mes) {
  const [, ano, m] = intervaloMes(mes);
  const meses = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(ano, m - 1 - i, 1));
    meses.push(d.toISOString().slice(0, 7));
  }
  const tot = Object.fromEntries(meses.map((x) => [x, { mes: x, entradas: 0, saidas: 0 }]));
  for (const l of db.lancamentos) {
    const t = tot[l.data.slice(0, 7)];
    if (!t) continue;
    if (transferencia(db, l) || ehEmpresa(db, l)) continue;
    t[l.tipo === 'entrada' ? 'entradas' : 'saidas'] += l.valor_centavos;
  }
  const saldos = saldosDosMeses(db, meses);
  return meses.map((x, i) => ({ ...tot[x], conta: saldos[i], saldo_fim: saldos[i].saldo_fim, menor_saldo: saldos[i].menor_saldo }));
}

/**
 * Dinheiro da VW: quanto entrou (adiantamento/reembolso) e saiu (gasto a serviço) no mês, e a diferença acumulada
 * de todos os meses até o fim deste (positivo = sobrou dinheiro da empresa; negativo = falta a VW reembolsar).
 */
function empresa(db, mes) {
  const soma = (itens, tipo) => itens.filter((l) => l.tipo === tipo).reduce((a, l) => a + l.valor_centavos, 0);
  const doMesVW = doMes(db, mes, true);
  const ate = db.lancamentos.filter((l) => l.data.slice(0, 7) <= mes && !transferencia(db, l) && ehEmpresa(db, l));
  const entrou = soma(doMesVW, 'entrada');
  const saiu = soma(doMesVW, 'saida');
  return { entrou, saiu, diferenca: entrou - saiu, acumulado: soma(ate, 'entrada') - soma(ate, 'saida'), lancamentos: doMesVW.length };
}

export function resumo(db, mes) {
  const [, ano, m] = intervaloMes(mes);
  const lanc = doMes(db, mes);
  const saidas = lanc.filter((l) => l.tipo === 'saida');
  const entradas = lanc.filter((l) => l.tipo === 'entrada');
  const porEntrada = agrupa(entradas, (l) => raiz(db, l));
  const dias = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  const porDia = Array(dias).fill(0);
  for (const l of saidas) porDia[Number(l.data.slice(8, 10)) - 1] += l.valor_centavos;
  return {
    mes,
    entradas: entradas.reduce((a, l) => a + l.valor_centavos, 0),
    salario: porEntrada.filter((f) => f.nome === 'Salário').reduce((a, f) => a + f.total, 0),
    saidas: saidas.reduce((a, l) => a + l.valor_centavos, 0),
    pendentes: db.lancamentos.filter((l) => l.data.slice(0, 7) === mes && estaPendente(db, l)).length,
    por_pessoa: agrupa(saidas, (l) => pessoaDe(db, l)),
    por_categoria: agrupa(saidas, (l) => raiz(db, l)),
    por_categoria_entrada: porEntrada,
    historico: historico(db, mes),
    transferencias_entrada: transferenciasRecebidas(db, mes),
    vw: empresa(db, mes),
    por_dia: porDia.map((total, i) => ({ dia: i + 1, total })),
  };
}

export function detalhe(db, mes, { categoria_id: cat, pessoa_id: pes, dia, tipo = 'saida', empresa: emp = false } = {}) {
  intervaloMes(mes);
  if (!['entrada', 'saida'].includes(tipo || 'saida')) throw Object.assign(new Error('Tipo inválido.'), { status: 422 });
  const soEmpresa = emp === true || emp === 'true' || emp === '1' || emp === 1;
  let itens = doMes(db, mes, soEmpresa).filter((l) => l.tipo === (tipo || 'saida'));
  if (cat !== undefined && cat !== null) itens = itens.filter((l) => raiz(db, l)[0] === Number(cat));
  if (pes !== undefined && pes !== null) itens = itens.filter((l) => (l.pessoa_id || SEM) === Number(pes));
  if (dia !== undefined && dia !== null) itens = itens.filter((l) => Number(l.data.slice(8, 10)) === Number(dia));
  let quebra;
  if (cat !== undefined && cat !== null) {
    quebra = agrupa(itens, (l) => {
      const c = obter(db, 'categorias', l.categoria_id);
      if (!c || !c.parent_id) return [c ? c.id : SEM, '(sem subcategoria)'];
      return [c.id, c.nome];
    });
  } else quebra = agrupa(itens, (l) => raiz(db, l));
  return {
    total: itens.reduce((a, l) => a + l.valor_centavos, 0),
    quebra,
    lancamentos: itens.map((l) => lancamentoOut(db, l)),
  };
}
