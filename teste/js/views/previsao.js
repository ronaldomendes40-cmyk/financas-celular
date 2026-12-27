// Previsão: parte do saldo da conta, soma o que já se sabe que vai entrar/sair (futuros do extrato,
// faturas e previstos que você informou, salário estimado) e mostra como cada mês termina.
import { api, cadastros } from '../api.js';
import { abrirSheet, carregando, confirmar, dataBr, erroBox, fecharSheet, h, hojeIso, lerValor, mesNome, moeda, pedir, toast } from '../ui.js';

const ORIGEM = { extrato: 'do extrato', manual: 'você informou', media: 'estimado' };
const cls = (v) => (v < 0 ? 'neg' : 'pos');

export async function viewPrevisao(main) {
  const corpo = h('div', {}, carregando());
  main.append(h('a', { class: 'btn link', href: '#/' }, '‹ Início'), corpo);
  const desenhar = async () => {
    let p, previstos, cad;
    try {
      [p, previstos, cad] = await Promise.all([api('/api/previsao'), api('/api/previstos'), cadastros()]);
    } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const ativas = cad.contas.filter((c) => c.ativo !== false);
    const porId = new Map(previstos.map((x) => [x.id, x]));
    const ctx = { contas: ativas, categorias: cad.categorias, pessoas: cad.pessoas, porId, desenhar };
    const realizados = previstos.filter((x) => x.realizado);
    const passados = previstos.filter((x) => x.passado && !x.realizado);
    corpo.replaceChildren(...[
      pontoDePartida(p, ctx),
      ...p.meses.map((m, i) => cardMes(m, i === 0 ? p : null, ctx)),
      h('div', { class: 'botoes' },
        h('button', { class: 'btn primario', type: 'button', onclick: () => editarPrevisto(null, ctx) }, '+ Adicionar previsto')),
      realizados.length ? h('section', { class: 'card' }, h('h2', {}, 'Previstos que já aconteceram'),
        h('p', { class: 'sec pequeno' }, 'Já apareceram no extrato (mesmo valor e nome parecido), por isso saíram da previsão e não contam duas vezes.'),
        h('ul', { class: 'lista' }, realizados.map((x) => itemPrevisto(x, ctx)))) : null,
      passados.length ? h('section', { class: 'card' }, h('h2', {}, 'Previstos com data que já passou'),
        h('p', { class: 'sec pequeno' }, 'Não entram mais na conta e ainda não apareceram no extrato. Se já aconteceram, pode apagar.'),
        h('ul', { class: 'lista' }, passados.map((x) => itemPrevisto(x, ctx)))) : null,
      comoCalcula(p),
    ].filter(Boolean));
  };
  await desenhar();
}

function pontoDePartida(p, ctx) {
  const correntes = ctx.contas.filter((c) => c.tipo === 'conta');
  const cartoes = p.cartoes;
  return h('section', { class: 'card situacao' }, h('h2', {}, 'Ponto de partida'),
    p.conhecido ? h('ul', { class: 'lista' }, p.saldos.map((s) => h('li', { class: 'linha entre' },
      h('span', { class: 'cresce' }, s.conta, h('span', { class: 'sec pequeno bloco-sub' },
        `saldo em ${dataBr(s.data)} · ${s.origem === 'extrato' ? 'do extrato' : 'você informou'}${s.valor_centavos < 0 ? ' · usando o limite' : ''}`)),
      h('b', { class: `num ${cls(s.valor_centavos)}` }, moeda(s.valor_centavos)))))
      : h('p', { class: 'sec' }, 'O app ainda não sabe o saldo da conta. Importe o extrato em PDF (o saldo vem junto) ou informe abaixo.'),
    h('div', { class: 'botoes' },
      h('button', { class: 'btn', type: 'button', onclick: () => informarSaldo(correntes, ctx) }, 'Atualizar saldo da conta')),
    cartoes.length ? h('div', {},
      h('h3', {}, 'Cartões de crédito'),
      h('ul', { class: 'lista' }, cartoes.map((c) => h('li', { class: 'linha entre' },
        h('span', { class: 'cresce' }, c.conta, h('span', { class: 'sec pequeno bloco-sub' }, c.a_pagar ? 'a pagar (faturas informadas)' : 'nenhuma fatura informada')),
        h('b', { class: 'num' }, moeda(c.a_pagar)),
        h('button', { class: 'btn pequeno', type: 'button', onclick: () => informarFatura(c, ctx) }, 'Informar fatura'))))) : null);
}

