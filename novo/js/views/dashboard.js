// Início: situação de hoje (saldo, cartões, previsão), resultado do mês (entrou x saiu), últimos 6 meses,
// gasto por pessoa, por tipo de consumo, entradas por tipo e gastos por dia. Tudo clicável.
import { api } from '../api.js';
import { barrasPorDia, barrasRanking, colunasMeses } from '../charts.js';
import { abrirSheet, carregando, dataBr, erroBox, h, mesAtual, mesNome, moeda, seletorMes } from '../ui.js';
import { abrirEditor } from './editor.js';
import { cardInstalar } from '../instalar.js';

let mesSel = mesAtual();
const nomeMes = (mes) => mesNome(mes).split(' ')[0].toLowerCase();

export async function viewDashboard(main) {
  const corpo = h('div', {}, carregando());
  const mudarMes = (m) => { mesSel = m; main.replaceChildren(); viewDashboard(main); };
  const desenhar = async () => {
    corpo.replaceChildren(carregando());
    let d, p = null, ind = null, f = null;
    try {
      [d, p, ind, f] = await Promise.all([
        api('/api/dashboard', { params: { mes: mesSel } }),
        mesSel === mesAtual() ? api('/api/previsao').catch(() => null) : null,
        api('/api/indicadores', { params: { mes: mesSel } }).catch(() => null),
        mesSel === mesAtual() ? api('/api/faturas', { params: { meses: 6 } }).catch(() => null) : null,
      ]);
    } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const hoje = mesSel === mesAtual() ? new Date().getDate() : null;
    corpo.replaceChildren(...[
      cardInstalar(),
      ind ? atalhos(ind) : null,
      p ? situacaoHoje(p) : null,
      f ? faturasCartoes(f) : null,
      resultadoDoMes(d),
      h('section', { class: 'card' }, h('h2', {}, 'Gastos dos últimos 6 meses'),
        colunasMeses(d.historico, { selecionado: mesSel, aoClicar: (m) => { if (m !== mesSel) mudarMes(m); } }),
        h('p', { class: 'sec pequeno' }, 'Aqui contam os gastos por data da compra (cartão incluído), sem pagamento de fatura.')),
      h('section', { class: 'card' }, h('h2', {}, 'Quanto cada um gastou'),
        caixaEmpresa(d.vw, desenhar),
        barrasRanking(d.por_pessoa, { vazio: 'Sem gastos neste mês.', aoClicar: (f) => detalhe(f, 'pessoa', desenhar) })),
      h('section', { class: 'card' }, h('h2', {}, 'Com o que foi gasto'),
        barrasRanking(d.por_categoria, { vazio: 'Sem gastos neste mês.', aoClicar: (f) => detalhe(f, 'categoria', desenhar) })),
      h('section', { class: 'card' }, h('h2', {}, 'De onde veio o dinheiro'),
        barrasRanking(d.por_categoria_entrada, { vazio: 'Nenhuma entrada neste mês.', aoClicar: (f) => detalhe(f, 'categoria', desenhar, 'entrada') }),
        d.transferencias_entrada ? h('p', { class: 'sec pequeno' },
          `Também entrou ${moeda(d.transferencias_entrada)} de transferências suas (outra conta, poupança, resgate). `,
          'Esse valor não é somado nas entradas.') : null),
      h('section', { class: 'card' }, h('h2', {}, 'Gastos por dia do mês'),
        barrasPorDia(d.por_dia, { hoje, aoClicar: (dia) => detalhe({ nome: `Dia ${dia.dia}`, dia: dia.dia }, 'dia', desenhar) })),
      h('p', { class: 'sec pequeno centro' },
        'Compras no cartão contam na data da compra. Transferências entre contas, pagamento de fatura e o dinheiro da Volkswagen ',
        '(reembolsável) não contam como gasto nem como entrada da família.'),
    ].filter(Boolean));
  };
  main.append(seletorMes(mesSel, mudarMes), corpo);
  await desenhar();
}

/** Faturas dos cartões dos próximos meses (total de cada mês, com as parcelas); detalhe em #/faturas. */
function faturasCartoes(f) {
  const meses = f.filter((m) => m.cartoes.length).slice(0, 4);
  if (!meses.length) return null;
  return h('section', { class: 'card situacao' }, h('h2', {}, 'Faturas dos cartões'),
    h('ul', { class: 'lista' }, meses.map((m) => h('li', {}, h('a', { class: 'linha entre', href: `#/faturas?mes=${m.mes}` },
      h('span', { class: 'cresce' }, `Fatura de ${nomeMes(m.mes)}`,
        h('span', { class: 'sec pequeno bloco-sub' }, m.cartoes.map((c) => c.cartao).join(' + '))),
      h('b', { class: 'num' }, moeda(m.total)))))),
    h('button', { class: 'btn bloco', type: 'button', onclick: () => { location.hash = '#/faturas'; } }, 'Ver faturas e datas das compras ›'));
}

