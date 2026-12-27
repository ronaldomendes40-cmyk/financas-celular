// Previsão do saldo da conta corrente, mês a mês (espelha app/previsao.py).
//
// Parte do último saldo conhecido (topo do extrato PDF ou digitado) e soma o que já se sabe que vai
// acontecer: "Lançamentos futuros" do extrato, previstos digitados (ex.: fatura do cartão em aberto)
// e o salário estimado pela média dos últimos meses (um no começo e outro no fim do mês).
// Gastos do dia a dia que ainda não aconteceram NÃO entram: aparecem à parte como estimativa.
import { obter } from './dados.js';
import { normalizar, semH } from './util.js';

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

// Pagamento de fatura de cartão: conta como gasto da conta corrente (as compras novas no cartão viram
// fatura). Outras transferências (aplicação, PIX entre contas próprias) não.
export const PADRAO_FATURA = /\b(FATURA|PAGTO FATURA)\b|\bITAU (VISA|MASTER|MC)\b/;
const fimDoMes = (mes) => `${mes}-${String(diasNoMes(mes)).padStart(2, '0')}`;

/** Saída da conta corrente que conta como gasto do mês: tudo, menos transferência que não é fatura. */
function gastoDaConta(db, l, contas) {
  if (l.tipo !== 'saida' || !contas.has(l.conta_id)) return false;
  const c = obter(db, 'categorias', l.categoria_id);
  return !(c && c.ignorar_dashboard) || PADRAO_FATURA.test(normalizar(`${l.tipo_transacao || ''} ${l.descricao}`));
}

/**
 * Gasto médio mensal das contas correntes, com as faturas de cartão pagas, nos meses fechados (até 3)
 * antes de `mes`. O 1º mês com lançamentos de cada conta não entra: o extrato costuma começar no meio dele.
 */
export function mediaGastosConta(db, mes) {
  const contas = new Set(db.contas.filter((c) => c.tipo === 'conta').map((c) => c.id));
  const primeiro = new Map();
  for (const l of db.lancamentos) {
    if (!contas.has(l.conta_id)) continue;
    const m = l.data.slice(0, 7);
    if (!primeiro.has(l.conta_id) || m < primeiro.get(l.conta_id)) primeiro.set(l.conta_id, m);
  }
  if (!primeiro.size) return null;
  const inicio = [...primeiro.values()].sort().at(-1); // mês inteiro só depois do 1º mês de todas
  const meses = [1, 2, 3].map((n) => somaMeses(mes, -n)).filter((m) => m > inicio);
  if (!meses.length) return null;
  let total = 0;
  for (const l of db.lancamentos) if (meses.includes(l.data.slice(0, 7)) && gastoDaConta(db, l, contas)) total += l.valor_centavos;
  return Math.round(total / meses.length);
}

/**
 * Saldo das contas correntes no fim de cada mês (o negativo que passa de um mês para o outro) e o menor
 * saldo do mês (o pior momento). Calculado de trás para frente a partir de um saldo conhecido (de
 * preferência o último "saldo do dia" do extrato, que fecha com os lançamentos importados). Só para os
 * meses que terminam depois do 1º lançamento da conta e antes do saldo mais recente dela; os outros ficam null.
 */
