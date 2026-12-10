// A identificar: lançamentos sem categoria ou sem "para quem", com a sugestão do app (quando houver).
// Sugestão não vale até você confirmar. Confirmar grava, cria a regra e registra no histórico.
import { api, cadastros } from '../api.js';
import { atualizarBadge } from '../app.js';
import { carregando, dataBr, erroBox, h, moeda, toast } from '../ui.js';
import { abrirEditor, quemUsa } from './editor.js';

export async function viewIdentificar(main) {
  const corpo = h('div', {}, carregando());
  main.append(corpo);
  const desenhar = async () => {
    let r;
    try { [r] = await Promise.all([api('/api/identificar'), cadastros()]); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    atualizarBadge();
    if (!r.total) {
      corpo.replaceChildren(h('section', { class: 'card' }, h('h2', {}, 'Tudo identificado'),
        h('p', { class: 'sec' }, 'Não há lançamentos esperando categoria ou "para quem". Quando você importar um extrato, os novos aparecem aqui.')));
      return;
    }
    const comSug = r.itens.filter((x) => x.sugestao);
    corpo.replaceChildren(
      h('section', { class: 'card' },
        h('p', {}, `${r.total} lançamento(s) a identificar`, r.sugeridos ? ` · ${r.sugeridos} com sugestão` : ''),
        h('p', { class: 'sec pequeno' }, 'As sugestões vêm do que vocês já identificaram antes ou de palavras da descrição (ex.: FARMÁCIA). ',
          'Elas só valem quando alguém confirma. Quem comprou e para quem nunca são adivinhados sem base.'),
        quemUsa() ? h('p', { class: 'sec pequeno' }, `As confirmações ficam registradas como feitas por ${quemUsa()}.`)
          : h('p', { class: 'sec pequeno' }, 'Dica: em Cadastros, escolha "Quem está usando este celular" para o histórico saber quem confirmou.'),
        comSug.length > 1 ? h('button', {
          class: 'btn bloco', type: 'button',
          onclick: async () => {
            let n = 0;
            for (const x of comSug) {
              if (!x.sugestao.pessoa_id && x.tipo === 'saida') continue; // falta "para quem": precisa de você
              try { await confirmar(x); n++; } catch { /* segue */ }
            }
            toast(n ? `${n} confirmado(s).` : 'Nenhuma sugestão completa para confirmar de uma vez: falta "para quem".');
            desenhar();
          },
        }, 'Confirmar todas as sugestões completas') : null),
      h('ul', { class: 'lista cartoes-id' }, r.itens.map((x) => cartao(x, desenhar))));
  };
  await desenhar();
}

const confirmar = (x) => api(`/api/lancamentos/${x.id}`, { method: 'PATCH', json: {
  categoria_id: x.sugestao.categoria_id, pessoa_id: x.sugestao.pessoa_id ?? x.pessoa_id ?? null,
  responsavel_id: x.sugestao.responsavel_id ?? x.responsavel_id ?? null, motivo: x.sugestao.motivo ?? x.motivo ?? null, quem: quemUsa(),
} });

function cartao(x, desenhar) {
  const s = x.sugestao;
  const falta = s && !s.pessoa_id && !x.pessoa_id && x.tipo === 'saida';
  return h('li', { class: 'card id-item' },
    h('div', { class: 'linha entre' },
      h('strong', { class: 'cresce' }, x.descricao),
      h('span', { class: `num ${x.tipo === 'entrada' ? 'entrada-tx' : ''}` }, `${x.tipo === 'entrada' ? '+' : '−'} ${moeda(x.valor_centavos)}`)),
    h('div', { class: 'sec pequeno' }, [dataBr(x.data), x.conta, x.tipo_transacao].filter(Boolean).join(' · ')),
    s ? h('div', { class: 'sugestao' },
      h('div', { class: 'pequeno' }, h('span', { class: 'etiqueta st-sugerido' }, 'Sugestão'), ` ${s.categoria || ''}`),
      h('div', { class: 'pequeno' }, [s.pessoa ? `Para: ${s.pessoa}` : null, s.responsavel ? `Comprou: ${s.responsavel}` : null, s.motivo ? `Motivo: ${s.motivo}` : null]
        .filter(Boolean).join(' · ') || 'Sem pessoa sugerida'),
      h('div', { class: 'sec pequeno' }, `Por quê: ${s.porque}.`))
      : h('p', { class: 'sec pequeno' }, h('span', { class: 'etiqueta st-pendente' }, 'Pendente'), ' Sem sugestão segura: identifique você.'),
    h('div', { class: 'linha' },
      s && !falta ? h('button', {
        class: 'btn primario cresce', type: 'button',
        onclick: async () => { try { await confirmar(x); toast('Confirmado.'); } catch (e) { toast(e.message); } desenhar(); },
      }, 'Confirmar') : null,
      h('button', {
        class: `btn cresce ${s && !falta ? '' : 'primario'}`, type: 'button',
        onclick: () => abrirEditor(s ? { ...x, categoria_id: x.categoria_id || s.categoria_id, pessoa_id: x.pessoa_id || s.pessoa_id,
          responsavel_id: x.responsavel_id || s.responsavel_id, motivo: x.motivo || s.motivo } : x, desenhar),
      }, s && !falta ? 'Alterar' : (falta ? 'Completar' : 'Identificar'))));
}