/** Saldo de hoje, cartões a pagar e como termina este mês e o próximo (detalhe em #/previsao). */
function situacaoHoje(p) {
  const verPrevisao = h('button', { class: 'btn bloco', type: 'button', onclick: () => { location.hash = '#/previsao'; } },
    p.conhecido ? 'Ver previsão mês a mês ›' : 'Abrir previsão ›');
  if (!p.conhecido) {
    return h('section', { class: 'card situacao' }, h('h2', {}, 'Sua situação hoje'),
      h('p', { class: 'sec' }, 'Importe o extrato da conta corrente (PDF do Itaú) para o app saber o seu saldo e prever os próximos meses. ',
        'Ou informe o saldo na tela de previsão.'), verPrevisao);
  }
  const cls = (v) => (v < 0 ? 'neg' : 'pos');
  const linha = (rotulo, sub, valor, classe = '') => h('li', { class: 'linha entre' },
    h('span', { class: 'cresce' }, rotulo, sub ? h('span', { class: 'sec pequeno bloco-sub' }, sub) : null),
    h('b', { class: `num ${classe}` }, valor));
  const aPagar = p.cartoes.reduce((a, c) => a + c.a_pagar, 0);
  const [m0, m1] = p.meses;
  // previsão com o gasto médio da conta (o mais provável); sem histórico, só o que já é conhecido
  const fim = (m) => (m.fim_com_media ?? m.fim);
  const sub = p.media_gastos_conta ? `com o gasto médio de ${moeda(p.media_gastos_conta)}/mês` : 'só o que já é conhecido';
  return h('section', { class: 'card situacao' }, h('h2', {}, 'Sua situação hoje'),
    h('ul', { class: 'lista' },
      linha('Conta corrente', `saldo em ${dataBr(p.base)}${p.saldo_total < 0 ? ' · usando o limite da conta' : ''}`,
        moeda(p.saldo_total), cls(p.saldo_total)),
      p.cartoes.length ? linha('Cartões a pagar', aPagar ? 'faturas informadas' : 'informe a fatura em aberto na previsão', moeda(aPagar)) : null,
      linha(`Previsto no fim de ${nomeMes(m0.mes)}`, sub, moeda(fim(m0)), cls(fim(m0))),
      m1 ? linha(`Previsto no fim de ${nomeMes(m1.mes)}`, sub, moeda(fim(m1)), cls(fim(m1))) : null),
    verPrevisao);
}

/**
 * Conta corrente mês a mês, como um extrato resumido: começou + entrou (salário) - saiu (faturas e contas) =
 * terminou. Meses passados (do extrato), o mês de hoje (até agora + o que ainda vai acontecer) e os próximos
 * (previsão com o gasto médio). O que termina um mês é o que começa o seguinte: é assim que o negativo se acumula.
 */
// Desligado a pedido do usuário (12/12/2026: "está ficando muito poluído"); para voltar, chamar no Início.
// eslint-disable-next-line no-unused-vars
function contaMesAMes(historico, p) {
  const atual = p && p.conhecido ? p.meses[0] : null;
  const passados = historico.filter((m) => (!atual || m.mes < atual.mes)
    && (m.conta.saldo_fim !== null || m.conta.entrou || m.conta.saiu));
  const blocos = passados.map(blocoPassado);
  if (atual) {
    const h0 = historico.find((m) => m.mes === atual.mes);
    blocos.push(blocoAtual(h0 ? h0.conta : null, atual, p));
    for (const m of p.meses.slice(1)) if (m.fim_com_media !== null) blocos.push(blocoFuturo(m));
  }
  if (!blocos.length) {
    return h('section', { class: 'card' }, h('h2', {}, 'Conta corrente mês a mês'),
      h('p', { class: 'sec' }, 'Importe os extratos da conta corrente (PDF) para ver, mês a mês, quanto entrou, quanto saiu e como o saldo terminou.'));
  }
  return h('section', { class: 'card' }, h('h2', {}, 'Conta corrente mês a mês'),
    h('p', { class: 'sec pequeno' }, 'Começou + entrou − saiu = terminou. O que um mês termina é o que o próximo começa: ',
      'quando sai mais do que entra, o negativo passa para o mês seguinte e vai se acumulando.'),
    ...blocos);
}