export function saldosDosMeses(db, meses) {
  const vazio = () => ({ saldo_inicio: null, saldo_fim: null, menor_saldo: null, entrou: 0, salario: 0, saiu: 0, faturas: 0, completo: true });
  const out = Object.fromEntries(meses.map((m) => [m, vazio()]));
  const prioridade = { saldo_dia: 2, extrato: 1 };
  for (const c of db.contas.filter((x) => x.tipo === 'conta')) {
    const ancora = db.saldos.filter((x) => x.conta_id === c.id)
      .sort((a, b) => (prioridade[b.origem] || 0) - (prioridade[a.origem] || 0) || b.data.localeCompare(a.data))[0];
    const ls = db.lancamentos.filter((l) => l.conta_id === c.id);
    if (!ancora || !ls.length) continue;
    const sinal = (l) => (l.tipo === 'entrada' ? l.valor_centavos : -l.valor_centavos);
    const porDia = new Map();
    for (const l of ls) porDia.set(l.data, (porDia.get(l.data) || 0) + sinal(l));
    const primeiro = [...porDia.keys()].sort()[0];
    const ultimoSaldo = db.saldos.filter((x) => x.conta_id === c.id).map((x) => x.data).sort().at(-1);
    // saldo no fim do dia d = âncora - movimentos depois de d até a âncora (ou + movimentos da âncora até d)
    const saldoEm = (d) => {
      let v = ancora.valor_centavos;
      for (const [dia, mov] of porDia) {
        if (dia > d && dia <= ancora.data) v -= mov;
        else if (dia > ancora.data && dia <= d) v += mov;
      }
      return v;
    };
    const coberto = (d) => d >= primeiro && (d < ancora.data || d < ultimoSaldo);
    for (const m of meses) {
      const fim = fimDoMes(m);
      const fimAnterior = fimDoMes(somaMeses(m, -1));
      if (coberto(fim)) out[m].saldo_fim = (out[m].saldo_fim || 0) + saldoEm(fim);
      if (coberto(fimAnterior)) out[m].saldo_inicio = (out[m].saldo_inicio || 0) + saldoEm(fimAnterior);
      else if (primeiro.slice(0, 7) === m) out[m].completo = false; // extrato começa no meio do mês
      // o que entrou e saiu da conta no mês (tudo: começou + entrou - saiu = terminou)
      for (const l of ls) {
        if (l.data.slice(0, 7) !== m) continue;
        if (l.tipo === 'entrada') {
          out[m].entrou += l.valor_centavos;
          if (raizNome(db, l.categoria_id) === 'Salário') out[m].salario += l.valor_centavos;
        } else {
          out[m].saiu += l.valor_centavos;
          if (PADRAO_FATURA.test(normalizar(`${l.tipo_transacao || ''} ${l.descricao}`))) out[m].faturas += l.valor_centavos;
        }
      }
      const dias = [...porDia.keys()].filter((d) => d.slice(0, 7) === m && d <= (ultimoSaldo > ancora.data ? ultimoSaldo : ancora.data));
      if (dias.length) {
        const menor = Math.min(...dias.map(saldoEm));
        out[m].menor_saldo = (out[m].menor_saldo || 0) + menor;
      }
    }
  }
  return meses.map((m) => ({ mes: m, ...out[m] }));
}

// ---- previsto que já aconteceu ----
// Um previsto que você digitou (ex.: "Pix para Nathalia") é dado como realizado quando aparece no extrato
// um lançamento do mesmo tipo, com valor igual (até 1% ou 2 centavos), até 10 dias de distância, na mesma
// conta (se o previsto tiver conta) e com alguma palavra em comum na descrição (sem ligar para o "H":
// NATHALIA = NATALIA). Assim ele sai da previsão e não é contado duas vezes.
const PALAVRAS_VAZIAS = new Set(['PIX', 'PARA', 'ENVIADO', 'ENVIADA', 'RECEBIDO', 'RECEBIDA', 'TED', 'DOC', 'PAGTO',
  'PAGAMENTO', 'TRANSF', 'TRANSFERENCIA', 'BOLETO', 'DEBITO', 'CREDITO', 'DAS', 'DOS', 'COM', 'MES']);
const palavras = (s) => new Set(semH(s).split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !PALAVRAS_VAZIAS.has(w)));
const distanciaDias = (a, b) => Math.abs(dataUTC(a) - dataUTC(b)) / 86400000;

