// Faturas dos cartões mês a mês (pedido do usuário em 13/12/2026): o que cada cartão vai cobrar em cada fatura,
// com o dia em que cada compra foi feita. Compras parceladas aparecem em todas as faturas até a última parcela.
import { api } from '../api.js';
import { carregando, dataBr, erroBox, h, mesAtual, mesCurto, mesNome, moeda } from '../ui.js';
import { abrirEditor } from './editor.js';

let mesSel = null;

export async function viewFaturas(main, params) {
  if (params && params.get('mes')) mesSel = params.get('mes');
  const corpo = h('div', {}, carregando());
  main.append(h('a', { class: 'btn link', href: '#/' }, '‹ Início'), corpo);
  const desenhar = async () => {
    let lista;
    try {
      lista = await api('/api/faturas', { params: { inicio: mesAtual(), meses: 12 } });
    } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    // mostra os meses até a última fatura com compras (no mínimo 3)
    const ultimo = lista.reduce((u, m, i) => (m.cartoes.length ? i : u), -1);
    const meses = lista.slice(0, Math.max(ultimo + 1, 3));
    if (!meses.some((m) => m.mes === mesSel)) mesSel = (meses.find((m) => m.cartoes.length) || meses[0]).mes;
    const atual = meses.find((m) => m.mes === mesSel);
    corpo.replaceChildren(
      h('section', { class: 'card' }, h('h2', {}, 'Faturas dos cartões'),
        h('p', { class: 'sec pequeno' }, 'Quanto cada cartão vai cobrar em cada fatura. As parcelas aparecem em todas as faturas até acabar.'),
        h('div', { class: 'segmentado meses-fatura' }, meses.map((m) => h('button', {
          type: 'button', 'aria-pressed': String(m.mes === mesSel),
          onclick: () => { mesSel = m.mes; desenhar(); },
        }, h('span', {}, mesCurto(m.mes)), h('b', { class: 'num' }, m.cartoes.length ? moeda(m.total) : '—'))))),
      ...mesFatura(atual, desenhar));
  };
  await desenhar();
}

function mesFatura(m, desenhar) {
  if (!m.cartoes.length) {
    return [h('section', { class: 'card' }, h('h2', {}, `Fatura de ${mesNome(m.mes).toLowerCase()}`),
      h('p', { class: 'vazio' }, 'Nenhuma compra no cartão para esta fatura (ainda). Importe a fatura ou o demonstrativo do cartão.'))];
  }
  return m.cartoes.map((c) => h('section', { class: 'card fatura-cartao' },
    h('div', { class: 'linha entre' }, h('h2', { class: 'cresce' }, `${c.cartao} · ${mesNome(m.mes).toLowerCase()}`),
      h('b', { class: 'num' }, moeda(c.total))),
    h('p', { class: 'sec pequeno' }, `${c.itens.length} despesa(s)`,
      c.fatura_banco != null && c.fatura_banco !== c.total ? ` · o banco previa ${moeda(c.fatura_banco)} (valor do dia em que o arquivo foi baixado; compras depois disso fazem a diferença)` : '',
      c.estimadas ? ` · ${c.estimadas} com fatura estimada pelo dia da compra` : ''),
    h('ul', { class: 'lista' }, c.itens.map((l) => h('li', {}, h('button', {
      class: 'item', type: 'button', onclick: () => abrirEditor(l, desenhar),
    },
    h('div', { class: 'cresce' },
      h('div', { class: 'desc' }, l.descricao),
      h('div', { class: 'pequeno sec' }, `Compra em ${dataBr(l.data_compra || l.data)}`,
        l.fatura_estimada ? ' · fatura estimada' : '',
        l.pessoa ? ` · ${l.pessoa}` : '', l.pendente ? ' · pendente' : '')),
    h('span', { class: `num ${l.tipo === 'entrada' ? 'entrada-tx' : ''}` },
      `${l.tipo === 'entrada' ? '+' : '−'} ${moeda(l.valor_centavos)}`)))))));
}
