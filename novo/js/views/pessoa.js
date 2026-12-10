// Visão de uma pessoa: o que foi gasto PARA ela (beneficiária) no mês, por categoria, nos últimos 6 meses,
// parcelas que ainda vão vir, compras que ela fez para outros e quanto isso é da renda da família.
import { api } from '../api.js';
import { barrasRanking } from '../charts.js';
import { carregando, dataBr, erroBox, h, mesAtual, mesNome, moeda, moedaCurta, seletorMes } from '../ui.js';
import { abrirEditor } from './editor.js';

let mesSel = null;

export async function viewPessoa(main, params) {
  const id = Number(params && params.get('id'));
  if (params && params.get('mes')) mesSel = params.get('mes');
  if (!mesSel) mesSel = mesAtual();
  const corpo = h('div', {}, carregando());
  const mudar = (m) => { mesSel = m; main.replaceChildren(); viewPessoa(main, new URLSearchParams(`id=${id}`)); };
  let pessoas;
  try { pessoas = (await api('/api/pessoas')).filter((p) => p.ativo !== false && p.tipo !== 'empresa'); } catch (e) { main.append(erroBox(e)); return; }
  const chips = h('div', { class: 'chips-pessoas' }, pessoas.map((p) => h('a', {
    class: `chip-pessoa${p.id === id ? ' ativo' : ''}`, href: `#/pessoa?id=${p.id}&mes=${mesSel}`,
    'aria-current': p.id === id ? 'page' : null,
  }, p.nome)));
  main.append(h('a', { class: 'btn link', href: '#/' }, '‹ Início'), chips, seletorMes(mesSel, mudar), corpo);
  if (!id) { corpo.replaceChildren(h('p', { class: 'vazio' }, 'Escolha uma pessoa.')); return; }
  const desenhar = async () => {
    let r;
    try { r = await api(`/api/pessoas/${id}/resumo`, { params: { mes: mesSel } }); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const ehTodos = r.pessoa.tipo === 'todos';
    const nomeMes = mesNome(r.mes).split(' ')[0].toLowerCase();
    corpo.replaceChildren(...[
      h('section', { class: 'card' },
        h('h2', {}, ehTodos ? `Despesas da casa (Todos) em ${nomeMes}` : `Gastos para ${r.pessoa.nome} em ${nomeMes}`),
        h('p', { class: 'grande num' }, moeda(r.total)),
        r.percentual_renda !== null
          ? h('p', { class: 'sec' }, `${String(r.percentual_renda).replace('.', ',')}% da renda da família no mês (${moeda(r.renda_familia)}).`)
          : h('p', { class: 'sec pequeno' }, 'Ainda não há renda lançada neste mês para comparar.'),
        ehTodos ? h('p', { class: 'sec pequeno' }, '"Todos" são despesas de todos da casa (mercado, contas, juros...). Elas não entram no total de nenhuma pessoa.')
          : (r.compartilhadas ? h('p', { class: 'sec pequeno' }, `Fora isso, a casa teve ${moeda(r.compartilhadas)} de despesas de todos (${r.compartilhadas_nome}), que não estão neste total.`) : null),
        r.fez_para_outros ? h('p', { class: 'sec pequeno' }, `${r.pessoa.nome} também comprou ${moeda(r.fez_para_outros)} para outras pessoas (${r.fez_para_outros_qtd} lançamento(s)). Isso conta para quem recebeu.`) : null),
      h('section', { class: 'card' }, h('h2', {}, 'Com o que foi'),
        barrasRanking(r.por_categoria, { vazio: 'Nada neste mês.' })),
      h('section', { class: 'card' }, h('h2', {}, 'Últimos 6 meses'),
        evolucao(r.evolucao, mudar)),
      r.parcelamentos.length ? h('section', { class: 'card' }, h('h2', {}, `Parcelas que ainda vão vir: ${moeda(r.parcelas_futuras)}`),
        h('ul', { class: 'lista' }, r.parcelamentos.map((c) => h('li', { class: 'linha entre item' },
          h('div', { class: 'cresce' }, h('div', { class: 'desc' }, c.descricao), h('div', { class: 'sec pequeno' }, `${c.restantes} parcela(s), até ${dataBr(c.ate)}`)),
          h('b', { class: 'num' }, moeda(c.total)))))) : null,
      h('section', { class: 'card' }, h('h2', {}, `Lançamentos (${r.lancamentos.length})`),
        r.lancamentos.length ? h('ul', { class: 'lista' }, r.lancamentos.map((l) => h('li', {},
          h('button', { class: 'item', type: 'button', onclick: () => abrirEditor(l, desenhar) },
            h('div', { class: 'cresce' }, h('div', { class: 'desc' }, l.descricao),
              h('div', { class: 'sec pequeno' }, [dataBr(l.data), l.categoria, l.responsavel && l.responsavel !== r.pessoa.nome ? `comprado por ${l.responsavel}` : null].filter(Boolean).join(' · '))),
            h('div', { class: 'num' }, moeda(l.valor_centavos)))))) : h('p', { class: 'vazio' }, 'Nenhum gasto neste mês.')),
    ].filter(Boolean));
  };
  await desenhar();
}

// Barras horizontais simples, uma por mês (toque troca o mês).
function evolucao(meses, mudar) {
  const max = Math.max(...meses.map((m) => m.total), 1);
  return h('ul', { class: 'evolucao' }, meses.map((m) => {
    const barra = h('span', { class: 'barra-mes' });
    barra.style.width = `${m.total ? Math.max((m.total / max) * 100, 2) : 0}%`;
    return h('li', {}, h('button', { class: `item-legenda${m.mes === mesSel ? ' sel' : ''}`, type: 'button', onclick: () => { if (m.mes !== mesSel) mudar(m.mes); } },
      h('span', { class: 'mes-curto' }, mesNome(m.mes).slice(0, 3).toLowerCase()),
      h('span', { class: 'cresce trilho' }, barra),
      h('span', { class: 'num' }, m.total ? moedaCurta(m.total) : '—')));
  }));
}
