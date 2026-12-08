// Previsão do saldo da conta corrente, mês a mês (espelha app/previsao.py).
//
// Parte do último saldo conhecido (topo do extrato PDF ou digitado) e soma o que já se sabe que vai
// acontecer: "Lançamentos futuros" do extrato, previstos digitados (ex.: fatura do cartão em aberto)
// e o salário estimado pela média dos últimos meses (um no começo e outro no fim do mês).
// Gastos do dia a dia que ainda não aconteceram NÃO entram: aparecem à parte como estimativa.
import { obter } from './dados.js';
import { normalizar } from './util.js';

export const MESES_PREVISAO = 3;
const JANELA_SALARIO_DIAS = 120;
const PADRAO_SALARIO = /\b(SALARIO|REMUNERACAO)\b/;

const iso = (d) => d.toISOString().slice(0, 10);
const dataUTC = (s) => new Date(`${s}T00:00:00Z`);
const diasNoMes = (mes) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();
export function somaMeses(mes, n) {
  const d = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7) - 1 + n, 1));
  return iso(d).slice(0, 7);
}
const metade = (data) => (Number(data.slice(8, 10)) <= 20 ? 1 : 2); // salário do "dia 15" ou do "dia 30"

export function ehSalario(tipoTransacao, descricao) {
  return PADRAO_SALARIO.test(normalizar(`${tipoTransacao || ''} ${descricao || ''}`));
}

/** Último saldo de cada conta corrente ativa. */
export function saldosAtuais(db) {
  const out = [];
  for (const c of db.contas.filter((x) => x.ativo && x.tipo === 'conta')) {
    const s = db.saldos.filter((x) => x.conta_id === c.id)
      .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id)[0];
    if (s) out.push({ conta_id: c.id, conta: c.apelido, data: s.data, valor_centavos: s.valor_centavos, origem: s.origem });
  }
  return out;
}

function raizNome(db, categoriaId) {
  const c = obter(db, 'categorias', categoriaId);
  if (!c) return null;
  const pai = obter(db, 'categorias', c.parent_id);
  return (pai || c).nome;
}

/**
 * Salário estimado: para cada metade do mês com salário em pelo menos 2 meses dos últimos 120 dias,
 * o valor é a mediana dos 3 meses mais recentes (com 2 meses, o menor: conservador) e o dia é o do
 * último salário daquela metade.
 */
export function modelosSalario(db, base) {
  const ini = iso(new Date(dataUTC(base) - JANELA_SALARIO_DIAS * 864e5));
  const sal = db.lancamentos.filter((l) => l.tipo === 'entrada' && l.data >= ini && l.data <= base
    && raizNome(db, l.categoria_id) === 'Salário');
  const modelos = [];
  for (const m of [1, 2]) {
    const porMes = new Map();
    let ultimo = null;
    for (const l of sal.filter((x) => metade(x.data) === m)) {
      porMes.set(l.data.slice(0, 7), (porMes.get(l.data.slice(0, 7)) || 0) + l.valor_centavos);
      if (!ultimo || l.data > ultimo) ultimo = l.data;
    }
    if (porMes.size < 2) continue;
    const recentes = [...porMes.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 3).map((x) => x[1]).sort((a, b) => a - b);
    const valor = recentes[Math.floor((recentes.length - 1) / 2)];
    modelos.push({ metade: m, dia: Number(ultimo.slice(8, 10)), valor_centavos: valor, meses: porMes.size });
  }
  return modelos;
}

/** Média mensal das saídas das contas correntes (sem transferências) nos 3 meses fechados antes de `mes`. */
export function mediaGastosConta(db, mes) {
  const meses = [1, 2, 3].map((n) => somaMeses(mes, -n));
  const contas = new Set(db.contas.filter((c) => c.tipo === 'conta').map((c) => c.id));
  const tot = new Map();
  for (const l of db.lancamentos) {
    const m = l.data.slice(0, 7);
    if (l.tipo !== 'saida' || !contas.has(l.conta_id) || !meses.includes(m)) continue;
    const c = obter(db, 'categorias', l.categoria_id);
    if (c && c.ignorar_dashboard) continue;
    tot.set(m, (tot.get(m) || 0) + l.valor_centavos);
  }
  if (!tot.size) return null;
  return Math.round([...tot.values()].reduce((a, b) => a + b, 0) / tot.size);
}

