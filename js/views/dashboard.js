// Início: situação de hoje (saldo, cartões, previsão), resultado do mês (entrou x saiu), últimos 6 meses,
// gasto por pessoa, por tipo de consumo, entradas por tipo e gastos por dia. Tudo clicável.
import { api } from '../api.js';
import { barrasPorDia, barrasRanking, colunasMeses } from '../charts.js';
import { abrirSheet, carregando, dataBr, erroBox, h, mesAtual, mesNome, moeda, seletorMes } from '../ui.js';
import { abrirEditor } from './editor.js';

let mesSel = mesAtual();
const nomeMes = (mes) => mesNome(mes).split(' ')[0].toLowerCase();

export async function viewDashboard(main) {
  const corpo = h('div', {}, carregando());
  const mudarMes = (m) => { mesSel = m; main.replaceChildren(); viewDashboard(main); };
  const desenhar = async () => {
    corpo.replaceChildren(carregando());
    let d, p = null;
    try {
      [d, p] = await Promise.all([
        api('/api/dashboard', { params: { mes: mesSel } }),
        mesSel === mesAtual() ? api('/api/previsao').catch(() => null) : null,
      ]);
    } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const hoje = mesSel === mesAtual() ? new Date().getDate() : null;
    corpo.replaceChildren(...[
      p ? situacaoHoje(p) : null,
      resultadoDoMes(d),
      h('section', { class: 'card' }, h('h2', {}, 'Últimos 6 meses'),
        colunasMeses(d.historico, { selecionado: mesSel, aoClicar: (m) => { if (m !== mesSel) mudarMes(m); } })),
      h('section', { class: 'card' }, h('h2', {}, 'Quanto cada um gastou'),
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
        'Compras no cartão contam na data da compra. Transferências entre contas e pagamento de fatura não contam como gasto nem como entrada.'),
    ].filter(Boolean));
  };
  main.append(seletorMes(mesSel, mudarMes), corpo);
  await desenhar();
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
  return h('section', { class: 'card situacao' }, h('h2', {}, 'Sua situação hoje'),
    h('ul', { class: 'lista' },
      linha('Conta corrente', `saldo em ${dataBr(p.base)}${p.saldo_total < 0 ? ' · usando o limite da conta' : ''}`,
        moeda(p.saldo_total), cls(p.saldo_total)),
      p.cartoes.length ? linha('Cartões a pagar', aPagar ? 'faturas informadas' : 'informe a fatura em aberto na previsão', moeda(aPagar)) : null,
      linha(`Previsto no fim de ${nomeMes(m0.mes)}`, null, moeda(m0.fim), cls(m0.fim)),
      m1 ? linha(`Previsto no fim de ${nomeMes(m1.mes)}`, null, moeda(m1.fim), cls(m1.fim)) : null),
    verPrevisao);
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
    d.pendentes ? h('button', { class: 'aviso-pend', type: 'button', onclick: () => { location.hash = `#/lancamentos?pendentes=1&mes=${d.mes}`; } },
      `${d.pendentes} lançamento(s) sem categoria ou pessoa. Toque para classificar: os números ficam mais certos.`) : null);
}

async function detalhe(fatia, tipo, redesenhar, sentido = 'saida') {
  const ids = fatia.outros ? fatia.outros : [fatia];
  const params = { mes: mesSel, ...(sentido === 'entrada' ? { tipo: 'entrada' } : {}) };
  // "Outros" agrega várias linhas: busca cada uma e junta
  const respostas = await Promise.all(ids.map((f) => api('/api/dashboard/detalhe', {
    params: { ...params, [tipo === 'pessoa' ? 'pessoa_id' : tipo === 'categoria' ? 'categoria_id' : 'dia']: tipo === 'dia' ? f.dia : f.id },
  })));
  const quebra = respostas.flatMap((r) => r.quebra);
  const lancs = respostas.flatMap((r) => r.lancamentos).sort((a, b) => b.data.localeCompare(a.data));
  const total = respostas.reduce((a, r) => a + r.total, 0);

  const tituloQuebra = tipo === 'categoria' ? 'Subcategorias' : 'Com o que foi gasto';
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
