// Central de Importação: escolha um ou vários arquivos (PDF, OFX, CSV, XLSX). Cada um é lido aqui no celular e
// aparece para REVISÃO antes de gravar: conferência (somas, período, avisos), o que é novo, o que já existe e
// possíveis duplicidades. Você pode desmarcar itens e corrigir data, valor e descrição. Só grava ao confirmar.
import { api, cadastros } from '../api.js';
import { atualizarBadge } from '../app.js';
import { confirmar, dataBr, h, lerValor, moeda, pedir, toast } from '../ui.js';
import { quemUsa } from './editor.js';

const SITUACAO = {
  novo: ['Novo', 'st-confirmado'],
  possivel_duplicidade: ['Possível duplicidade', 'st-pendente'],
  ignorado_antes: ['Deixado de fora antes', 'st-pendente'],
  ja_existe: ['Já existe', ''],
};
const TIPO_DOC = { extrato_conta: 'Extrato de conta', fatura_cartao: 'Fatura de cartão', planilha: 'Planilha' };

export async function viewImportar(main) {
  const conta = h('select', { required: true });
  let contas = [];
  const preencherContas = async (selecionar = null) => {
    contas = (await cadastros(true)).contas.filter((c) => c.ativo);
    const atual = selecionar || conta.value;
    conta.replaceChildren(...contas.map((c) => h('option', { value: c.id, selected: String(c.id) === String(atual) },
      `${c.apelido} (${c.tipo === 'cartao' ? 'cartão' : 'conta'})`)));
  };
  await preencherContas();
  const novaConta = async (tipo = 'cartao') => {
    const r = await pedir('Nova conta ou cartão', [
      { nome: 'apelido', rotulo: 'Nome (ex.: Cartão Itaú Gold)' },
      { nome: 'tipo', rotulo: 'Tipo', valor: tipo, opcoes: [['cartao', 'Cartão de crédito'], ['conta', 'Conta corrente']] },
    ]);
    if (!r) return null;
    try {
      const c = await api('/api/contas', { method: 'POST', json: r });
      await preencherContas(c.id);
      toast(`'${c.apelido}' cadastrado.`);
      return c;
    } catch (e) { toast(e.message); return null; }
  };

  const arquivos = h('input', { type: 'file', multiple: true, accept: '.ofx,.qfx,.csv,.txt,.pdf,.xlsx,.xls' });
  const filaEl = h('div', {});
  const revisaoEl = h('div', {});
  const hist = h('div', {});
  const fila = [];
  let emRevisao = null;

  const lerUm = async (item, extra = {}) => {
    const form = new FormData();
    form.append('arquivo', item.file);
    form.append('conta_id', extra.conta_id || conta.value);
    if (extra.mapeamento) form.append('mapeamento', JSON.stringify(extra.mapeamento));
    item.estado = 'lendo'; item.erro = null; desenharFila();
    try {
      item.previa = await api('/api/importar/previa', { method: 'POST', form });
      item.estado = 'lido';
    } catch (e) {
      item.estado = 'erro'; item.erro = e;
    }
    desenharFila();
  };

  const lerTodos = async () => {
    const novos = [...arquivos.files].map((file) => ({ file, estado: 'na fila' }));
    if (!novos.length) return;
    fila.push(...novos);
    arquivos.value = '';
    for (const item of novos) await lerUm(item);
    const primeiro = fila.find((x) => x.estado === 'lido');
    if (primeiro && !emRevisao) revisar(primeiro);
  };

  function desenharFila() {
    if (!fila.length) { filaEl.replaceChildren(); return; }
    filaEl.replaceChildren(h('section', { class: 'card' }, h('h2', {}, 'Arquivos'),
      h('ul', { class: 'lista' }, fila.map((item) => {
        let estado, acao = null;
        if (item.estado === 'lido') {
          estado = `${TIPO_DOC[item.previa.tipo_documento] || 'Arquivo'} · ${item.previa.conta} · ${item.previa.conferencia.novos} novo(s)`;
          acao = h('button', { class: 'btn link', type: 'button', onclick: () => revisar(item) }, 'Revisar');
        } else if (item.estado === 'importado') estado = `Importado: ${item.resultado.novos} lançamento(s)`;
        else if (item.estado === 'descartado') estado = 'Descartado (nada gravado)';
        else if (item.estado === 'erro') {
          const c = item.erro.corpo || {};
          estado = item.erro.message;
          if (c.precisa_mapeamento) {
            estado = 'Preciso saber qual coluna é qual.';
            acao = h('button', { class: 'btn link', type: 'button', onclick: () => revisaoEl.replaceChildren(
              formMapeamento(c.colunas, async (m) => { revisaoEl.replaceChildren(); await lerUm(item, { mapeamento: m }); if (item.estado === 'lido') revisar(item); })) }, 'Indicar colunas');
          } else if (c.tipo_arquivo) {
            acao = h('button', { class: 'btn link', type: 'button', onclick: async () => {
              const nova = await novaConta(c.tipo_arquivo);
              if (nova) { await lerUm(item, { conta_id: nova.id }); if (item.estado === 'lido') revisar(item); }
            } }, c.tipo_arquivo === 'cartao' ? '+ Cadastrar o cartão' : '+ Cadastrar a conta');
          }
        } else estado = item.estado === 'lendo' ? 'Lendo…' : 'Na fila';
        return h('li', { class: 'linha entre item' },
          h('div', { class: 'cresce' }, h('div', { class: 'desc' }, item.file.name),
            h('div', { class: `pequeno ${item.estado === 'erro' ? 'erro' : 'sec'}` }, estado)), acao);
      }))));
  }

  function revisar(item) {
    emRevisao = item;
    revisaoEl.replaceChildren(telaRevisao(item, contas, {
      trocarConta: async (id) => {
        try { item.previa = await api(`/api/importar/previa/${item.previa.token}`, { method: 'PATCH', json: { conta_id: Number(id) } }); }
        catch (e) { toast(e.message); }
        desenharFila(); revisar(item);
      },
      concluir: (r) => {
        item.estado = 'importado'; item.resultado = r; emRevisao = null; desenharFila();
        atualizarBadge(); historico(hist);
        const proximo = fila.find((x) => x.estado === 'lido');
        revisaoEl.replaceChildren(resumo(r, proximo ? () => revisar(proximo) : null));
        revisaoEl.scrollIntoView({ behavior: 'smooth' });
      },
      descartar: async () => {
        await api(`/api/importar/previa/${item.previa.token}`, { method: 'DELETE' }).catch(() => null);
        item.estado = 'descartado'; emRevisao = null; desenharFila(); revisaoEl.replaceChildren();
        const proximo = fila.find((x) => x.estado === 'lido');
        if (proximo) revisar(proximo);
      },
      expirou: () => { emRevisao = null; item.estado = 'erro'; item.erro = new Error('A revisão expirou. Escolha o arquivo de novo.'); desenharFila(); revisaoEl.replaceChildren(); },
    }));
    revisaoEl.scrollIntoView({ behavior: 'smooth' });
  }

  main.append(
    h('section', { class: 'card' },
      h('h2', {}, 'Central de Importação'),
      h('label', { class: 'campo' }, 'Conta ou cartão (se o arquivo não disser qual é)', conta),
      h('button', { class: 'btn link', type: 'button', onclick: () => novaConta() }, '+ Nova conta ou cartão'),
      h('label', { class: 'campo' }, 'Arquivos (PDF do Itaú, OFX, CSV ou planilha .xlsx). Pode escolher vários.', arquivos),
      h('button', { class: 'btn primario bloco', type: 'button', onclick: lerTodos }, 'Ler arquivos'),
      h('p', { class: 'sec pequeno' },
        'Nada é gravado antes da sua revisão. Os arquivos são lidos aqui no celular, não são enviados para lugar nenhum e não ficam guardados ',
        '(só ficam os lançamentos e os dados do documento: nome, período, totais). CPF, agência, conta e número de cartão são mascarados. ',
        'O que já existe nunca é alterado.')),
    filaEl, revisaoEl,
    h('section', { class: 'card' }, h('h2', {}, 'Documentos importados'), hist));
  historico(hist);
}

