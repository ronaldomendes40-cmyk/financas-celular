// "Mais": as telas que não cabem no rodapé do celular.
import { h } from '../ui.js';

const TELAS = [
  ['#/importar', '⇪', 'Importar extrato', 'Extrato da conta e faturas dos cartões'],
  ['#/repetem', '↻', 'Contas que se repetem', 'Contas fixas e salários usados na previsão'],
  ['#/previsao', '◷', 'Previsão', 'Como o saldo deve terminar os próximos meses'],
  ['#/faturas', '▭', 'Faturas dos cartões', 'Compras de cada fatura e parcelas futuras'],
  ['#/cadastros', '⚙', 'Cadastros', 'Pessoas, categorias, contas, regras, backup e PIN'],
  ['#/conferencia', '✓', 'Conferência dos dados', 'Contagens, pendências e comparação com um backup'],
];

export async function viewMais(main) {
  main.append(h('section', { class: 'card' }, h('ul', { class: 'lista' }, TELAS.map(([href, icone, nome, sub]) => h('li', {},
    h('a', { class: 'item mais-item', href }, h('span', { class: 'mais-icone', 'aria-hidden': 'true' }, icone),
      h('span', { class: 'cresce' }, h('b', {}, nome), h('span', { class: 'sec pequeno bloco-sub' }, sub)),
      h('span', { class: 'sec', 'aria-hidden': 'true' }, '›')))))));
}