const sinalCls = (v) => (v === null || v === undefined ? '' : v < 0 ? 'neg' : 'pos');
function linhaConta(rotulo, valor, { sub = null, forte = false, cor = false } = {}) {
  return h('div', { class: `lc${forte ? ' forte' : ''}` },
    h('span', { class: 'cresce' }, rotulo, sub ? h('span', { class: 'sec pequeno bloco-sub' }, sub) : null),
    h('b', { class: `num ${cor ? sinalCls(valor) : ''}` }, valor === null || valor === undefined ? '—' : moeda(valor)));
}
function cabecalho(mes, etiqueta) {
  return h('div', { class: 'linha entre' }, h('h3', {}, mesNome(mes)), h('span', { class: 'etiqueta' }, etiqueta));
}
const outras = (total, parte) => (total - parte > 0 ? ` · outras ${moeda(total - parte)}` : '');

function blocoPassado(m) {
  const c = m.conta;
  const mudou = c.saldo_inicio !== null && c.saldo_fim !== null ? c.saldo_fim - c.saldo_inicio : null;
  return h('div', { class: 'mes-conta' },
    cabecalho(m.mes, c.completo ? 'fechado' : 'extrato parcial'),
    linhaConta('Começou com', c.saldo_inicio, { cor: true }),
    linhaConta('+ Entrou', c.entrou, { sub: `salário ${moeda(c.salario)}${outras(c.entrou, c.salario)}` }),
    linhaConta('− Saiu', c.saiu, { sub: `faturas do cartão ${moeda(c.faturas)}${c.saiu - c.faturas > 0 ? ` · contas, PIX e débitos ${moeda(c.saiu - c.faturas)}` : ''}` }),
    linhaConta('= Terminou com', c.saldo_fim, { forte: true, cor: true }),
    h('p', { class: 'pequeno' },
      mudou !== null ? h('span', { class: sinalCls(mudou) }, mudou >= 0 ? `Sobrou ${moeda(mudou)} no mês` : `Faltou ${moeda(-mudou)} no mês`) : null,
      c.menor_saldo !== null ? h('span', { class: 'sec' }, `${mudou !== null ? ' · ' : ''}pior momento ${moeda(c.menor_saldo)}`) : null,
      c.completo ? null : h('span', { class: 'sec' }, ' · o extrato começa no meio deste mês')));
}

function blocoAtual(c, m, p) {
  // movimentos entre o último extrato importado e o saldo de hoje (ainda não importados)
  const falta = c && c.saldo_inicio !== null ? p.saldo_total - (c.saldo_inicio + c.entrou - c.saiu) : 0;
  return h('div', { class: 'mes-conta atual' },
    cabecalho(m.mes, 'este mês'),
    linhaConta('Começou com', c ? c.saldo_inicio : null, { cor: true }),
    c ? linhaConta('+ Entrou até agora', c.entrou, { sub: `salário ${moeda(c.salario)}${outras(c.entrou, c.salario)}` }) : null,
    c ? linhaConta('− Saiu até agora', c.saiu, { sub: c.faturas ? `faturas do cartão ${moeda(c.faturas)}` : null }) : null,
    linhaConta(`Saldo hoje (${dataBr(p.base)})`, p.saldo_total, { forte: true, cor: true }),
    Math.abs(falta) >= 100 ? h('p', { class: 'sec pequeno' },
      `Inclui ${moeda(Math.abs(falta))} que ${falta < 0 ? 'saíram' : 'entraram'} depois do último extrato importado. Importe o extrato mais novo para ver o detalhe.`) : null,
    linhaConta('+ Ainda vai entrar', m.entradas, { sub: m.salario ? `salário ${moeda(m.salario)}${outras(m.entradas, m.salario)}` : null }),
    linhaConta('− Ainda vai sair (estimado)', m.gasto_estimado, { sub: 'pelo gasto médio da conta, com as faturas' }),
    linhaConta('= Deve terminar com', m.fim_com_media, { forte: true, cor: true }));
}

function blocoFuturo(m) {
  const mudou = m.fim_com_media - m.inicio_com_media;
  return h('div', { class: 'mes-conta futuro' },
    cabecalho(m.mes, 'previsão'),
    linhaConta('Começa com', m.inicio_com_media, { cor: true }),
    linhaConta('+ Vai entrar', m.entradas, { sub: m.salario ? `salário ${moeda(m.salario)}${outras(m.entradas, m.salario)}` : null }),
    linhaConta('− Vai sair (estimado)', m.gasto_estimado, {
      sub: m.saidas >= m.gasto_estimado ? 'faturas e contas já previstas'
        : m.saidas ? `gasto médio da conta, com as faturas (já previsto: ${moeda(m.saidas)})` : 'gasto médio da conta, com as faturas',
    }),
    linhaConta('= Deve terminar com', m.fim_com_media, { forte: true, cor: true }),
    h('p', { class: `pequeno ${sinalCls(mudou)}` }, mudou >= 0 ? `Deve sobrar ${moeda(mudou)} no mês` : `Deve faltar ${moeda(-mudou)} no mês`));
}