function telaRevisao(item, contas, acoes) {
  const p = item.previa;
  const c = p.conferencia;
  const escolhas = new Map(); // i -> {incluir, data, valor_centavos, descricao}
  const marcado = (x) => (escolhas.get(x.i)?.incluir ?? x.situacao === 'novo');
  const alternaveis = p.itens.filter((x) => x.situacao !== 'ja_existe');
  let filtro = c.possiveis_duplicidades ? 'possivel_duplicidade' : 'todos';
  const listaEl = h('ul', { class: 'lista revisao' });
  const btnImportar = h('button', { class: 'btn primario cresce', type: 'button' });
  const atualizarBotao = () => {
    const n = alternaveis.filter(marcado).length;
    btnImportar.textContent = n ? `Importar ${n} lançamento(s)` : 'Nada marcado';
    btnImportar.disabled = !n && !c.saldo && !c.futuros && !c.previstos;
    if (!n && (c.saldo || c.futuros || c.previstos)) btnImportar.textContent = 'Gravar só saldo e previstos';
  };
  const linhaItem = (x) => {
    const e = escolhas.get(x.i) || {};
    const valor = e.valor_centavos ?? x.valor;
    const ck = h('input', { type: 'checkbox', checked: marcado(x), disabled: x.situacao === 'ja_existe',
      'aria-label': `Importar ${x.descricao}`,
      onchange: () => { escolhas.set(x.i, { ...(escolhas.get(x.i) || {}), incluir: ck.checked }); atualizarBotao(); } });
    const [rot, cls] = SITUACAO[x.situacao];
    const corrigir = x.situacao === 'ja_existe' ? null : h('button', { class: 'btn link pequeno', type: 'button', onclick: async () => {
      const r = await pedir('Corrigir antes de importar', [
        { nome: 'data', rotulo: 'Data', tipo: 'date', valor: e.data || x.data },
        { nome: 'descricao', rotulo: 'Descrição', valor: e.descricao || x.descricao },
        { nome: 'valor', rotulo: `Valor (${valor < 0 ? 'saída' : 'entrada'})`, valor: (Math.abs(valor) / 100).toFixed(2).replace('.', ',') },
      ], 'Usar estes dados');
      if (!r) return;
      const v = lerValor(r.valor);
      if (!Number.isFinite(v) || !v) { toast('Valor inválido.'); return; }
      escolhas.set(x.i, { ...(escolhas.get(x.i) || {}), incluir: true, data: r.data, descricao: r.descricao, valor_centavos: Math.sign(x.valor) * v });
      desenharLista(); atualizarBotao();
    } }, 'Corrigir');
    return h('li', { class: `item-revisao${x.situacao === 'ja_existe' ? ' apagado' : ''}` },
      h('label', { class: 'linha item' }, ck,
        h('div', { class: 'cresce' },
          h('div', { class: 'desc' }, e.descricao || x.descricao),
          h('div', { class: 'sec pequeno' }, dataBr(e.data || x.data), ' · ', h('span', { class: `etiqueta ${cls}` }, rot),
            e.descricao || e.data || e.valor_centavos !== undefined ? h('span', { class: 'etiqueta st-revisado' }, ' corrigido') : null),
          x.motivo ? h('div', { class: 'sec pequeno' }, x.motivo) : null),
        h('div', { class: `num direita ${valor > 0 ? 'entrada-tx' : ''}` }, moeda(valor))),
      corrigir);
  };
  const filtrados = () => (filtro === 'todos' ? p.itens : p.itens.filter((x) => x.situacao === filtro));
  const desenharLista = () => {
    const xs = filtrados();
    listaEl.replaceChildren(...(xs.length ? xs.map(linhaItem) : [h('li', { class: 'vazio' }, 'Nada aqui.')]));
  };
  const filtros = [['todos', `Todos (${p.itens.length})`], ['novo', `Novos (${c.novos})`],
    ['possivel_duplicidade', `Possível duplicidade (${c.possiveis_duplicidades})`],
    ['ignorado_antes', `Deixados de fora antes (${c.ignorados_antes})`], ['ja_existe', `Já existem (${c.ja_existem})`]]
    .filter(([k], i) => i === 0 || (k === 'novo' ? c.novos : k === 'possivel_duplicidade' ? c.possiveis_duplicidades : k === 'ignorado_antes' ? c.ignorados_antes : c.ja_existem));
  const seg = h('div', { class: 'segmentado' }, filtros.map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(filtro === k),
    onclick: (ev) => { filtro = k; seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === ev.currentTarget))); desenharLista(); } }, t)));
  desenharLista(); atualizarBotao();

  const selConta = h('select', { onchange: () => acoes.trocarConta(selConta.value) },
    contas.map((x) => h('option', { value: x.id, selected: x.id === p.conta_id }, `${x.apelido} (${x.tipo === 'cartao' ? 'cartão' : 'conta'})`)));
  btnImportar.onclick = async () => {
    btnImportar.disabled = true; btnImportar.textContent = 'Gravando…';
    const itens = alternaveis.map((x) => ({ i: x.i, incluir: marcado(x), ...(escolhas.get(x.i) || {}) }));
    try {
      const r = await api(`/api/importar/previa/${p.token}/confirmar`, { method: 'POST', json: { itens, quem: quemUsa() } });
      acoes.concluir(r);
    } catch (e) {
      if (e.status === 410) acoes.expirou(); else { toast(e.message); atualizarBotao(); }
    }
  };
  const marcarTodos = (v) => { for (const x of alternaveis) escolhas.set(x.i, { ...(escolhas.get(x.i) || {}), incluir: v }); desenharLista(); atualizarBotao(); };
  const linhaConf = (rot, val, cls = '') => h('li', { class: 'linha entre' }, h('span', {}, rot), h('b', { class: `num ${cls}` }, val));

  return h('section', { class: 'card revisao-doc' },
    h('h2', {}, `Revisão: ${p.nome_arquivo}`),
    h('p', { class: 'sec pequeno' }, `${TIPO_DOC[p.tipo_documento] || 'Arquivo'} · ${p.formato.toUpperCase()}`),
    h('label', { class: 'campo' }, 'Conta ou cartão', selConta),
    p.conta_trocada ? h('p', { class: 'sec pequeno' }, `O arquivo é de ${p.tipo_documento === 'fatura_cartao' ? 'cartão' : 'conta corrente'}: escolhi "${p.conta}". Troque acima se não for.`) : null,
    p.ja_importado_em ? h('p', { class: 'aviso' }, `Este mesmo arquivo já foi importado em ${new Date(p.ja_importado_em).toLocaleDateString('pt-BR')}. Só entra o que ainda não existe.`) : null,
    h('h3', {}, 'Conferência'),
    h('ul', { class: 'indicadores' },
      linhaConf('Lançamentos lidos', String(c.lidos)),
      c.periodo_inicio ? linhaConf('Período', `${dataBr(c.periodo_inicio)} a ${dataBr(c.periodo_fim)}`) : null,
      linhaConf('Entradas', moeda(c.entradas), 'pos'),
      linhaConf('Saídas', moeda(-c.saidas), 'neg'),
      c.saldo ? linhaConf(`Saldo informado em ${dataBr(c.saldo.data)}`, moeda(c.saldo.valor_centavos), c.saldo.valor_centavos < 0 ? 'neg' : 'pos') : null,
      c.futuros ? linhaConf('Lançamentos futuros (vão para a Previsão)', String(c.futuros)) : null,
      c.previstos ? linhaConf('Faturas/previstos no arquivo', String(c.previstos)) : null,
      c.ignorados_pelo_leitor ? linhaConf('Linhas que não são lançamento (saldo, cabeçalho…)', String(c.ignorados_pelo_leitor)) : null),
    c.avisos.length ? h('ul', { class: 'aviso' }, c.avisos.map((a) => h('li', {}, a))) : h('p', { class: 'pos pequeno' }, '✔ Nenhum problema encontrado na leitura.'),
    c.possiveis_duplicidades ? h('p', { class: 'aviso' }, `${c.possiveis_duplicidades} possível(is) duplicidade(s): parecem com lançamentos que já existem. Ficam de fora, a não ser que você marque.`) : null,
    h('h3', {}, 'Lançamentos'),
    seg,
    alternaveis.length ? h('div', { class: 'linha' },
      h('button', { class: 'btn link', type: 'button', onclick: () => marcarTodos(true) }, 'Marcar todos'),
      h('button', { class: 'btn link', type: 'button', onclick: () => marcarTodos(false) }, 'Desmarcar todos')) : null,
    listaEl,
    h('div', { class: 'linha botoes-revisao' },
      h('button', { class: 'btn', type: 'button', onclick: acoes.descartar }, 'Descartar'), btnImportar));
}

