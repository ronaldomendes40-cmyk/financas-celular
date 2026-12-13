// Edição/classificação de um lançamento + "Aplicar aos outros meses" (prévia e desfazer).
import { api, cadastros } from '../api.js';
import { abrirSheet, confirmar, dataBr, fecharSheet, h, lerValor, moeda, toast, textoCompraFatura } from '../ui.js';

const origemTexto = (o) => (o === 'manual' ? 'manual' : o === 'parcela' ? 'parcela criada pelo app' : `importado (${o.toUpperCase()})`);

export function selectCategoria(categorias, tipo, valor) {
  const ativas = categorias.filter((c) => c.ativo && (c.tipo === tipo || c.tipo === 'ambos'));
  const pais = ativas.filter((c) => !c.parent_id);
  const sel = h('select', {}, h('option', { value: '' }, '— Sem categoria (pendente) —'));
  for (const p of pais) {
    const filhos = ativas.filter((c) => c.parent_id === p.id);
    const grupo = h('optgroup', { label: p.nome },
      h('option', { value: p.id, selected: p.id === valor }, `${p.nome} (geral)`),
      filhos.map((f) => h('option', { value: f.id, selected: f.id === valor }, f.nome)));
    sel.append(grupo);
  }
  return sel;
}

/** Quem está usando o celular (vai para o histórico de correções). */
export const quemUsa = () => localStorage.getItem('novo-quem') || null;
const SITUACAO = { pendente: 'A identificar', sugerido: 'Sugerido', confirmado: 'Confirmado', revisado: 'Revisado' };

export function seletorPessoa(pessoas, valor, { rotulo = 'Para quem', vazio = '— Escolha (pendente) —' } = {}) {
  // Lista suspensa (setinha ▾) com as pessoas cadastradas, na ordem do cadastro.
  const sel = h('select', { 'aria-label': rotulo },
    h('option', { value: '' }, vazio),
    pessoas.filter((p) => p.ativo || p.id === valor)
      .map((p) => h('option', { value: p.id, selected: p.id === valor }, p.nome)));
  sel.valor = () => (sel.value ? Number(sel.value) : null);
  return sel;
}

export async function abrirEditor(l, aoMudar) {
  const { categorias, pessoas } = await cadastros();
  const manual = l.origem === 'manual';
  let tipo = l.tipo;

  const catSel = selectCategoria(categorias, tipo, l.categoria_id);
  const pessoaSel = seletorPessoa(pessoas, l.pessoa_id);
  const familia = pessoas.filter((p) => p.tipo !== 'empresa');
  const respSel = seletorPessoa(familia, l.responsavel_id, { rotulo: 'Quem comprou', vazio: '— Não informado —' });
  const motivo = h('input', { type: 'text', value: l.motivo || '', maxlength: 300, placeholder: 'Ex.: presente de aniversário' });
  const msg = h('p', { class: 'erro', role: 'alert' });

  const camposManual = {};
  const blocoManual = [];
  if (manual) {
    camposManual.descricao = h('input', { type: 'text', value: l.descricao, required: true, maxlength: 300 });
    camposManual.valor = h('input', { type: 'text', inputmode: 'decimal', value: (l.valor_centavos / 100).toFixed(2).replace('.', ','), required: true });
    camposManual.data = h('input', { type: 'date', value: l.data, required: true });
    blocoManual.push(
      h('label', { class: 'campo' }, 'Descrição', camposManual.descricao),
      h('div', { class: 'linha' },
        h('label', { class: 'campo cresce' }, 'Valor (R$)', camposManual.valor),
        h('label', { class: 'campo cresce' }, 'Data', camposManual.data)));
  }

  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const corpo = {
        categoria_id: catSel.value ? Number(catSel.value) : null,
        pessoa_id: pessoaSel.valor(),
        responsavel_id: respSel.valor(),
        motivo: motivo.value.trim() || null,
        quem: quemUsa(),
      };
      if (manual) {
        const v = lerValor(camposManual.valor.value);
        if (!v) { msg.textContent = 'Valor inválido.'; return; }
        Object.assign(corpo, { descricao: camposManual.descricao.value.trim(), valor_centavos: v, data: camposManual.data.value, tipo });
      }
      try {
        const r = await api(`/api/lancamentos/${l.id}`, { method: 'PATCH', json: corpo });
        aoMudar && aoMudar();
        if (r.parcelas > 0) toast(`Salvo. As outras ${r.parcelas} parcela(s) desta compra (meses anteriores e próximos) ficaram iguais.`);
        if (r.similares > 0) {
          oferecerAplicar(r.lancamento, r.similares, aoMudar);
        } else {
          fecharSheet();
          if (!r.parcelas) toast('Lançamento salvo.');
        }
      } catch (err) { msg.textContent = err.message; }
    },
  },
  h('div', { class: 'card' },
    h('div', { class: 'linha entre' },
      h('strong', { class: 'cresce' }, l.descricao),
      h('span', { class: `num ${l.tipo === 'entrada' ? 'entrada-tx' : ''}` }, `${l.tipo === 'entrada' ? '+' : '−'} ${moeda(l.valor_centavos)}`)),
    h('div', { class: 'sec pequeno' }, [dataBr(l.data), l.tipo_transacao, l.conta, origemTexto(l.origem)].filter(Boolean).join(' · ')),
    textoCompraFatura(l) ? h('div', { class: 'sec pequeno' }, textoCompraFatura(l)) : null,
    l.status ? h('div', { class: 'sec pequeno' }, h('span', { class: `etiqueta st-${l.status}` }, SITUACAO[l.status] || l.status)) : null),
  ...blocoManual,
  h('label', { class: 'campo' }, 'Categoria', catSel),
  h('label', { class: 'campo' }, 'Para quem (beneficiário)', pessoaSel),
  h('label', { class: 'campo' }, 'Quem comprou (opcional)', respSel),
  h('label', { class: 'campo' }, 'Motivo (opcional)', motivo),
  msg,
  h('button', { class: 'btn primario bloco', type: 'submit' }, 'Salvar'),
  h('p', { class: 'sec pequeno' }, 'Ao salvar, esta identificação vira regra para o mesmo estabelecimento: as próximas importações já vêm identificadas.'),
  h('button', { class: 'btn link', type: 'button', onclick: () => verHistorico(l) }, 'Histórico de correções'),
  h('button', {
    class: 'btn link perigo', type: 'button',
    onclick: async () => {
      const ok = await confirmar('Excluir lançamento?', manual ? 'Esta ação não pode ser desfeita.'
        : l.origem === 'parcela' ? 'Parcela criada pelo app. Se a fatura deste mês for importada, a parcela entra de novo, vinda da fatura.'
          : 'Lançamento importado: se importar o mesmo extrato de novo, ele volta como pendente.', 'Excluir');
      if (!ok) return;
      await api(`/api/lancamentos/${l.id}`, { method: 'DELETE' });
      toast('Lançamento excluído.');
      aoMudar && aoMudar();
    },
  }, 'Excluir lançamento'));

  abrirSheet(manual ? 'Editar lançamento' : 'Classificar lançamento', form);
}