function cardMes(m, primeiro, ctx) {
  const fim = m.fim_com_media ?? m.fim; // o mais provável: com o gasto médio da conta
  const falta = fim < 0;
  return h('section', { class: 'card mes-prev' },
    h('h2', {}, mesNome(m.mes)),
    h('div', { class: 'linha entre' },
      h('span', { class: 'sec' }, primeiro ? `Saldo em ${dataBr(primeiro.base)}` : 'Começa com'),
      h('b', { class: `num ${cls(m.inicio_com_media ?? m.inicio)}` }, moeda(m.inicio_com_media ?? m.inicio))),
    m.itens.length ? h('ul', { class: 'lista' }, m.itens.map((it) => itemPrevisto(it, ctx)))
      : h('p', { class: 'sec pequeno' }, 'Nada previsto neste mês.'),
    h('div', { class: 'rodape' },
      h('div', { class: 'linha entre sec pequeno' }, h('span', {},
        `Entra ${moeda(m.entradas)} · sai ${moeda(m.gasto_estimado ?? m.saidas)}${m.gasto_estimado !== null && m.gasto_estimado > m.saidas ? ' (gasto médio)' : ''}`)),
      h('div', { class: 'linha entre' },
        h('b', {}, `Termina ${mesNome(m.mes).split(' ')[0].toLowerCase()} com`),
        h('b', { class: `num ${cls(fim)}` }, moeda(fim))),
      h('p', { class: `pequeno ${cls(fim)}` }, falta
        ? `Vai faltar ${moeda(-fim)}: a conta fica no limite (cheque especial).`
        : `Vai sobrar ${moeda(fim)}.`),
      m.fim_com_media !== null ? h('p', { class: 'sec pequeno' },
        'Só com o que já é conhecido (sem as compras e contas que ainda vão aparecer), terminaria com ',
        h('b', { class: `num ${cls(m.fim)}` }, moeda(m.fim)), '.') : null));
}

function itemPrevisto(item, ctx) {
  const it = (item.id && ctx.porId.get(item.id)) || item; // com categoria, pessoa e motivo
  const sinal = it.tipo === 'entrada' ? '+' : '−';
  const classif = [it.categoria, it.pessoa, it.motivo].filter(Boolean).join(' · ');
  const conteudo = [
    h('div', { class: 'cresce' },
      h('div', { class: 'desc' }, it.descricao),
      classif ? h('div', { class: 'sec pequeno' }, classif) : null,
      h('div', { class: 'sec pequeno' }, [dataBr(it.data), it.conta].filter(Boolean).join(' · '),
        h('span', { class: 'etiqueta' }, it.realizado ? `já saiu no extrato em ${dataBr(it.realizado_em)}` : (ORIGEM[it.origem] || it.origem)))),
    h('span', { class: `num ${it.tipo === 'entrada' ? 'entrada-tx' : ''}` }, `${sinal} ${moeda(it.valor_centavos)}`)];
  if (!it.id) return h('li', { class: 'linha item' }, ...conteudo); // estimado: não editável
  return h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => opcoesPrevisto(it, ctx) }, ...conteudo));
}