function resumo(r, proximo) {
  return h('section', { class: 'card' },
    h('h2', {}, `Importado — ${r.conta}`),
    h('div', { class: 'resumo-imp' },
      h('div', {}, h('b', {}, String(r.lidos)), h('span', {}, 'lidos')),
      h('div', {}, h('b', {}, String(r.existentes)), h('span', {}, 'já existiam')),
      h('div', {}, h('b', {}, String(r.novos)), h('span', {}, 'importados'))),
    r.deixados_de_fora ? h('p', { class: 'sec' }, `${r.deixados_de_fora} deixado(s) de fora por você (ficam anotados; não voltam marcados se importar de novo).`) : null,
    r.corrigidos ? h('p', { class: 'sec' }, `${r.corrigidos} corrigido(s) na revisão.`) : null,
    h('p', {}, `${r.classificados_por_regra} identificado(s) automaticamente por regra · `, h('strong', {}, `${r.pendentes} a identificar`)),
    r.avisos.length ? h('ul', { class: 'aviso' }, r.avisos.map((a) => h('li', {}, a))) : null,
    r.parcelas_criadas ? h('p', {}, `${r.parcelas_criadas} parcela(s) de compras parceladas criada(s) nos outros meses.`) : null,
    r.saldo ? h('p', {}, `Saldo da conta em ${dataBr(r.saldo.data)}: `, h('strong', { class: 'num' }, moeda(r.saldo.valor_centavos)),
      ` · ${r.previstos} lançamento(s) futuro(s) na previsão.`)
      : r.previstos ? h('p', {}, `${r.previstos} previsto(s) (faturas e lançamentos futuros) incluído(s) na previsão.`) : null,
    proximo ? h('button', { class: 'btn bloco', type: 'button', onclick: proximo }, 'Revisar o próximo arquivo') : null,
    r.pendentes ? h('a', { class: 'btn primario bloco', href: '#/identificar' }, 'Identificar agora') : null);
}

