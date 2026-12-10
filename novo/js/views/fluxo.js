// Fluxo do dinheiro no mês: o saldo da conta corrente do começo ao fim do mês, em ordem, com os salários,
// para quem foi cada saída (cores), o momento em que o saldo ficou negativo e o que veio depois.
// Linguagem neutra: mostra o que aconteceu, sem apontar culpados.
import { api } from '../api.js';
import { linhaSaldo } from '../charts.js';
import { abrirSheet, carregando, dataBr, erroBox, h, mesAtual, mesNome, moeda, seletorMes } from '../ui.js';
import { abrirEditor } from './editor.js';

let mesSel = null;
const cls = (v) => (v < 0 ? 'neg' : 'pos');
const FIXAS = { salario: 'var(--ok)', entrada: 'var(--ok)', fatura: '#5b6472', transferencia: 'var(--neutro)', sem: 'var(--neutro)', previsto: 'var(--neutro)' };

export async function viewFluxo(main, params) {
  if (params && params.get('mes')) mesSel = params.get('mes');
  if (!mesSel) mesSel = mesAtual();
  const corpo = h('div', {}, carregando());
  const mudar = (m) => { mesSel = m; main.replaceChildren(); viewFluxo(main); };
  main.append(h('a', { class: 'btn link', href: '#/' }, '‹ Início'), seletorMes(mesSel, mudar), corpo);
  let f;
  try { f = await api('/api/fluxo', { params: { mes: mesSel } }); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
  const idsPessoas = [...new Set(f.grupos.map((g) => g.grupo).filter((g) => /^p\d+$/.test(g)).map((g) => Number(g.slice(1))))].sort((a, b) => a - b);
  const corDe = (g) => FIXAS[g] || (/^p\d+$/.test(g) ? `var(--series-${(idsPessoas.indexOf(Number(g.slice(1))) % 8) + 1})` : 'var(--neutro)');
  const doGrupo = (g) => f.pontos.filter((p) => p.grupo === g.grupo && p.valor < 0);
  corpo.replaceChildren(...[
    h('section', { class: 'card' },
      h('h2', {}, `Fluxo do dinheiro em ${mesNome(f.mes).split(' ')[0].toLowerCase()}`),
      f.saldo_conhecido ? null : h('p', { class: 'aviso pequeno' }, 'O app ainda não sabe o saldo da conta (importe o extrato em PDF ou informe na Previsão): a linha começa em R$ 0,00.'),
      linhaSaldo(f, corDe),
      h('div', { class: 'linha entre sec pequeno' }, h('span', {}, 'Linha cheia: o que já aconteceu'), h('span', {}, 'tracejada: o que ainda está previsto')),
      h('ul', { class: 'resumo-fluxo' },
        linha('Começou o mês com', f.saldo_inicio),
        linha('Entrou', f.entrou, '+'),
        linha('Saiu', -f.saiu),
        linha(f.mes < mesAtual() ? 'Terminou com' : 'Previsto para o fim do mês', f.saldo_fim, null, true),
        f.menor < 0 ? linha('Pior momento', f.menor) : null)),
    explicacao(f),
    f.grupos.length ? h('section', { class: 'card' }, h('h2', {}, 'Para quem foi o dinheiro que saiu'),
      h('p', { class: 'sec pequeno' }, 'Toque num nome para ver os lançamentos. "Todos" são despesas da casa, de todos. A fatura do cartão aparece inteira no dia do pagamento (as compras dela estão no Início, por pessoa).'),
      h('ul', { class: 'legenda' }, f.grupos.map((g) => {
        const cor = h('span', { class: 'cor', 'aria-hidden': 'true' });
        cor.style.background = corDe(g.grupo);
        return h('li', {}, h('button', { class: 'item-legenda', type: 'button', onclick: () => listar(g.nome, doGrupo(g)) },
          cor, h('span', { class: 'cresce' }, `${g.nome} (${g.quantos})`), h('b', { class: 'num' }, moeda(g.total))));
      }))) : null,
  ].filter(Boolean));
}

function linha(rotulo, v, sinal = null, forte = false) {
  return h('li', { class: 'linha entre' }, forte ? h('b', {}, rotulo) : h('span', {}, rotulo),
    h(forte ? 'b' : 'span', { class: `num ${cls(v)}` }, `${sinal && v > 0 ? '+' : ''}${moeda(v)}`));
}

function explicacao(f) {
  const itens = [];
  if (f.saldo_inicio < 0) {
    itens.push(h('p', {}, `O mês já começou com a conta negativa (${moeda(f.saldo_inicio)}), usando o limite do banco. `,
      'Limite não é dinheiro disponível: tudo que sai enquanto a conta está negativa aumenta o valor usado do limite (e os juros).'));
  }
  if (f.cruzou_zero !== null) {
    const p = f.pontos[f.cruzou_zero];
    itens.push(h('p', {}, `Em ${dataBr(p.data)}, o saldo passou de ${moeda(p.saldo_antes)} para `,
      h('b', { class: 'neg' }, moeda(p.saldo_depois)), ` com "${p.descricao}" (${moeda(-p.valor)}${p.grupo_nome ? `, ${p.grupo_nome}` : ''})${p.previsto ? ', que ainda está previsto' : ''}.`));
    if (f.pioraram.length) {
      itens.push(h('p', {}, `Depois disso, mais ${f.pioraram.length} saída(s) somaram ${moeda(f.deficit_depois)} enquanto a conta estava negativa:`),
        h('ul', { class: 'lista' }, f.pioraram.slice(0, 8).map((i) => itemPonto(f.pontos[i]))),
        f.pioraram.length > 8 ? h('p', { class: 'sec pequeno' }, `e mais ${f.pioraram.length - 8}.`) : null);
    }
  } else if (f.saldo_inicio >= 0 && f.menor >= 0 && f.pontos.length) {
    itens.push(h('p', { class: 'pos' }, 'O saldo ficou positivo o mês todo.'));
  }
  const sal = f.pontos.filter((p) => p.grupo === 'salario');
  if (sal.length) itens.push(h('p', { class: 'sec pequeno' }, `Salários: ${sal.map((p) => `${dataBr(p.data)} ${moeda(p.valor)}${p.previsto ? ' (estimado)' : ''}`).join(' · ')}.`));
  if (!itens.length) return null;
  return h('section', { class: 'card' }, h('h2', {}, 'O que aconteceu com o saldo'), ...itens.filter(Boolean),
    h('p', { class: 'sec pequeno' }, 'A ordem é a das datas do extrato. Isso mostra quando o dinheiro acabou, não quem "causou": todas as despesas do mês somam para o resultado.'));
}

function itemPonto(p) {
  const conteudo = [h('div', { class: 'cresce' }, h('div', { class: 'desc' }, p.descricao),
    h('div', { class: 'sec pequeno' }, [dataBr(p.data), p.grupo_nome, p.previsto ? 'previsto' : null].filter(Boolean).join(' · '))),
  h('div', { class: 'direita' }, h('div', { class: 'num' }, moeda(p.valor)), h('div', { class: `pequeno num ${cls(p.saldo_depois)}` }, `saldo ${moeda(p.saldo_depois)}`))];
  if (!p.lancamento_id) return h('li', { class: 'linha item' }, ...conteudo);
  return h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => abrirLancamento(p.lancamento_id) }, ...conteudo));
}

async function abrirLancamento(id) {
  const ls = await api('/api/lancamentos', { params: { limite: 2000 } });
  const l = ls.find((x) => x.id === id);
  if (l) abrirEditor(l, () => {});
}

function listar(titulo, pontos) {
  const total = pontos.reduce((a, p) => a - p.valor, 0);
  abrirSheet(`${titulo}: ${moeda(total)}`, h('ul', { class: 'lista' }, pontos.map(itemPonto)));
}
