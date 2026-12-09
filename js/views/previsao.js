// Previsão: parte do saldo da conta, soma o que já se sabe que vai entrar/sair (futuros do extrato,
// faturas e previstos que você informou, salário estimado) e mostra como cada mês termina.
import { api } from '../api.js';
import { abrirSheet, carregando, confirmar, dataBr, erroBox, fecharSheet, h, hojeIso, lerValor, mesNome, moeda, pedir, toast } from '../ui.js';

const ORIGEM = { extrato: 'do extrato', manual: 'você informou', media: 'estimado' };
const cls = (v) => (v < 0 ? 'neg' : 'pos');

export async function viewPrevisao(main) {
  const corpo = h('div', {}, carregando());
  main.append(h('a', { class: 'btn link', href: '#/' }, '‹ Início'), corpo);
  const desenhar = async () => {
    let p, previstos, contas;
    try {
      [p, previstos, contas] = await Promise.all([api('/api/previsao'), api('/api/previstos'), api('/api/contas')]);
    } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const ativas = contas.filter((c) => c.ativo !== false);
    const ctx = { contas: ativas, desenhar };
    const passados = previstos.filter((x) => x.passado);
    corpo.replaceChildren(...[
      pontoDePartida(p, ctx),
      ...p.meses.map((m, i) => cardMes(m, i === 0 ? p : null, ctx)),
      h('div', { class: 'botoes' },
        h('button', { class: 'btn primario', type: 'button', onclick: () => editarPrevisto(null, ctx) }, '+ Adicionar previsto')),
      passados.length ? h('section', { class: 'card' }, h('h2', {}, 'Previstos com data que já passou'),
        h('p', { class: 'sec pequeno' }, 'Não entram mais na conta. Se já aconteceram, pode apagar.'),
        h('ul', { class: 'lista' }, passados.map((x) => itemPrevisto({ ...x, valor_centavos: x.valor_centavos }, ctx)))) : null,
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

function itemPrevisto(it, ctx) {
  const sinal = it.tipo === 'entrada' ? '+' : '−';
  const conteudo = [
    h('div', { class: 'cresce' },
      h('div', { class: 'desc' }, it.descricao),
      h('div', { class: 'sec pequeno' }, [dataBr(it.data), it.conta].filter(Boolean).join(' · '),
        h('span', { class: 'etiqueta' }, ORIGEM[it.origem] || it.origem))),
    h('span', { class: `num ${it.tipo === 'entrada' ? 'entrada-tx' : ''}` }, `${sinal} ${moeda(it.valor_centavos)}`)];
  if (!it.id) return h('li', { class: 'linha item' }, ...conteudo); // estimado: não editável
  return h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => opcoesPrevisto(it, ctx) }, ...conteudo));
}

function opcoesPrevisto(it, ctx) {
  abrirSheet(it.descricao, h('div', {},
    h('p', {}, `${dataBr(it.data)} · ${it.tipo === 'entrada' ? 'entrada' : 'saída'} de ${moeda(it.valor_centavos)}`),
    it.origem === 'extrato' ? h('p', { class: 'sec pequeno' }, 'Veio do extrato. Ao importar um extrato mais novo, os futuros dele substituem estes.') : null,
    h('div', { class: 'botoes' },
      h('button', { class: 'btn', type: 'button', onclick: () => { fecharSheet(); editarPrevisto(it, ctx); } }, 'Editar'),
      h('button', {
        class: 'btn perigo', type: 'button',
        onclick: async () => {
          fecharSheet();
          if (!await confirmar('Apagar previsto?', `"${it.descricao}" sai da previsão.`, 'Apagar')) return;
          await tentar(() => api(`/api/previstos/${it.id}`, { method: 'DELETE' }), ctx, 'Previsto apagado.');
        },
      }, 'Apagar'))));
}

async function tentar(fn, ctx, msg) {
  try { await fn(); if (msg) toast(msg); } catch (e) { toast(e.message); }
  await ctx.desenhar();
}

const opcoesContas = (contas) => [['', '(nenhuma)'], ...contas.map((c) => [String(c.id), c.apelido])];
const valorTexto = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');

async function editarPrevisto(it, ctx) {
  const r = await pedir(it ? 'Editar previsto' : 'Novo previsto', [
    { nome: 'tipo', rotulo: 'Tipo', opcoes: [['saida', 'Saída (vou pagar)'], ['entrada', 'Entrada (vou receber)']], valor: it ? it.tipo : 'saida' },
    { nome: 'descricao', rotulo: 'Descrição', valor: it ? it.descricao : '' },
    { nome: 'valor', rotulo: 'Valor (R$)', tipo: 'text', valor: it ? valorTexto(it.valor_centavos) : '' },
    { nome: 'data', rotulo: 'Data', tipo: 'date', valor: it ? it.data : hojeIso() },
    { nome: 'conta_id', rotulo: 'Conta ou cartão (opcional)', opcoes: opcoesContas(ctx.contas), valor: it && it.conta_id ? String(it.conta_id) : '' },
  ]);
  if (!r) return;
  const json = { tipo: r.tipo, descricao: r.descricao, valor_centavos: lerValor(r.valor), data: r.data, conta_id: r.conta_id ? Number(r.conta_id) : null };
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