function formMapeamento(colunas, enviar) {
  const sel = (rot, obrig = false) => {
    const s = h('select', {}, obrig ? null : h('option', { value: '' }, '— nenhuma —'),
      colunas.map((c, i) => h('option', { value: c }, c || `(coluna ${i + 1})`)));
    return [s, h('label', { class: 'campo' }, rot, s)];
  };
  const [data, l1] = sel('Data', true);
  const [desc, l2] = sel('Descrição', true);
  const [valor, l3] = sel('Valor (com sinal)');
  const [cred, l4] = sel('ou: coluna de Crédito/Entrada');
  const [deb, l5] = sel('e coluna de Débito/Saída');
  const inverter = h('input', { type: 'checkbox' });
  const msg = h('p', { class: 'erro', role: 'alert' });
  return h('form', {
    class: 'card',
    onsubmit: (e) => {
      e.preventDefault();
      if (!valor.value && !(cred.value && deb.value)) { msg.textContent = 'Escolha a coluna de valor (ou crédito e débito).'; return; }
      enviar({
        data: data.value, descricao: desc.value, valor: valor.value || null,
        credito: cred.value || null, debito: deb.value || null, inverter_sinal: inverter.checked,
      });
    },
  },
  h('h2', {}, 'Qual coluna é qual?'),
  h('p', { class: 'sec' }, 'Não reconheci as colunas desta planilha. Indique uma vez; fica salvo para esta conta.'),
  l1, l2, l3, l4, l5,
  h('label', { class: 'linha campo' }, inverter, 'Gastos aparecem como valores positivos (comum em cartão)'),
  msg, h('button', { class: 'btn primario bloco', type: 'submit' }, 'Ler com estas colunas'));
}