export function previsao(db, hoje) {
  const saldos = saldosAtuais(db);
  const conhecido = saldos.length > 0;
  const base = conhecido ? saldos.map((s) => s.data).sort().at(-1) : hoje;
  const mes0 = base.slice(0, 7);
  const meses = Array.from({ length: MESES_PREVISAO }, (_, i) => somaMeses(mes0, i));
  const fimHorizonte = `${meses.at(-1)}-${String(diasNoMes(meses.at(-1))).padStart(2, '0')}`;
  const nomeConta = (id) => { const c = obter(db, 'contas', id); return c ? c.apelido : null; };

  const itens = db.previstos.filter((p) => p.data >= base && p.data <= fimHorizonte).map((p) => ({
    id: p.id, data: p.data, descricao: p.descricao, valor_centavos: p.valor_centavos, tipo: p.tipo,
    origem: p.origem, conta_id: p.conta_id, conta: nomeConta(p.conta_id), salario: !!p.salario,
  }));
  const modelos = modelosSalario(db, base);
  for (const mes of meses) {
    for (const md of modelos) {
      const data = `${mes}-${String(Math.min(md.dia, diasNoMes(mes))).padStart(2, '0')}`;
      if (data <= base) continue;
      const jaTem = (d, ehSal) => ehSal && d.slice(0, 7) === mes && metade(d) === md.metade;
      if (db.lancamentos.some((l) => l.tipo === 'entrada' && jaTem(l.data, raizNome(db, l.categoria_id) === 'Salário'))) continue;
      if (itens.some((p) => p.tipo === 'entrada' && jaTem(p.data, p.salario))) continue;
      itens.push({ id: null, data, descricao: 'Salário', valor_centavos: md.valor_centavos,
        tipo: 'entrada', origem: 'media', conta: null, salario: true });
    }
  }
  itens.sort((a, b) => a.data.localeCompare(b.data) || (a.tipo === 'entrada' ? -1 : 1));

  const media = mediaGastosConta(db, mes0);
  let saldo = saldos.reduce((a, s) => a + s.valor_centavos, 0);
  let comMedia = saldo;
  const porMes = meses.map((mes) => {
    const its = itens.filter((i) => i.data.slice(0, 7) === mes);
    const entradas = its.filter((i) => i.tipo === 'entrada').reduce((a, i) => a + i.valor_centavos, 0);
    const saidas = its.filter((i) => i.tipo === 'saida').reduce((a, i) => a + i.valor_centavos, 0);
    const inicio = saldo;
    saldo = inicio + entradas - saidas;
    // estimativa do dia a dia: no 1º mês, só a parte que falta do mês
    const fracao = mes === mes0 ? (diasNoMes(mes) - Number(base.slice(8, 10))) / diasNoMes(mes) : 1;
    comMedia += entradas - saidas - (media ? Math.round(media * fracao) : 0);
    return { mes, inicio, entradas, saidas, fim: saldo, fim_com_media: media ? comMedia : null, itens: its };
  });

  const cartoes = db.contas.filter((c) => c.ativo && c.tipo === 'cartao').map((c) => ({
    conta_id: c.id, conta: c.apelido,
    a_pagar: db.previstos.filter((p) => p.conta_id === c.id && p.tipo === 'saida' && p.data >= base)
      .reduce((a, p) => a + p.valor_centavos, 0),
  }));
  return {
    hoje, base, conhecido, saldos, saldo_total: saldos.reduce((a, s) => a + s.valor_centavos, 0),
    cartoes, media_gastos_conta: media, salario_estimado: modelos, meses: porMes,
  };
}
