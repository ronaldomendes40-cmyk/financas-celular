// Previstos e contas que se repetem (Etapa 4B): o formulário único, o que dá para fazer com cada previsto (aberto pela
// Linha do Tempo) e a tela "Contas que se repetem", com as sugestões do histórico. Nada é gravado sem a pessoa confirmar.
import { api, cadastros } from '../api.js';
import { abrirSheet, carregando, confirmar, dataBr, erroBox, fecharSheet, h, hojeIso, juntar, lerValor, mesCurto, moeda, somaMes, toast } from '../ui.js';
import { campoMotivo } from './motivo.js';
import { selectCategoria, seletorPessoa } from './editor.js';

const reais = (c) => (c || c === 0 ? (c / 100).toFixed(2).replace('.', ',') : '');
const mesDe = (data) => data.slice(0, 7);
const post = (caminho, json, method = 'POST') => api(caminho, { method, json });

/** Executa, avisa e atualiza a tela de trás. */
async function fazer(fn, msg, aoMudar) {
  try { await fn(); } catch (e) { toast(e.message); return; }
  fecharSheet();
  toast(msg);
  await aoMudar();
}

/**
 * Formulário de previsto. `modo`: 'novo' (escolhe uma vez ou todo mês), 'previsto' (edita um avulso), 'mes' (só o valor e a
 * data de um mês de uma conta que se repete), 'seguintes' (dela em diante) ou 'media' (valor no lugar da média).
 */
