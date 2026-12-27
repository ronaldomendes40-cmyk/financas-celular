// Linha do Tempo Financeira: os meses que já aconteceram (Etapa 4A) e os que vêm (4B, ver futuro.js), lado a lado.
// SÓ LÊ o banco. O mês de hoje tem duas colunas: o realizado até hoje e o que ainda falta ("AAAA-MM+").
//
// Cada mês fecha a conta: saldo inicial + entradas − saídas + fora do resultado = saldo final (o do banco).
// "Fora do resultado" é o que mexe no saldo sem ser renda ou gasto da família: Volkswagen, transferências próprias,
// a diferença entre as compras do cartão e a fatura paga e o que o app não consegue explicar (sempre à mostra).
//
// Compra no cartão: base 'compra' (data da compra, como no Início; padrão escolhido pelo usuário em
// 26/12/2026) ou 'fatura' (mês da fatura que cobra).
// O pagamento da fatura nunca é somado às saídas: só entra na comparação com as compras.
//
// Toda linha da tabela e todo detalhe saem da MESMA lista de itens (`classificar`): não há como divergirem.
import { ehEmpresa, obter } from './dados.js';
import { faturaDe } from './faturas.js';
import { itensFuturos } from './futuro.js';
import { PADRAO_FATURA, somaMeses } from './previsao.js';
import { normalizar } from './util.js';

export const BASES = ['compra', 'fatura'];
const fimDoMes = (mes) => `${mes}-${String(new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate()).padStart(2, '0')}`;
const sinal = (l) => (l.tipo === 'entrada' ? l.valor_centavos : -l.valor_centavos);
const total = (itens, f = sinal) => itens.reduce((a, l) => a + f(l), 0);

/** Em que linha da tabela entra um lançamento ou previsto. */
function caminhoDe(db, l) {
  const c = obter(db, 'categorias', l.categoria_id);
  if (c && c.ignorar_dashboard) {
    const fatura = l.tipo === 'saida' && PADRAO_FATURA.test(normalizar(`${l.tipo_transacao || ''} ${l.descricao}`));
    return ['fora', fatura ? 'cartao' : 'transf'];
  }
  if (ehEmpresa(db, l)) return ['fora', 'vw', l.tipo];
  const raiz = c && (obter(db, 'categorias', c.parent_id) || c);
  const categoria = [`c${raiz ? raiz.id : 0}`, `s${c && c.parent_id ? c.id : 0}`];
  return l.tipo === 'entrada' ? ['entradas', ...categoria] : ['saidas', `p${l.pessoa_id || 0}`, ...categoria];
}

/** Itens que já aconteceram: {l, mes, caminho, cartao}. O caminho diz em que linha da tabela o lançamento entra. */
function classificar(db, hoje, base) {
  const mesHoje = hoje.slice(0, 7);
  const contas = new Map(db.contas.map((c) => [c.id, c]));
  const cats = new Map(db.categorias.map((c) => [c.id, c]));
  const out = [];
  for (const l of db.lancamentos) {
    const cartao = (contas.get(l.conta_id) || {}).tipo === 'cartao';
    const c = cats.get(l.categoria_id);
    const transferencia = !!(c && c.ignorar_dashboard);
    let mes = l.data.slice(0, 7);
    if (cartao) {
      if (transferencia) continue; // o pagamento visto do lado do cartão: já está na conta corrente
      if (base === 'fatura') mes = faturaDe(db, l).fatura;
      if (base === 'fatura' ? mes > mesHoje : l.data > hoje) continue;
    } else if (l.data > hoje) continue;
    out.push({ l, mes, caminho: caminhoDe(db, l), cartao });
  }
  return out;
}

/**
 * Saldo das contas correntes: o do começo e o do fim de cada mês, a partir do saldo mais confiável do extrato (a mesma
 * âncora de saldosDosMeses). O último saldo do banco sempre vence: se os lançamentos não chegam nele, a diferença
 * vira `ajuste` no mês desse saldo, em vez de sumir.
 */
