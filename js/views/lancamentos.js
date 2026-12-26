// Lista de lançamentos do mês, com filtro de pendentes e busca.
import { api } from '../api.js';
import { atualizarBadge } from '../app.js';
import { SEMELHANCA_MINIMA } from '../core/sugestoes.js';
import { abrirSheet, carregando, dataBr, dataExtenso, erroBox, fecharSheet, h, juntar, mesAtual, moeda, seletorMes, textoCompraFatura, toast } from '../ui.js';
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
  const comSugestao = itens.filter((l) => l.pendente && l.sugestao);
  if (comSugestao.length) {
    frag.append(h('div', { class: 'card sugestao-box' },
      h('strong', {}, `✨ ${comSugestao.length} pendente(s) já têm sugestão pelo que você classificou antes`),
      h('p', { class: 'pequeno sec' }, `Descrição pelo menos ${Math.round(SEMELHANCA_MINIMA * 100)}% igual (o valor pode variar). Confira a lista e confirme de uma vez, ou toque em cada um.`),
      h('button', { class: 'btn primario bloco', type: 'button', onclick: () => revisarSugestoes(comSugestao, recarregar) },
        'Revisar e confirmar')));
  }
  let diaAtual = null;
  let ul;
  for (const l of itens) {
    if (l.data !== diaAtual) {
      diaAtual = l.data;
      ul = h('ul', { class: 'lista' });
      frag.append(h('h2', { class: 'dia-titulo' }, dataExtenso(l.data)), h('div', { class: 'card' }, ul));
    }
    const sug = l.pendente && l.sugestao;
    const chips = sug
      ? [h('span', { class: 'chip sugerido' }, 'Sugerido')]
      : l.pendente
      ? [h('span', { class: 'chip pendente' }, 'Pendente'), l.categoria ? h('span', { class: 'chip' }, l.categoria) : null]
      : [l.categoria && h('span', { class: 'chip' }, l.categoria), l.pessoa && h('span', { class: 'chip' }, l.pessoa)];
    const detalhes = juntar(sug && sug.categoria, sug && sug.pessoa, l.tipo_transacao, l.origem === 'parcela' && 'parcela criada pelo app');
    ul.append(h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => abrirEditor(l, recarregar) },
      h('div', { class: 'cresce' },
        h('div', { class: 'desc' }, l.descricao),
        h('div', { class: 'pequeno' }, ...chips, detalhes ? h('span', { class: 'sec' }, detalhes) : null),
        textoCompraFatura(l) ? h('div', { class: 'pequeno sec' }, textoCompraFatura(l)) : null),
      h('span', { class: `num ${l.tipo === 'entrada' ? 'entrada-tx' : ''}` },
        `${l.tipo === 'entrada' ? '+' : '−'} ${moeda(l.valor_centavos)}`))));
  }
  frag.append(h('p', { class: 'sec pequeno centro' }, `${itens.length} lançamento(s)`));
  return frag;
}

/** Lista com todos os sugeridos marcados: você desmarca o que não quer e confirma. */
function revisarSugestoes(itens, recarregar) {
  const marcados = new Set(itens.map((l) => l.id));
  const btn = h('button', { class: 'btn primario bloco', type: 'button' });
  const atualizar = () => { btn.textContent = `Confirmar ${marcados.size} lançamento(s)`; btn.disabled = !marcados.size; };
  atualizar();
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const r = await api('/api/lancamentos/confirmar-sugestoes', { method: 'POST', json: { ids: [...marcados] } });
      fecharSheet();
      toast(`${r.confirmados} lançamento(s) classificado(s).${r.parcelas ? ` ${r.parcelas} parcela(s) da mesma compra acompanharam.` : ''}`);
      recarregar();
    } catch (e) { toast(e.message); atualizar(); }
  });
  const lista = h('div', {}, itens.map((l) => h('label', { class: 'previa-item' },
    h('input', {
      type: 'checkbox', checked: true, 'aria-label': `Confirmar ${l.descricao} de ${dataBr(l.data)}`,
      onchange: (e) => { if (e.target.checked) marcados.add(l.id); else marcados.delete(l.id); atualizar(); },
    }),
    h('div', { class: 'cresce' },
      h('div', { class: 'linha entre' }, h('span', {}, `${dataBr(l.data)} · ${l.descricao}`),
        h('span', { class: 'num' }, `${l.tipo === 'entrada' ? '+' : '−'} ${moeda(l.valor_centavos)}`)),
      h('div', { class: 'pequeno' }, h('strong', {}, juntar(l.sugestao.categoria, l.sugestao.pessoa))),
      h('div', { class: 'pequeno sec' }, `${l.sugestao.porcentagem}% igual a “${l.sugestao.de_descricao}” de ${dataBr(l.sugestao.de_data)} (${moeda(l.sugestao.de_valor)})`)))));
  abrirSheet('Confirmar sugestões', h('div', {},
    h('p', { class: 'sec' }, 'Desmarque o que estiver errado (fica pendente para você classificar à mão).'),
    lista, h('div', { class: 'card' }, btn,
      h('p', { class: 'sec pequeno centro' }, 'Cada um confirmado vira regra: o mesmo gasto nas próximas importações já entra classificado.'))));
}