export async function formPrevisao({ modo = 'novo', v = {}, titulo, aoMudar }) {
  const { categorias, pessoas, contas } = await cadastros();
  const mes = v.mes || mesDe(v.data || hojeIso());
  let repete = modo === 'media' || modo === 'seguintes' || !!v.repete;
  const curto = modo === 'mes';
  const entrada = (attrs) => h('input', { required: true, autocomplete: 'off', ...attrs });
  const tipo = h('select', {}, h('option', { value: 'saida', selected: v.tipo !== 'entrada' }, 'Saída (vou pagar)'), h('option', { value: 'entrada', selected: v.tipo === 'entrada' }, 'Entrada (vou receber)'));
  const descricao = entrada({ type: 'text', value: v.descricao || '', maxlength: 300 });
  const valor = entrada({ type: 'text', inputmode: 'decimal', value: reais(v.valor_centavos) });
  const data = entrada({ type: 'date', value: v.data || hojeIso() });
  const dia = entrada({ type: 'number', inputmode: 'numeric', min: '1', max: '31', value: String(v.dia || Number((v.data || hojeIso()).slice(8, 10))) });
  const inicio = entrada({ type: 'month', value: v.inicio || mes, placeholder: 'AAAA-MM' });
  const fim = h('input', { type: 'month', value: v.fim || '', placeholder: 'AAAA-MM' });
  const conta = h('select', {}, h('option', { value: '' }, 'Conta corrente (não sei qual)'), contas.filter((c) => c.ativo || c.id === v.conta_id).map((c) => h('option', { value: String(c.id), selected: c.id === v.conta_id }, c.apelido)));
  let cat = selectCategoria(categorias, tipo.value, v.categoria_id);
  cat.classList.add('campo-input');
  const caixaCat = h('span', {}, cat);
  tipo.addEventListener('change', () => { cat = selectCategoria(categorias, tipo.value, null); cat.classList.add('campo-input'); caixaCat.replaceChildren(cat); });
  const pessoa = seletorPessoa(pessoas, v.pessoa_id);
  const motivo = h('input', { type: 'text', value: v.motivo || '', maxlength: 300 });
  const msg = h('p', { class: 'erro', role: 'alert' });
  const campo = (rotulo, el) => h('label', { class: 'campo' }, rotulo, el);
  const blocoUma = h('div', {}, campo(curto ? 'Data (no mesmo mês)' : 'Data', data));
  const blocoTodo = h('div', {}, h('div', { class: 'linha' }, modo === 'media' ? null : h('div', { class: 'cresce' }, campo('Dia do mês', dia)),
    h('div', { class: 'cresce' }, campo('Primeiro mês', inicio))), campo('Último mês (vazio = sem prazo)', fim));
  inicio.disabled = modo === 'seguintes';
  const botoes = [['Só uma vez', false], ['Todo mês', true]].map(([rot, r]) => h('button', { type: 'button', onclick: () => { repete = r; mostrar(); } }, rot));
  const mostrar = () => {
    blocoUma.hidden = repete; blocoTodo.hidden = !repete;
    for (const el of [data]) el.disabled = repete;
    for (const el of [dia, fim]) el.disabled = !repete;
    inicio.disabled = !repete || modo === 'seguintes';
    botoes.forEach((b, i) => b.setAttribute('aria-pressed', String(repete === !!i)));
  };
  mostrar();
  const enviar = () => {
    const semValor = (modo === 'media' || v.substitui_media) && /^\s*0+([.,]0+)?\s*$/.test(valor.value);
    const centavos = semValor ? 0 : lerValor(valor.value);
    if (!centavos && !semValor) throw new Error('Valor inválido.');
    if (curto) return post(`/api/recorrencias/${v.recorrencia_id}`, { alcance: 'mes', mes, valor_centavos: centavos, data: data.value }, 'PATCH');
    const comum = { tipo: tipo.value, descricao: descricao.value.trim(), valor_centavos: centavos, conta_id: conta.value ? Number(conta.value) : null,
      categoria_id: cat.value ? Number(cat.value) : null, pessoa_id: pessoa.valor(), motivo: motivo.value.trim() || null };
    if (modo === 'previsto') return post(`/api/previstos/${v.previsto_id}`, { ...comum, data: data.value }, 'PATCH');
    if (!repete) return post('/api/previstos', { ...comum, data: data.value });
    const serie = { ...comum, dia: Number(dia.value), fim: fim.value || null, substitui_media: modo === 'media' || !!v.substitui_media };
    return modo === 'seguintes' ? post(`/api/recorrencias/${v.recorrencia_id}`, { ...serie, alcance: 'seguintes', mes }, 'PATCH') : post('/api/recorrencias', { ...serie, inicio: inicio.value });
  };
  abrirSheet(titulo || 'Novo previsto', h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      msg.textContent = '';
      try { await enviar(); } catch (err) { msg.textContent = err.message; return; }
      fecharSheet();
      toast('Previsão atualizada.');
      await aoMudar();
    },
  },
  modo === 'seguintes' ? h('p', { class: 'sec' }, `Vale de ${mesCurto(mes)} em diante. Os meses anteriores ficam como estão.`) : null,
  curto ? h('p', { class: 'sec' }, `Muda só ${mesCurto(mes)}. Os outros meses ficam como estão.`) : null,
  modo === 'media' ? h('p', { class: 'sec' }, 'Este valor entra no lugar da média, todo mês. O que já foi gasto no mês é descontado. Use 0 para não estimar este gasto.') : null,
  modo === 'novo' ? h('div', { class: 'segmentado', role: 'group', 'aria-label': 'Repetição' }, botoes) : null,
  curto || modo === 'media' ? null : campo('Tipo', tipo),
  curto ? null : campo('Descrição', descricao),
  campo('Valor (R$)', valor), blocoUma, blocoTodo,
  curto ? null : campo('Conta ou cartão', conta),
  curto ? null : campo('Categoria', caixaCat),
  curto ? null : campo('Pessoa', pessoa),
  curto || modo === 'media' ? null : campoMotivo('Motivo (opcional)', motivo, () => ({ descricao: descricao.value, tipo: tipo.value })),
  msg, h('button', { class: 'btn primario bloco', type: 'submit' }, 'Salvar')));
}