function saldos(db, meses, hoje) {
  const prioridade = { saldo_dia: 2, extrato: 1 };
  const porMes = new Map(meses.map((m) => [m, { inicio: null, fim: null, ajuste: 0, conta_nova: 0 }]));
  const comSaldo = new Set();
  const semSaldo = [];
  let ultimo = null;
  for (const c of db.contas.filter((x) => x.tipo === 'conta')) {
    const ss = db.saldos.filter((s) => s.conta_id === c.id && s.data <= hoje);
    const ls = db.lancamentos.filter((l) => l.conta_id === c.id && l.data <= hoje);
    if (!ss.length) { if (ls.length) semSaldo.push(c.apelido); continue; }
    comSaldo.add(c.id);
    const ancora = [...ss].sort((a, b) => (prioridade[b.origem] || 0) - (prioridade[a.origem] || 0) || b.data.localeCompare(a.data))[0];
    const recente = [...ss].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id)[0];
    if (!ultimo || recente.data > ultimo) ultimo = recente.data;
    const saldoEm = (d) => ancora.valor_centavos + ls.reduce((a, l) => a
      + (l.data > d && l.data <= ancora.data ? -sinal(l) : l.data > ancora.data && l.data <= d ? sinal(l) : 0), 0);
    const ajuste = recente.valor_centavos - saldoEm(recente.data); // recente = âncora -> 0
    const comeco = (ls.length ? ls.reduce((a, l) => (l.data < a ? l.data : a), '9') : ancora.data).slice(0, 7);
    const primeiro = meses.length && comeco < meses[0] ? meses[0] : comeco;
    const abertura = saldoEm('') + (recente.data.slice(0, 7) < primeiro ? ajuste : 0);
    for (const m of meses) {
      if (m < primeiro) continue;
      const x = porMes.get(m);
      const d = fimDoMes(m) < hoje ? fimDoMes(m) : hoje;
      x.fim = (x.fim || 0) + saldoEm(d) + (recente.data <= d ? ajuste : 0);
      if (recente.data.slice(0, 7) === m) x.ajuste += ajuste;
      if (m === primeiro) x.conta_nova += abertura;
    }
  }
  let anterior = null;
  for (const m of meses) {
    const x = porMes.get(m);
    if (x.fim === null) continue;
    // o saldo inicial é o final do mês anterior; no 1º mês, o que havia na conta quando o extrato começa
    if (anterior === null) { x.inicio = x.conta_nova; x.conta_nova = 0; } else x.inicio = anterior;
    anterior = x.fim;
  }
  return { porMes, comSaldo, semSaldo, ultimo };
}

/** Uma linha da tabela com os valores por mês e as linhas de dentro. */
function montar(itens, meses, nivel, nomeDe, f) {
  const grupos = new Map();
  for (const it of itens) {
    const k = it.caminho[nivel];
    if (k === undefined) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(it);
  }
  const linhas = [...grupos].map(([k, its]) => {
    const valores = Object.fromEntries(meses.map((m) => [m, 0]));
    const estimado = new Set();
    for (const it of its) { valores[it.mes] += f(it.l); if (it.estado === 'estimado') estimado.add(it.mes); }
    let filhos = montar(its, meses, nivel + 1, nomeDe, f);
    if (filhos.length === 1 && filhos[0].chave.endsWith('/s0')) filhos = []; // categoria sem subcategorias: não repete a linha
    return { chave: its[0].caminho.slice(0, nivel + 1).join('/'), nome: nomeDe(k), valores: meses.map((m) => valores[m]), estimados: meses.map((m) => estimado.has(m)), filhos };
  });
  const ordem = (x) => { const k = x.chave.split('/').at(-1); return k.slice(1) === '0' ? 1 : 0; }; // "Sem ..." por último
  const soma = (x) => x.valores.reduce((a, v) => a + v, 0);
  return linhas.sort((a, b) => ordem(a) - ordem(b)
    || (a.chave.split('/').at(-1)[0] === 'p' ? +a.chave.split('/').at(-1).slice(1) - +b.chave.split('/').at(-1).slice(1) : soma(b) - soma(a)));
}