/**
 * Dinheiro da Volkswagen (reembolsável): entra e sai pela conta, mas é da empresa. Aparece aqui, separado, e não
 * entra no salário, nas entradas, nos gastos nem nos gráficos da família.
 */
function caixaEmpresa(vw, redesenhar) {
  if (!vw || (!vw.entrou && !vw.saiu && !vw.acumulado)) return null;
  const linha = (rotulo, valor, tipo) => h('li', {}, h('button', {
    class: 'item linha entre', type: 'button',
    onclick: () => detalhe({ nome: rotulo, empresa: true }, 'empresa', redesenhar, tipo),
  }, h('span', { class: 'cresce' }, rotulo), h('b', { class: 'num' }, moeda(valor))));
  const dif = vw.diferenca;
  const textoDif = !vw.entrou && !vw.saiu ? null
    : dif === 0 ? 'Entrou e saiu o mesmo valor: a conta fechou.'
      : dif > 0 ? `Sobrou ${moeda(dif)} do dinheiro da VW neste mês (ainda vai ser usado ou devolvido).`
        : `Você usou ${moeda(-dif)} a mais do que a VW mandou neste mês (a receber de reembolso).`;
  const acum = vw.acumulado;
  return h('div', { class: 'caixa-empresa' },
    h('h3', {}, 'Volkswagen (reembolsável)'),
    h('ul', { class: 'lista' },
      linha('Recebido da VW', vw.entrou, 'entrada'),
      linha('Gasto a serviço da VW', vw.saiu, 'saida')),
    textoDif ? h('p', { class: 'pequeno' }, textoDif) : null,
    acum ? h('p', { class: 'sec pequeno' }, acum > 0
      ? `Somando todos os meses até aqui: sobra ${moeda(acum)} de dinheiro da VW na conta.`
      : `Somando todos os meses até aqui: a VW ainda deve ${moeda(-acum)} de reembolso.`) : null,
    h('p', { class: 'sec pequeno' }, 'É dinheiro da empresa: fica fora do salário e das contas da família. ',
      'Gasto de trabalho: escolha a pessoa "VW".'));
}

function resultadoDoMes(d) {
  const sobra = d.entradas - d.saidas;
  const maior = Math.max(d.entradas, d.saidas, 1);
  const barra = (v, cor) => { const t = h('span'); t.style.width = `${(v / maior) * 100}%`; t.style.background = cor; return h('span', { class: 'trilho' }, t); };
  return h('section', { class: 'card resultado' },
    h('h2', {}, `Resultado de ${nomeMes(d.mes)}`),
    !d.entradas && !d.saidas ? h('div', { class: 'valor-grande num' }, moeda(0))
      : h('div', { class: `valor-grande num ${sobra >= 0 ? 'pos' : 'neg'}` }, `${sobra >= 0 ? 'Sobrou' : 'Faltou'} ${moeda(Math.abs(sobra))}`),
    h('p', { class: 'sec' }, !d.entradas && !d.saidas ? 'Nenhum lançamento neste mês ainda.'
      : sobra >= 0 ? 'Entrou mais dinheiro do que saiu.' : `Você gastou ${moeda(-sobra)} a mais do que entrou.`),
    h('div', { class: 'comparacao' },
      h('span', {}, 'Entrou'), barra(d.entradas, 'var(--series-1)'), h('b', { class: 'num' }, moeda(d.entradas)),
      h('span', {}, 'Saiu'), barra(d.saidas, 'var(--series-2)'), h('b', { class: 'num' }, moeda(d.saidas))),
    h('p', { class: 'sec pequeno' }, `Salário ${moeda(d.salario)} · outras entradas ${moeda(d.entradas - d.salario)}`),
    h('p', { class: 'sec pequeno' }, 'Este é só o resultado do mês (entrou menos saiu; compras do cartão na data da compra). ',
      'O saldo da conta, com o que vem dos meses anteriores, está na Previsão.'),
    d.pendentes ? h('button', { class: 'aviso-pend', type: 'button', onclick: () => { location.hash = `#/lancamentos?pendentes=1&mes=${d.mes}`; } },
      `${d.pendentes} lançamento(s) sem categoria ou pessoa. Toque para classificar: os números ficam mais certos.`) : null);
}