/** Tocar num previsto da Linha do Tempo: o que é e o que dá para fazer. */
export function abrirPrevisao(p, aoMudar) {
  const ref = p.ref || {};
  const v = { ...p, ...ref, mes: ref.mes || mesDe(p.data) };
  const avulso = !!ref.previsto_id, rec = !!ref.recorrencia_id, meta = rec && p.fonte === 'media';
  const abrir = (modo, titulo, extra = {}) => () => formPrevisao({ modo, titulo, v: { ...v, ...extra }, aoMudar });
  const b = (rotulo, onclick, classe = '') => h('button', { class: `btn bloco ${classe}`, type: 'button', onclick }, rotulo);
  const perguntar = (titulo, texto, ok, fn, msg) => async () => { if (await confirmar(titulo, texto, ok)) await fazer(fn, msg, aoMudar); };
  const acoes = [];
  if (avulso) {
    const u = `/api/previstos/${ref.previsto_id}`;
    acoes.push(b('Já aconteceu', () => jaAconteceu(p, u, {}, aoMudar), 'primario'), b('Editar', abrir('previsto', 'Editar previsto')),
      b('Duplicar', abrir('novo', 'Duplicar previsto', { data: somarMes(p.data) })),
      b(p.serie ? 'Excluir só este' : 'Excluir', perguntar('Excluir previsto?', `“${p.descricao}” de ${dataBr(p.data)} sai da previsão.`, 'Excluir', () => api(u, { method: 'DELETE' }), 'Previsto excluído.'), 'perigo'),
      p.serie ? b('Excluir este e os próximos', perguntar('Excluir este e os próximos?', `“${p.descricao}” sai da previsão a partir de ${dataBr(p.data)}.`, 'Excluir', () => api(u, { method: 'DELETE', params: { seguintes: 'true' } }), 'Previstos excluídos.'), 'perigo') : null);
  } else if (rec) {
    const u = `/api/recorrencias/${ref.recorrencia_id}`;
    const nome = mesCurto(v.mes);
    // na meta, o valor mostrado já desconta o que foi gasto: para editar vale o cadastrado
    const cheio = meta ? async () => { const r = (await api('/api/recorrencias')).find((x) => x.id === ref.recorrencia_id); return { ...r, ...ref, repete: true }; } : async () => ({});
    const abrirCom = (modo, titulo, extra = {}) => async () => abrir(modo, titulo, { ...(await cheio()), ...extra })();
    acoes.push(meta ? null : b('Já aconteceu', () => jaAconteceu(p, u, { mes: v.mes }, aoMudar), 'primario'),
      meta ? null : b(`Mudar só ${nome}`, abrir('mes', `${p.descricao} · ${nome}`)),
      b(`Mudar de ${nome} em diante`, async () => { const r = (await api('/api/recorrencias')).find((x) => x.id === ref.recorrencia_id); formPrevisao({ modo: 'seguintes', titulo: 'Mudar deste mês em diante', v: { ...r, ...ref }, aoMudar }); }),
      meta ? null : b('Duplicar', abrirCom('novo', 'Duplicar', { repete: true, inicio: v.mes, dia: Number(p.data.slice(8, 10)) })),
      b(meta ? `Voltar para a média em ${nome}` : `Pular ${nome}`, () => fazer(() => post(`${u}/pular`, { mes: v.mes }), meta ? `${nome} volta a usar a média.` : `${nome} fica sem esta conta.`, aoMudar)),
      b(`Encerrar a partir de ${nome}`, perguntar('Encerrar?', `“${p.descricao}” deixa de aparecer a partir de ${nome}. O que já passou continua guardado.`, 'Encerrar', () => post(`${u}/encerrar`, { mes: v.mes }), 'Encerrada.'), 'perigo'));
  } else if (p.fonte === 'salario') {
    acoes.push(b('Cadastrar como fixo', abrir('novo', 'Salário fixo', { repete: true, descricao: 'Salário', inicio: v.mes, dia: Number(p.data.slice(8, 10)) }), 'primario'));
  } else {
    acoes.push(b('Definir meu valor', abrir('media', 'Definir meu valor', { repete: true, valor_centavos: null, inicio: v.mes, dia: 1 }), 'primario'));
  }
  const meses = Object.entries(ref.meses || {});
  abrirSheet(p.descricao, h('div', {},
    h('p', {}, h('b', { class: 'num' }, `${p.tipo === 'entrada' ? '+' : '−'} ${moeda(p.valor_centavos)}`), ' ', etiqueta(p.estado)),
    h('p', { class: 'sec' }, juntar(p.fonte === 'media' ? mesCurto(mesDe(p.data)) : dataBr(p.data), p.conta, p.pessoa || 'Sem pessoa', p.categoria || 'Sem categoria', p.motivo)),
    p.porque ? h('p', { class: 'sec' }, `Como foi calculado: ${p.porque}.`) : null,
    meses.length ? h('ul', { class: 'lista' }, meses.map(([m, x]) => h('li', { class: 'linha entre' }, h('span', {}, `Gasto em ${mesCurto(m)}`), h('span', { class: 'num' }, moeda(x))))) : null,
    meses.length ? h('p', { class: 'sec pequeno' }, 'O valor acima desconta o que já foi gasto no mês e os previstos da mesma categoria. Se parte costuma ser no cartão, ela aparece separada.') : null,
    p.origem === 'extrato' ? h('p', { class: 'sec pequeno' }, 'Veio dos lançamentos futuros do extrato. Um extrato mais novo substitui estes.') : null,
    h('div', { class: 'botoes-pilha' }, acoes.filter(Boolean))));
}
export const etiqueta = (estado) => h('span', { class: `chip ${estado === 'estimado' ? 'pendente' : ''}` }, estado === 'estimado' ? '≈ Estimado' : 'Previsto');
const somarMes = (data) => { const m = somaMes(mesDe(data), 1); const fim = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate(); return `${m}-${String(Math.min(+data.slice(8, 10), fim)).padStart(2, '0')}`; };