function opcoesPrevisto(it, ctx) {
  abrirSheet(it.descricao, h('div', {},
    h('p', {}, `${dataBr(it.data)} · ${it.tipo === 'entrada' ? 'entrada' : 'saída'} de ${moeda(it.valor_centavos)}`),
    it.origem === 'extrato' ? h('p', { class: 'sec pequeno' }, 'Veio do extrato. Ao importar um extrato mais novo, os futuros dele substituem estes.') : null,
    it.realizado ? h('p', { class: 'sec pequeno' }, `Já apareceu no extrato em ${dataBr(it.realizado_em)}, por isso não entra mais na previsão.`) : null,
    h('div', { class: 'botoes' },
      it.vinculado ? h('button', { class: 'btn', type: 'button', onclick: async () => { fecharSheet(); await tentar(() => api(`/api/previstos/${it.id}/realizar`, { method: 'POST', json: { lancamento_id: null } }), ctx, 'Desfeito. O lançamento continua guardado.'); } }, 'Desfazer “já aconteceu”') : null,
      h('button', { class: 'btn', type: 'button', onclick: () => { fecharSheet(); editarPrevisto(it, ctx); } }, 'Editar'),
      h('button', {
        class: 'btn perigo', type: 'button',
        onclick: async () => {
          fecharSheet();
          if (!await confirmar('Apagar previsto?', `"${it.descricao}" de ${dataBr(it.data)} sai da previsão.`, 'Apagar')) return;
          await tentar(() => api(`/api/previstos/${it.id}`, { method: 'DELETE' }), ctx, 'Previsto apagado.');
        },
      }, it.serie ? 'Apagar só este' : 'Apagar'),
      it.serie ? h('button', {
        class: 'btn perigo', type: 'button',
        onclick: async () => {
          fecharSheet();
          if (!await confirmar('Apagar este e os próximos?', `"${it.descricao}" sai da previsão a partir de ${dataBr(it.data)}.`, 'Apagar')) return;
          await tentar(() => api(`/api/previstos/${it.id}`, { method: 'DELETE', params: { seguintes: 'true' } }), ctx, 'Previstos apagados.');
        },
      }, 'Apagar este e os próximos') : null)));
}

async function tentar(fn, ctx, msg) {
  try { await fn(); if (msg) toast(msg); } catch (e) { toast(e.message); }
  await ctx.desenhar();
}

const opcoesContas = (contas) => [['', '(nenhuma)'], ...contas.map((c) => [String(c.id), c.apelido])];
const opcoesPessoas = (pessoas, valor) => [['', '(ninguém)'],
  ...pessoas.filter((p) => p.ativo || p.id === valor).map((p) => [String(p.id), p.nome])];
function opcoesCategorias(categorias, valor) {
  const usaveis = categorias.filter((c) => c.ativo || c.id === valor);
  const out = [['', '(nenhuma)']];
  for (const pai of usaveis.filter((c) => !c.parent_id)) {
    out.push([String(pai.id), pai.nome]);
    for (const f of usaveis.filter((c) => c.parent_id === pai.id)) out.push([String(f.id), `${pai.nome} › ${f.nome}`]);
  }
  return out;
}
const OPCOES_REPETIR = [['1', 'Não, só esta vez'], ...[2, 3, 6, 12, 24].map((n) => [String(n), `Sim, ${n} meses ao todo`])];
const valorTexto = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');

async function editarPrevisto(it, ctx) {
  const r = await pedir(it ? 'Editar previsto' : 'Novo previsto', [
    { nome: 'tipo', rotulo: 'Tipo', opcoes: [['saida', 'Saída (vou pagar)'], ['entrada', 'Entrada (vou receber)']], valor: it ? it.tipo : 'saida' },
    { nome: 'descricao', rotulo: 'Descrição', valor: it ? it.descricao : '' },
    { nome: 'valor', rotulo: 'Valor (R$)', tipo: 'text', valor: it ? valorTexto(it.valor_centavos) : '' },
    { nome: 'data', rotulo: 'Data', tipo: 'date', valor: it ? it.data : hojeIso() },
    { nome: 'conta_id', rotulo: 'Conta ou cartão (opcional)', opcoes: opcoesContas(ctx.contas), valor: it && it.conta_id ? String(it.conta_id) : '' },
    { nome: 'categoria_id', rotulo: 'Categoria (opcional)', opcoes: opcoesCategorias(ctx.categorias, it && it.categoria_id), valor: it && it.categoria_id ? String(it.categoria_id) : '' },
    { nome: 'pessoa_id', rotulo: 'Responsável (opcional)', opcoes: opcoesPessoas(ctx.pessoas, it && it.pessoa_id), valor: it && it.pessoa_id ? String(it.pessoa_id) : '' },
    { nome: 'motivo', rotulo: 'Motivo (opcional)', valor: it ? it.motivo || '' : '', obrigatorio: false },
    it ? null : { nome: 'repetir', rotulo: 'Repetir todo mês, no mesmo dia?', opcoes: OPCOES_REPETIR, valor: '1' },
  ].filter(Boolean));
  if (!r) return;
  const num = (v) => (v ? Number(v) : null);
  const json = {
    tipo: r.tipo, descricao: r.descricao, valor_centavos: lerValor(r.valor), data: r.data, conta_id: num(r.conta_id),
    categoria_id: num(r.categoria_id), pessoa_id: num(r.pessoa_id), motivo: r.motivo || null,
  };
  if (!it) json.repetir = Number(r.repetir || 1);
  await tentar(() => api(it ? `/api/previstos/${it.id}` : '/api/previstos', { method: it ? 'PATCH' : 'POST', json }), ctx, 'Previsão atualizada.');
}