async function detalhe(fatia, tipo, redesenhar, sentido = 'saida') {
  const ids = fatia.outros ? fatia.outros : [fatia];
  const params = { mes: mesSel, ...(sentido === 'entrada' ? { tipo: 'entrada' } : {}), ...(tipo === 'empresa' ? { empresa: 'true' } : {}) };
  // "Outros" agrega várias linhas: busca cada uma e junta
  const respostas = await Promise.all(ids.map((f) => api('/api/dashboard/detalhe', {
    params: tipo === 'empresa' ? params
      : { ...params, [tipo === 'pessoa' ? 'pessoa_id' : tipo === 'categoria' ? 'categoria_id' : 'dia']: tipo === 'dia' ? f.dia : f.id },
  })));
  const quebra = respostas.flatMap((r) => r.quebra);
  const lancs = respostas.flatMap((r) => r.lancamentos).sort((a, b) => b.data.localeCompare(a.data));
  const total = respostas.reduce((a, r) => a + r.total, 0);

  const tituloQuebra = tipo === 'categoria' ? 'Subcategorias' : sentido === 'entrada' ? 'Por tipo' : 'Com o que foi gasto';
  const reabrir = () => { redesenhar(); };
  abrirSheet(`${fatia.nome} — ${mesNome(mesSel)}`, h('div', {},
    h('p', {}, h('strong', { class: 'num' }, moeda(total)), h('span', { class: 'sec' }, ` em ${lancs.length} lançamento(s)`)),
    quebra.length > 1 || tipo !== 'dia' ? h('div', {},
      h('h3', { class: 'sec' }, tituloQuebra),
      h('ul', { class: 'lista' }, quebra.map((q) => h('li', { class: 'linha entre item' },
        h('span', { class: 'cresce' }, q.nome),
        h('span', { class: 'num' }, moeda(q.total)),
        h('span', { class: 'sec pequeno num' }, `${total ? Math.round((q.total / total) * 100) : 0}%`))))) : null,
    h('h3', { class: 'sec' }, 'Lançamentos'),
    h('ul', { class: 'lista' }, lancs.map((l) => h('li', {}, h('button', {
      class: 'item', type: 'button', onclick: () => abrirEditor(l, reabrir),
    },
    h('div', { class: 'cresce' },
      h('div', { class: 'desc' }, l.descricao),
      h('div', { class: 'sec pequeno' }, [dataBr(l.data), l.categoria, l.pessoa].filter(Boolean).join(' · '))),
    h('span', { class: 'num' }, moeda(l.valor_centavos))))))));
}

/** App novo: atalhos para Fluxo do dinheiro, A identificar e a visão de cada pessoa, e indicadores do mês. */
function atalhos(ind) {
  const nm = nomeMes(ind.mes);
  return h('section', { class: 'card atalhos' },
    h('div', { class: 'grade-atalhos' },
      h('a', { class: 'atalho', href: `#/fluxo?mes=${ind.mes}` }, h('b', {}, 'Fluxo do dinheiro'), h('span', { class: 'sec pequeno' }, `o saldo da conta dia a dia em ${nm}`)),
      h('a', { class: `atalho${ind.a_identificar ? ' alerta' : ''}`, href: '#/identificar' }, h('b', {}, `A identificar (${ind.a_identificar})`),
        h('span', { class: 'sec pequeno' }, ind.a_identificar ? 'para quem foi, categoria, motivo' : 'tudo identificado'))),
    ind.pessoas.length ? h('div', { class: 'chips-pessoas' }, h('span', { class: 'sec pequeno' }, 'Ver por pessoa:'),
      ind.pessoas.map((x) => h('a', { class: 'chip-pessoa', href: `#/pessoa?id=${x.id}&mes=${ind.mes}` }, x.nome))) : null,
    h('ul', { class: 'indicadores' },
      h('li', { class: 'linha entre' }, h('span', {}, `Juros, IOF e tarifas em ${nm}`), h('b', { class: `num${ind.encargos ? ' neg' : ''}` }, moeda(ind.encargos))),
      h('li', { class: 'linha entre' }, h('span', {}, `Parcelas do cartão que ainda vão vir (${ind.parcelas_futuras_qtd})`), h('b', { class: 'num' }, moeda(ind.parcelas_futuras))),
      ind.sem_quem_comprou ? h('li', { class: 'linha entre' }, h('span', {}, 'Gastos sem "quem comprou" (opcional)'), h('b', { class: 'num' }, String(ind.sem_quem_comprou))) : null));
}