/** Liga o previsto ao lançamento de verdade (sem criar outro) ou, se ele não vem no extrato, cria um. */
async function jaAconteceu(p, url, extra, aoMudar) {
  abrirSheet('Já aconteceu', carregando());
  const caixa = document.getElementById('sheet-corpo');
  let cs;
  try { cs = await api('/api/previstos/candidatos', { params: { tipo: p.tipo, data: p.data, valor: p.valor_centavos } }); } catch (e) { caixa.replaceChildren(erroBox(e)); return; }
  const ligar = (json, msg) => fazer(() => post(`${url}/realizar`, { ...extra, ...json }), msg, aoMudar);
  const valor = h('input', { type: 'text', inputmode: 'decimal', required: true, value: reais(p.valor_centavos) });
  const data = h('input', { type: 'date', required: true, max: hojeIso(), value: p.data > hojeIso() ? hojeIso() : p.data });
  caixa.replaceChildren(h('p', { class: 'sec' }, `Qual lançamento é “${p.descricao}” (${moeda(p.valor_centavos)})? Ele sai da previsão e nada é somado de novo.`),
    cs.length ? h('ul', { class: 'lista' }, cs.map((l) => h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => ligar({ lancamento_id: l.id }, 'Ligado ao lançamento.') },
      h('span', { class: 'cresce' }, h('span', { class: 'desc bloco-sub' }, l.descricao), h('span', { class: 'sec pequeno bloco-sub' }, juntar(dataBr(l.data), l.conta, l.pessoa, l.categoria))),
      h('b', { class: 'num' }, moeda(l.valor_centavos)))))) : h('p', {}, 'Nenhum lançamento por perto dessa data.'),
    h('details', { class: 'card' }, h('summary', {}, 'Não está na lista: criar o lançamento'),
      h('p', { class: 'aviso' }, 'Use só para o que não vem no extrato, como dinheiro vivo. Se vier no extrato depois, ficaria em dobro.'),
      h('form', { onsubmit: (e) => { e.preventDefault(); const c = lerValor(valor.value); if (!c) { toast('Valor inválido.'); return; } ligar({ data: data.value, valor_centavos: c }, 'Lançamento criado.'); } },
        h('label', { class: 'campo' }, 'Valor (R$)', valor), h('label', { class: 'campo' }, 'Data', data), h('button', { class: 'btn bloco', type: 'submit' }, 'Criar lançamento'))));
}

