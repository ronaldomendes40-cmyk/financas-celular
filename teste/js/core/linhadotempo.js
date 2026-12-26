// Linha do Tempo Financeira (Etapa 4A, 26/12/2026): os meses que JÁ ACONTECERAM, lado a lado. SÓ LÊ o banco.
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
import { PADRAO_FATURA, somaMeses } from './previsao.js';
import { normalizar } from './util.js';

export const BASES = ['compra', 'fatura'];
const fimDoMes = (mes) => `${mes}-${String(new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate()).padStart(2, '0')}`;
const sinal = (l) => (l.tipo === 'entrada' ? l.valor_centavos : -l.valor_centavos);
const total = (itens, f = sinal) => itens.reduce((a, l) => a + f(l), 0);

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
    let caminho;
    if (transferencia) {
      const fatura = l.tipo === 'saida' && PADRAO_FATURA.test(normalizar(`${l.tipo_transacao || ''} ${l.descricao}`));
      caminho = ['fora', fatura ? 'cartao' : 'transf'];
    } else if (ehEmpresa(db, l)) caminho = ['fora', 'vw', l.tipo];
    else {
      const raiz = c && (cats.get(c.parent_id) || c);
      const categoria = [`c${raiz ? raiz.id : 0}`, `s${c && c.parent_id ? c.id : 0}`];
      caminho = l.tipo === 'entrada' ? ['entradas', ...categoria] : ['saidas', `p${l.pessoa_id || 0}`, ...categoria];
    }
    out.push({ l, mes, caminho, cartao });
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
    for (const it of its) valores[it.mes] += f(it.l);
    let filhos = montar(its, meses, nivel + 1, nomeDe, f);
    if (filhos.length === 1 && filhos[0].chave.endsWith('/s0')) filhos = []; // categoria sem subcategorias: não repete a linha
    return { chave: its[0].caminho.slice(0, nivel + 1).join('/'), nome: nomeDe(k), valores: meses.map((m) => valores[m]), filhos };
  });
  const ordem = (x) => { const k = x.chave.split('/').at(-1); return k.slice(1) === '0' ? 1 : 0; }; // "Sem ..." por último
  const soma = (x) => x.valores.reduce((a, v) => a + v, 0);
  return linhas.sort((a, b) => ordem(a) - ordem(b)
    || (a.chave.split('/').at(-1)[0] === 'p' ? +a.chave.split('/').at(-1).slice(1) - +b.chave.split('/').at(-1).slice(1) : soma(b) - soma(a)));
}

function calcular(db, hoje, base) {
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
  return { itens, meses, colunas, sal, antigas: todos.length - itens.length };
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

export function linhaDoTempo(db, hoje, base = 'compra') {
  const { itens, meses, colunas, sal, antigas } = calcular(db, hoje, base);
  const nomeDe = nomes(db);
  const col = (k) => colunas.map((c) => c[k]);
  const grupo = (k, f) => montar(itens.filter((it) => it.caminho[0] === k), meses, 1, nomeDe, f);
  const dentro = grupo('fora', sinal);
  const fixa = (chave, nome, k) => ({ chave, nome, valores: col(k), filhos: [] });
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
  const { itens, colunas } = calcular(db, hoje, base);
  const partes = chave.split('/');
  const lista = itens.filter((it) => it.mes === mes && partes.every((p, i) => it.caminho[i] === p)).map((it) => it.l)
    .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
  return { coluna: colunas.find((c) => c.mes === mes) || null, lancamentos: lista };
}