async function informarFatura(cartao, ctx) {
  const r = await pedir(`Fatura do ${cartao.conta}`, [
    { nome: 'valor', rotulo: 'Valor da fatura em aberto (R$), como aparece no app do banco', tipo: 'text' },
    { nome: 'data', rotulo: 'Vencimento', tipo: 'date' },
  ]);
  if (!r) return;
  await tentar(() => api('/api/previstos', { method: 'POST', json: {
    tipo: 'saida', descricao: `Fatura ${cartao.conta}`, valor_centavos: lerValor(r.valor), data: r.data, conta_id: cartao.conta_id,
  } }), ctx, 'Fatura incluída na previsão.');
}

async function informarSaldo(correntes, ctx) {
  if (!correntes.length) { toast('Cadastre uma conta corrente primeiro (Cadastros).'); return; }
  const r = await pedir('Saldo da conta', [
    { nome: 'conta_id', rotulo: 'Conta', opcoes: correntes.map((c) => [String(c.id), c.apelido]) },
    { nome: 'sinal', rotulo: 'O saldo está', opcoes: [['-', 'Negativo (usando o limite)'], ['+', 'Positivo']], valor: '-' },
    { nome: 'valor', rotulo: 'Valor (R$), como aparece no app do banco', tipo: 'text' },
    { nome: 'data', rotulo: 'Data', tipo: 'date', valor: hojeIso() },
  ]);
  if (!r) return;
  const v = lerValor(r.valor);
  await tentar(() => api('/api/saldos', { method: 'POST', json: {
    conta_id: Number(r.conta_id), valor_centavos: r.sinal === '-' ? -v : v, data: r.data,
  } }), ctx, 'Saldo atualizado.');
}

function comoCalcula(p) {
  const sal = p.salario_estimado.map((s) => `dia ${s.dia}: ${moeda(s.valor_centavos)}`).join(' · ');
  return h('section', { class: 'card' }, h('h2', {}, 'Como a previsão é feita'),
    h('ul', { class: 'sec pequeno' },
      h('li', {}, 'Parte do saldo da conta corrente (vem do extrato em PDF ou você informa).'),
      h('li', {}, 'Soma os lançamentos futuros do extrato, as faturas e os previstos que você informou.'),
      h('li', {}, sal ? `Salário estimado pela mediana dos últimos 3 meses (${sal}), só nos meses em que ele ainda não entrou nem está previsto.`
        : 'Salário estimado: aparece quando houver salário em pelo menos 2 meses (importe os extratos anteriores).'),
      h('li', {}, p.media_gastos_conta ? `Gastos: em cada mês sai pelo menos o gasto médio da conta corrente, ${moeda(p.media_gastos_conta)} por mês (meses completos mais recentes, até 3; inclui as faturas de cartão pagas, débitos, PIX e boletos). Se o que já está previsto for maior, vale o previsto. No mês de hoje, só o que ainda falta sair.`
        : 'Gastos do dia a dia que ainda não aconteceram não entram (importe extratos de meses completos para o app calcular o gasto médio).'),
      h('li', {}, 'O saldo de um mês passa para o seguinte: se um mês termina no negativo, o próximo já começa devendo.')));
}
