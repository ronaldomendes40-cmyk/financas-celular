// Lançamento manual.
import { api, cadastros } from '../api.js';
import { atualizarBadge } from '../app.js';
import { h, hojeIso, lerValor, toast } from '../ui.js';
import { selectCategoria, seletorPessoa } from './editor.js';

export async function viewNovo(main) {
  const { categorias, pessoas, contas } = await cadastros();
  let tipo = 'saida';

  const valor = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', required: true, autocomplete: 'off' });
  const data = h('input', { type: 'date', value: hojeIso(), required: true });
  const descricao = h('input', { type: 'text', required: true, maxlength: 300, placeholder: 'Ex.: Mercado do bairro' });
  const motivo = h('input', { type: 'text', maxlength: 300, placeholder: 'Opcional' });
  const conta = h('select', {}, h('option', { value: '' }, '— Nenhuma / dinheiro —'),
    contas.filter((c) => c.ativo).map((c) => h('option', { value: c.id }, c.apelido)));
  const pessoaSel = seletorPessoa(pessoas, null);
  const respSel = seletorPessoa(pessoas.filter((p) => p.tipo !== 'empresa'), null, { rotulo: 'Quem comprou', vazio: '— Não informado —' });
  const catWrap = h('label', { class: 'campo' }, 'Categoria');
  let catSel;
  const trocarCategorias = () => {
    catSel = selectCategoria(categorias, tipo, null);
    catWrap.replaceChildren('Categoria', catSel);
  };
  trocarCategorias();

  const tipoBtns = h('div', { class: 'segmentado', role: 'group', 'aria-label': 'Tipo' });
  for (const [v, rot] of [['saida', 'Saída'], ['entrada', 'Entrada']]) {
    tipoBtns.append(h('button', {
      type: 'button', 'aria-pressed': String(v === tipo),
      onclick: (e) => {
        tipo = v;
        tipoBtns.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
        trocarCategorias();
      },
    }, rot));
  }

  const msg = h('p', { class: 'erro', role: 'alert' });
  const form = h('form', {
    class: 'card',
    onsubmit: async (e) => {
      e.preventDefault();
      const v = lerValor(valor.value);
      if (!v) { msg.textContent = 'Informe um valor válido.'; valor.focus(); return; }
      try {
        await api('/api/lancamentos', {
          method: 'POST',
          json: {
            data: data.value, valor_centavos: v, tipo, descricao: descricao.value.trim(),
            categoria_id: catSel.value ? Number(catSel.value) : null, pessoa_id: pessoaSel.valor(), responsavel_id: respSel.valor(),
            motivo: motivo.value.trim() || null, conta_id: conta.value ? Number(conta.value) : null,
          },
        });
        toast('Lançamento salvo.');
        atualizarBadge();
        main.replaceChildren();
        viewNovo(main);
      } catch (err) { msg.textContent = err.message; }
    },
  },
  tipoBtns,
  h('div', { class: 'linha' },
    h('label', { class: 'campo cresce' }, 'Valor (R$)', valor),
    h('label', { class: 'campo cresce' }, 'Data', data)),
  h('label', { class: 'campo' }, 'Descrição', descricao),
  catWrap,
  h('label', { class: 'campo' }, 'Para quem (beneficiário)', pessoaSel),
  h('label', { class: 'campo' }, 'Quem comprou (opcional)', respSel),
  h('label', { class: 'campo' }, 'Motivo', motivo),
  h('label', { class: 'campo' }, 'Conta / cartão', conta),
  msg,
  h('button', { class: 'btn primario bloco', type: 'submit' }, 'Salvar lançamento'));

  main.append(form);
  valor.focus();
}