// ---- tela "Contas que se repetem" ----
export async function viewRepetem(main) {
  const corpo = h('div', {}, carregando());
  main.append(corpo);
  const desenhar = async () => {
    let rs, ss;
    try { [rs, ss] = await Promise.all([api('/api/recorrencias'), api('/api/recorrencias/sugestoes')]); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const ativas = rs.filter((r) => !r.encerrada).sort((a, b) => a.tipo.localeCompare(b.tipo) || a.dia - b.dia);
    corpo.replaceChildren(sugestoes(ss, desenhar), cadastradas(ativas, desenhar),
      h('button', { class: 'btn primario bloco', type: 'button', onclick: () => formPrevisao({ titulo: 'Nova conta que se repete', v: { repete: true }, aoMudar: desenhar }) }, '+ Adicionar'),
      h('p', { class: 'sec pequeno' }, '13º, férias e PLR: use “+ Previsto” na Linha do Tempo, com “Só uma vez” e a data em que deve entrar.'));
  };
  await desenhar();
}

function sugestoes(ss, desenhar) {
  if (!ss.length) return h('section', { class: 'card' }, h('h2', {}, 'Sugestões do histórico'), h('p', { class: 'sec' }, 'Nenhuma por enquanto. O app sugere quando algo aparece em 2 meses ou mais, em dias e valores parecidos.'));
  const proximo = somaMes(mesDe(hojeIso()), 1);
  return h('section', { class: 'card' }, h('h2', {}, `Sugestões do histórico (${ss.length})`),
    h('p', { class: 'sec' }, 'Parecem se repetir todo mês. Nada é cadastrado até você conferir e salvar cada uma.'),
    h('ul', { class: 'lista' }, ss.map((s) => h('li', {}, h('button', { class: 'item', type: 'button',
      onclick: () => formPrevisao({ titulo: 'Conferir e salvar', v: { ...s, repete: true, inicio: proximo }, aoMudar: desenhar }) },
    h('span', { class: 'cresce' }, h('span', { class: 'desc bloco-sub' }, s.descricao),
      h('span', { class: 'sec pequeno bloco-sub' }, juntar(`dia ${s.dia}`, s.conta, s.pessoa, s.categoria)),
      h('span', { class: 'sec pequeno bloco-sub' }, `apareceu em ${s.meses.map(mesCurto).join(', ')}${s.menor !== s.maior ? ` · de ${moeda(s.menor)} a ${moeda(s.maior)}` : ''}`)),
    h('b', { class: `num ${s.tipo === 'entrada' ? 'entrada-tx' : ''}` }, moeda(s.valor_centavos)))))));
}

function cadastradas(rs, desenhar) {
  const agora = mesDe(hojeIso());
  return h('section', { class: 'card' }, h('h2', {}, 'Cadastradas'), rs.length ? h('ul', { class: 'lista' }, rs.map((r) => {
    const mes = r.inicio > agora ? r.inicio : agora;
    const periodo = r.fim ? `até ${mesCurto(r.fim)}` : r.inicio > agora ? `a partir de ${mesCurto(r.inicio)}` : 'sem prazo';
    const pulados = Object.entries(r.excecoes || {}).filter(([m, e]) => e.pular && m >= agora).map(([m]) => m);
    const ligados = Object.entries(r.excecoes || {}).filter(([, e]) => e.lancamento_id).map(([m]) => m);
    return h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => abrirSheet(r.descricao, h('div', {},
      h('p', { class: 'sec' }, juntar(r.substitui_media ? 'no lugar da média' : `todo dia ${r.dia}`, periodo, r.conta, r.pessoa, r.categoria, r.motivo)),
      h('div', { class: 'botoes-pilha' },
        h('button', { class: 'btn bloco', type: 'button', onclick: () => formPrevisao({ modo: 'seguintes', titulo: `Mudar de ${mesCurto(mes)} em diante`, v: { ...r, recorrencia_id: r.id, mes }, aoMudar: desenhar }) }, `Mudar de ${mesCurto(mes)} em diante`),
        pulados.map((m) => h('button', { class: 'btn bloco', type: 'button', onclick: () => fazer(() => post(`/api/recorrencias/${r.id}/pular`, { mes: m, pular: false }), `${mesCurto(m)} voltou.`, desenhar) }, `Voltar a contar ${mesCurto(m)}`)),
        ligados.map((m) => h('button', { class: 'btn bloco', type: 'button', onclick: () => fazer(() => post(`/api/recorrencias/${r.id}/realizar`, { mes: m, lancamento_id: null }), 'Desfeito. O lançamento continua guardado.', desenhar) }, `Desfazer “já aconteceu” de ${mesCurto(m)}`)),
        h('button', { class: 'btn bloco perigo', type: 'button', onclick: async () => { if (await confirmar('Encerrar?', `“${r.descricao}” deixa de aparecer na previsão a partir de ${mesCurto(mes)}. O que já passou continua guardado.`, 'Encerrar')) await fazer(() => post(`/api/recorrencias/${r.id}/encerrar`, { mes }), 'Encerrada.', desenhar); } }, `Encerrar a partir de ${mesCurto(mes)}`)))) },
    h('span', { class: 'cresce' }, h('span', { class: 'desc bloco-sub' }, r.descricao), h('span', { class: 'sec pequeno bloco-sub' }, juntar(r.substitui_media ? 'no lugar da média' : `dia ${r.dia}`, periodo, r.pessoa, r.categoria))),
    h('b', { class: `num ${r.tipo === 'entrada' ? 'entrada-tx' : ''}` }, moeda(r.valor_centavos))));
  })) : h('p', { class: 'sec' }, 'Nenhuma ainda.'));
}