async function historico(alvo) {
  try {
    const docs = await api('/api/documentos');
    if (!docs.length) { alvo.replaceChildren(h('p', { class: 'vazio' }, 'Nenhum documento importado ainda.')); return; }
    const ST = { importado: '', com_divergencia: ' · ⚠ com divergência', desfeito: ' · desfeito' };
    alvo.replaceChildren(h('ul', { class: 'lista' }, docs.slice(0, 15).map((d) => h('li', { class: `item${d.status === 'desfeito' ? ' apagado' : ''}` },
      h('div', { class: 'cresce' },
        h('div', { class: 'desc' }, d.nome_arquivo || d.formato.toUpperCase()),
        h('div', { class: 'sec pequeno' }, [TIPO_DOC[d.tipo_documento], d.conta,
          d.periodo_inicio ? `${dataBr(d.periodo_inicio)} a ${dataBr(d.periodo_fim)}` : null].filter(Boolean).join(' · ')),
        h('div', { class: 'sec pequeno' }, `${new Date(d.importado_em).toLocaleString('pt-BR')}${d.quem_importou ? ` por ${d.quem_importou}` : ''} · `,
          `${d.importados} importado(s)${d.deixados_de_fora ? `, ${d.deixados_de_fora} de fora` : ''}${ST[d.status] || ''}`)),
      d.status === 'desfeito' ? null : h('button', {
        class: 'btn link perigo', type: 'button',
        onclick: async () => {
          if (!await confirmar('Desfazer importação?',
            `Os ${d.importados} lançamento(s) que "${d.nome_arquivo}" trouxe serão apagados, inclusive se você já os identificou. Lançamentos que já existiam antes não mudam.`,
            'Desfazer')) return;
          try {
            const r = await api(`/api/importacoes/${d.importacao_id}`, { method: 'DELETE' });
            toast(`${r.removidos} lançamento(s) apagado(s).`);
            atualizarBadge();
            historico(alvo);
          } catch (e) { toast(e.message); }
        },
      }, 'Desfazer')))));
  } catch { /* ignora */ }
}
