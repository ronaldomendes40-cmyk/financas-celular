// Lista de lançamentos do mês, com filtro de pendentes e busca.
import { api } from '../api.js';
import { atualizarBadge } from '../app.js';
import { carregando, dataExtenso, erroBox, h, mesAtual, moeda, seletorMes, textoCompraFatura } from '../ui.js';
import { abrirEditor } from './editor.js';

const estado = { mes: mesAtual(), pendentes: false, busca: '', todosMeses: false };

export async function viewLancamentos(main, params) {
  if (params.has('mes')) estado.mes = params.get('mes');
  if (params.has('pendentes')) {
    estado.pendentes = params.get('pendentes') === '1';
    estado.todosMeses = !params.has('mes');  // vindo da importação: pendentes de todos os meses
  }

  const lista = h('div', {}, carregando());
  const carregar = async () => {
    try {
      const itens = await api('/api/lancamentos', {
        params: { mes: estado.todosMeses ? null : estado.mes, pendentes: estado.pendentes ? 'true' : null, busca: estado.busca },
      });
      lista.replaceChildren(renderLista(itens, carregar));
      atualizarBadge();
    } catch (e) { lista.replaceChildren(erroBox(e)); }
  };

  const filtros = h('div', { class: 'segmentado', role: 'group', 'aria-label': 'Filtro' },
    ...[['Todos', false], ['Pendentes', true]].map(([rot, val]) => h('button', {
      type: 'button', 'aria-pressed': String(estado.pendentes === val),
      onclick: () => { estado.pendentes = val; redesenhar(); },
    }, rot)),
    h('button', {
      type: 'button', 'aria-pressed': String(estado.todosMeses),
      onclick: () => { estado.todosMeses = !estado.todosMeses; redesenhar(); },
    }, 'Todos os meses'));

  let timer;
  const busca = h('input', {
    type: 'search', class: 'campo-input', placeholder: 'Buscar descrição…', value: estado.busca, 'aria-label': 'Buscar',
    oninput: (e) => { clearTimeout(timer); timer = setTimeout(() => { estado.busca = e.target.value; carregar(); }, 300); },
  });

  const redesenhar = () => { main.replaceChildren(); viewLancamentos(main, new URLSearchParams()); };
  main.append(
    estado.todosMeses ? h('p', { class: 'sec' }, 'Mostrando todos os meses') : seletorMes(estado.mes, (m) => { estado.mes = m; redesenhar(); }),
    filtros, busca, lista);
  await carregar();
}

function renderLista(itens, recarregar) {
  if (!itens.length) {
    return h('p', { class: 'vazio' }, estado.pendentes ? 'Nenhum lançamento pendente. 🎉' : 'Nenhum lançamento.');
  }
  const frag = h('div', {});
  let diaAtual = null;
  let ul;
  for (const l of itens) {
    if (l.data !== diaAtual) {
      diaAtual = l.data;
      ul = h('ul', { class: 'lista' });
      frag.append(h('h2', { class: 'dia-titulo' }, dataExtenso(l.data)), h('div', { class: 'card' }, ul));
    }
    const chips = l.pendente
      ? [h('span', { class: 'chip pendente' }, 'Pendente'), l.categoria ? h('span', { class: 'chip' }, l.categoria) : null]
      : [l.categoria && h('span', { class: 'chip' }, l.categoria), l.pessoa && h('span', { class: 'chip' }, l.pessoa)];
    ul.append(h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => abrirEditor(l, recarregar) },
      h('div', { class: 'cresce' },
        h('div', { class: 'desc' }, l.descricao),
        h('div', { class: 'pequeno' }, ...chips, l.tipo_transacao ? h('span', { class: 'sec' }, l.tipo_transacao) : null,
          l.origem === 'parcela' ? h('span', { class: 'sec' }, 'parcela criada pelo app') : null),
        textoCompraFatura(l) ? h('div', { class: 'pequeno sec' }, textoCompraFatura(l)) : null),
      h('span', { class: `num ${l.tipo === 'entrada' ? 'entrada-tx' : ''}` },
        `${l.tipo === 'entrada' ? '+' : '−'} ${moeda(l.valor_centavos)}`))));
  }
  frag.append(h('p', { class: 'sec pequeno centro' }, `${itens.length} lançamento(s)`));
  return frag;
}