function calcular(db, hoje, base, ate = null) {
  const todos = classificar(db, hoje, base);
  // Começa no 1º mês com lançamento de verdade: as parcelas anteriores que o app criou não puxam a tabela para trás.
  const inicio = todos.reduce((a, it) => (it.l.origem !== 'parcela' && it.mes < a ? it.mes : a), '9');
  const meses = [];
  for (let m = inicio; m !== '9' && m <= hoje.slice(0, 7); m = somaMeses(m, 1)) meses.push(m);
  const itens = todos.filter((it) => it.mes >= inicio);
  const sal = saldos(db, meses, hoje);
  const porMes = new Map(meses.map((m) => [m, []]));
  for (const it of itens) porMes.get(it.mes).push(it);
  const colunas = meses.map((m) => {
    const its = porMes.get(m);
    const de = (...ks) => its.filter((it) => ks.every((k, i) => it.caminho[i] === k));
    const v = (xs) => total(xs.map((it) => it.l));
    const s = sal.porMes.get(m);
    const entradas = v(de('entradas'));
    const saidas = 0 - v(de('saidas'));
    const vw = v(de('fora', 'vw'));
    const transf = v(de('fora', 'transf'));
    const pago = 0 - v(de('fora', 'cartao'));
    const compras = 0 - v(its.filter((it) => it.cartao));
    // lançamentos somados acima que não passam por uma conta com saldo conhecido
    const fora = 0 - v(its.filter((it) => !it.cartao && !sal.comSaldo.has(it.l.conta_id)));
    const temSaldo = s.fim !== null;
    const diferencas = { sem_lancamento: s.ajuste, sem_conta: fora, conta_nova: s.conta_nova };
    const outros = s.ajuste + fora + s.conta_nova;
    return {
      mes: m, saldo_inicio: s.inicio, entradas, saidas, resultado: entradas - saidas,
      vw, transf, cartao: temSaldo ? compras - pago : null, compras, pago,
      outros: temSaldo ? outros : null, diferencas,
      fora: temSaldo ? vw + transf + compras - pago + outros : null, saldo_fim: s.fim,
    };
  });
  const r = { itens, meses, colunas, sal, antigas: todos.length - itens.length };
  if (ate && meses.length) acrescentarFuturo(db, hoje, base, ate, r);
  return r;
}

/**
 * Colunas do que ainda vai acontecer, encadeadas no saldo de hoje. O banco sente: entradas, saídas, VW e transferências da
 * conta + o PAGAMENTO da fatura de cada mês, que é a maior entre a informada (pelo banco ou pela pessoa) e a soma das
 * compras conhecidas e estimadas que caem nela. No mês de hoje, só o que falta pagar.
 */
function acrescentarFuturo(db, hoje, base, ate, r) {
  const mesHoje = hoje.slice(0, 7);
  const f = itensFuturos(db, hoje, ate);
  const colunaDe = (it) => {
    const m = it.cartao && base === 'fatura' ? it.fatura : it.data.slice(0, 7);
    // já feita, mas de fatura futura: na base da compra ela já está no mês em que aconteceu
    if (it.cartao && it.fonte === 'lancado' && (base === 'fatura' ? it.fatura <= mesHoje : it.data <= hoje)) return null;
    return m <= mesHoje ? `${mesHoje}+` : m;
  };
  const novos = f.itens.map((it) => ({ ...it, mes: colunaDe(it), caminho: caminhoDe(db, it.l) })).filter((it) => it.mes && it.mes.slice(0, 7) <= ate);
  const estimadas = new Map(); // compras ainda não lançadas que cada fatura vai cobrar
  const incerta = new Set();
  for (const it of f.itens) {
    if (!it.cartao || it.fonte === 'lancado') continue;
    estimadas.set(it.fatura, (estimadas.get(it.fatura) || 0) - sinal(it.l));
    if (it.estado === 'estimado') incerta.add(it.fatura);
  }
  const chaves = [`${mesHoje}+`];
  for (let m = somaMeses(mesHoje, 1); m <= ate; m = somaMeses(m, 1)) chaves.push(m);
  let saldo = r.colunas.at(-1).saldo_fim;
  let saldoEstimado = false;
  const jaPago = r.colunas.at(-1).pago;
  for (const k of chaves) {
    const its = novos.filter((it) => it.mes === k);
    const m = k.slice(0, 7);
    const v = (...ks) => total(its.filter((it) => ks.every((x, i) => it.caminho[i] === x)).map((it) => it.l));
    const compras = -total(its.filter((it) => it.cartao).map((it) => it.l)) + 0;
    const conhecida = Math.max(0, (f.conhecida.get(m) || 0) + (estimadas.get(m) || 0));
    let pago = Math.max(f.informada.get(m) || 0, conhecida);
    // paga por inteiro (até 10% de diferença: estorno, arredondamento, detalhe incompleto) não deixa resto
    if (k.endsWith('+')) pago = jaPago >= pago * 0.9 ? 0 : pago - jaPago;
    const entradas = v('entradas'), saidas = 0 - v('saidas'), vw = v('fora', 'vw'), transf = v('fora', 'transf');
    const fora = vw + transf + compras - pago;
    const est = its.some((it) => it.estado === 'estimado');
    const comSaldo = saldo !== null;
    const inicioEstimado = saldoEstimado;
    saldoEstimado ||= est || incerta.has(m);
    r.colunas.push({
      mes: k, futuro: true, saldo_inicio: saldo, entradas, saidas, resultado: entradas - saidas, vw, transf,
      cartao: comSaldo ? compras - pago : null, compras, pago, fatura_informada: f.informada.get(m) || 0, fatura_conhecida: conhecida,
      outros: comSaldo ? 0 : null, diferencas: { sem_lancamento: 0, sem_conta: 0, conta_nova: 0 },
      fora: comSaldo ? fora : null, saldo_fim: comSaldo ? saldo + entradas - saidas + fora : null,
      estimado: { inicio: inicioEstimado, entradas: its.some((it) => it.estado === 'estimado' && it.caminho[0] === 'entradas'), saidas: its.some((it) => it.estado === 'estimado' && it.caminho[0] === 'saidas'), resultado: est, cartao: est || incerta.has(m), fora: est || incerta.has(m), fim: saldoEstimado },
    });
    saldo = r.colunas.at(-1).saldo_fim;
    r.meses.push(k);
  }
  r.itens.push(...novos);
}