function oferecerAplicar(l, n, aoMudar) {
  abrirSheet('Salvo! Aplicar aos outros meses?', h('div', {},
    h('p', {}, `Encontrei ${n} lançamento(s) com o mesmo destino (“${l.descricao}”) em outros dias/meses.`),
    h('p', { class: 'sec pequeno' }, 'Os que você classificou manualmente não serão alterados.'),
    h('div', { class: 'linha' },
      h('button', { class: 'btn cresce', type: 'button', onclick: () => { fecharSheet(); toast('Lançamento salvo.'); } }, 'Agora não'),
      h('button', { class: 'btn primario cresce', type: 'button', onclick: () => abrirPrevia(l.id, aoMudar) }, 'Ver prévia'))));
}

export async function abrirPrevia(lancamentoId, aoMudar) {
  const p = await api('/api/regras/previa', { params: { lancamento_id: lancamentoId } });
  if (!p.itens.length) { toast('Nada a aplicar: os outros já estão iguais.'); fecharSheet(); return; }
  const marcados = new Set(p.itens.map((i) => i.id));
  const depois = [p.regra.categoria, p.regra.pessoa, p.regra.motivo].filter(Boolean).join(' · ');
  const btn = h('button', { class: 'btn primario bloco', type: 'button' });
  const atualizarBtn = () => { btn.textContent = `Aplicar em ${marcados.size} lançamento(s)`; btn.disabled = !marcados.size; };
  atualizarBtn();
  btn.addEventListener('click', async () => {
    const r = await api('/api/regras/aplicar', { method: 'POST', json: { lancamento_id: lancamentoId, ids: [...marcados] } });
    fecharSheet();
    aoMudar && aoMudar();
    toast(`${r.alterados} lançamento(s) atualizados.`, {
      ms: 15000,
      acao: async () => {
        const d = await api(`/api/regras/desfazer/${r.lote_id}`, { method: 'POST' });
        toast(`Desfeito: ${d.restaurados} restaurado(s)${d.mantidos ? `, ${d.mantidos} mantido(s) por terem sido editados depois` : ''}.`);
        aoMudar && aoMudar();
      },
    });
  });

  const lista = h('div', {}, p.itens.map((i) => {
    const cb = h('input', {
      type: 'checkbox', checked: true, 'aria-label': `Incluir ${i.descricao} de ${dataBr(i.data)}`,
      onchange: (e) => { if (e.target.checked) marcados.add(i.id); else marcados.delete(i.id); atualizarBtn(); },
    });
    const antes = [i.categoria || 'sem categoria', i.pessoa || 'sem pessoa'].join(' · ');
    return h('label', { class: 'previa-item' }, cb,
      h('div', { class: 'cresce' },
        h('div', { class: 'linha entre' }, h('span', {}, `${dataBr(i.data)} · ${i.descricao}`), h('span', { class: 'num' }, moeda(i.valor_centavos))),
        h('div', { class: 'pequeno' }, h('span', { class: 'sec' }, antes), h('span', { class: 'seta' }, ' → '), h('strong', {}, depois))));
  }));

  abrirSheet('Prévia: aplicar aos outros meses', h('div', {},
    h('p', { class: 'sec' }, `Destino: ${p.regra.destino}`),
    lista, h('div', { class: 'card' }, btn,
      h('p', { class: 'sec pequeno centro' }, 'Você poderá desfazer logo em seguida ou em Cadastros › Regras.'))));
}

async function verHistorico(l) {
  let hs;
  try { hs = await api(`/api/lancamentos/${l.id}/historico`); } catch (e) { toast(e.message); return; }
  const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  abrirSheet('Histórico de correções', h('div', {},
    h('p', { class: 'sec pequeno' }, l.descricao),
    hs.length ? h('ul', { class: 'lista' }, hs.map((x) => h('li', { class: 'item' }, h('div', { class: 'cresce' },
      h('div', {}, `${x.campo}: ${x.antes || '(vazio)'} → ${x.depois || '(vazio)'}`),
      h('div', { class: 'sec pequeno' }, [quando(x.quando), x.quem ? `por ${x.quem}` : null, x.motivo].filter(Boolean).join(' · '))))))
      : h('p', { class: 'vazio' }, 'Nenhuma correção ainda.')));
}