/** Map id do previsto -> lançamento que o realizou (só previstos digitados). */
export function previstosRealizados(db) {
  const out = new Map();
  const usados = new Set();
  // vínculo marcado pela pessoa ("já aconteceu") vale mais que a semelhança; lançamento excluído desfaz o vínculo
  for (const p of db.previstos) {
    const l = p.lancamento_id ? obter(db, 'lancamentos', p.lancamento_id) : null;
    if (l) { out.set(p.id, l); usados.add(l.id); }
  }
  for (const r of db.recorrencias || []) for (const e of Object.values(r.excecoes || {})) if (e.lancamento_id) usados.add(e.lancamento_id);
  const manuais = db.previstos.filter((p) => p.origem === 'manual' && !out.has(p.id)).sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  for (const p of manuais) {
    const pal = palavras(p.descricao);
    if (!pal.size) continue;
    const tol = Math.max(2, Math.round(p.valor_centavos / 100));
    const candidatos = db.lancamentos.filter((l) => !usados.has(l.id) && l.tipo === p.tipo
      && Math.abs(l.valor_centavos - p.valor_centavos) <= tol && distanciaDias(l.data, p.data) <= 10
      && (!p.conta_id || l.conta_id === p.conta_id)
      && [...palavras(`${l.descricao} ${l.destino || ''}`)].some((w) => pal.has(w)));
    if (!candidatos.length) continue;
    candidatos.sort((a, b) => distanciaDias(a.data, p.data) - distanciaDias(b.data, p.data) || a.id - b.id);
    usados.add(candidatos[0].id);
    out.set(p.id, candidatos[0]);
  }
  return out;
}

export function previsao(db, hoje) {
  const saldos = saldosAtuais(db);
  const conhecido = saldos.length > 0;
  const base = conhecido ? saldos.map((s) => s.data).sort().at(-1) : hoje;
  const mes0 = base.slice(0, 7);
  const meses = Array.from({ length: MESES_PREVISAO }, (_, i) => somaMeses(mes0, i));
  const fimHorizonte = `${meses.at(-1)}-${String(diasNoMes(meses.at(-1))).padStart(2, '0')}`;
  const nomeConta = (id) => { const c = obter(db, 'contas', id); return c ? c.apelido : null; };

  const realizados = previstosRealizados(db);
  const pendentes = db.previstos.filter((p) => !realizados.has(p.id));
  const itens = pendentes.filter((p) => p.data >= base && p.data <= fimHorizonte).map((p) => ({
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
  const contasCorrentes = new Set(db.contas.filter((c) => c.tipo === 'conta').map((c) => c.id));
  // o que já saiu da conta no mês do saldo (até a data dele)
  const jaSaiu = db.lancamentos.filter((l) => l.data.slice(0, 7) === mes0 && l.data <= base && gastoDaConta(db, l, contasCorrentes))
    .reduce((a, l) => a + l.valor_centavos, 0);
  let saldo = saldos.reduce((a, s) => a + s.valor_centavos, 0);
  let comMedia = saldo;
  const porMes = meses.map((mes) => {
    const its = itens.filter((i) => i.data.slice(0, 7) === mes);
    const entradas = its.filter((i) => i.tipo === 'entrada').reduce((a, i) => a + i.valor_centavos, 0);
    const saidas = its.filter((i) => i.tipo === 'saida').reduce((a, i) => a + i.valor_centavos, 0);
    const inicio = saldo;
    saldo = inicio + entradas - saidas;
    // Gasto do mês: pelo menos o gasto médio da conta (com as faturas), ou os previstos se forem maiores.
    // No mês do saldo, só o que ainda falta sair.
    const gasto = media === null ? null : Math.max(saidas, media - (mes === mes0 ? jaSaiu : 0));
    const inicioComMedia = gasto === null ? null : comMedia;
    if (gasto !== null) comMedia += entradas - gasto;
    return {
      mes, inicio, entradas, saidas, fim: saldo, gasto_estimado: gasto,
      salario: its.filter((i) => i.tipo === 'entrada' && i.salario).reduce((a, i) => a + i.valor_centavos, 0),
      inicio_com_media: inicioComMedia, fim_com_media: gasto === null ? null : comMedia, itens: its,
    };
  });

  const cartoes = db.contas.filter((c) => c.ativo && c.tipo === 'cartao').map((c) => ({
    conta_id: c.id, conta: c.apelido,
    a_pagar: pendentes.filter((p) => p.conta_id === c.id && p.tipo === 'saida' && p.data >= base)
      .reduce((a, p) => a + p.valor_centavos, 0),
  }));
  return {
    hoje, base, conhecido, saldos, saldo_total: saldos.reduce((a, s) => a + s.valor_centavos, 0),
    cartoes, media_gastos_conta: media, salario_estimado: modelos, meses: porMes,
  };
}