const NOMES_FORA = { vw: 'Volkswagen (reembolsável)', transf: 'Transferências próprias', entrada: 'Recebido da Volkswagen', saida: 'Gasto a serviço' };

function nomes(db) {
  return (k) => {
    if (NOMES_FORA[k]) return NOMES_FORA[k];
    const id = Number(k.slice(1));
    if (k[0] === 'p') return id ? (obter(db, 'pessoas', id) || {}).nome || 'Pessoa' : 'Sem pessoa';
    if (k === 's0') return '(sem subcategoria)';
    return id ? (obter(db, 'categorias', id) || {}).nome || 'Categoria' : 'Sem categoria';
  };
}

export function linhaDoTempo(db, hoje, base = 'compra', ate = null) {
  const { itens, meses, colunas, sal, antigas } = calcular(db, hoje, base, ate);
  const nomeDe = nomes(db);
  const col = (k) => colunas.map((c) => c[k]);
  const grupo = (k, f) => montar(itens.filter((it) => it.caminho[0] === k), meses, 1, nomeDe, f);
  const dentro = grupo('fora', sinal);
  const fixa = (chave, nome, k) => ({
    chave, nome, valores: col(k), estimados: colunas.map((c) => !!(c.estimado && c.estimado[chave.split('/').at(-1)])), filhos: [],
  });
  return {
    base, hoje, colunas,
    linhas: [
      fixa('inicio', 'Saldo inicial', 'saldo_inicio'),
      { ...fixa('entradas', 'Entradas', 'entradas'), filhos: grupo('entradas', (l) => l.valor_centavos) },
      { ...fixa('saidas', 'Saídas', 'saidas'), filhos: grupo('saidas', (l) => l.valor_centavos) },
      fixa('resultado', 'Resultado do mês', 'resultado'),
      { ...fixa('fora', 'Fora do resultado', 'fora'), filhos: [
        ...dentro.filter((x) => x.chave !== 'fora/cartao'),
        fixa('fora/cartao', 'Cartão × fatura paga', 'cartao'),
        fixa('fora/outros', 'Diferenças a conferir', 'outros'),
      ].filter((x) => x.valores.some((v) => v)) },
      fixa('fim', 'Saldo final', 'saldo_fim'),
    ],
    ultimo_saldo: sal.ultimo, contas_sem_saldo: sal.semSaldo, parcelas_antigas: antigas,
  };
}

/** Lançamentos que formam um valor da tabela (a linha `chave` no mês). */
export function composicao(db, hoje, base, mes, chave) {
  const futuro = mes.endsWith('+') || mes > hoje.slice(0, 7);
  const { itens, colunas } = calcular(db, hoje, base, futuro ? mes.slice(0, 7) : null);
  const partes = chave.split('/');
  const meus = itens.filter((it) => it.mes === mes && partes.every((p, i) => it.caminho[i] === p));
  const daTabela = (it) => !it.fonte || it.fonte === 'lancado';
  return {
    coluna: colunas.find((c) => c.mes === mes) || null,
    lancamentos: meus.filter(daTabela).map((it) => it.l).sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id),
    previsoes: meus.filter((it) => !daTabela(it)).sort((a, b) => a.data.localeCompare(b.data) || b.l.valor_centavos - a.l.valor_centavos),
  };
}
