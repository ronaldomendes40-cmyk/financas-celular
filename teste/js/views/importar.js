// Importação de extrato de qualquer formato (OFX, CSV, TXT, XLSX, XLS, PDF ou foto) com resumo e mapeamento de colunas.
import { api, cadastros } from '../api.js';
import { atualizarBadge } from '../app.js';
import { confirmar, dataBr, h, moeda, pedir, toast } from '../ui.js';

const COMO = {
  leitor: 'leitor próprio do banco', cabecalho: 'colunas reconhecidas pelo nome', conteudo: 'colunas deduzidas pelo conteúdo',
  modelo: 'modelo salvo por você', mapeamento: 'colunas indicadas por você',
};
// Campos que podem ser apontados no mapeamento manual
const CAMPOS_MAPA = [
  ['', '— ignorar —'], ['data', 'Data'], ['descricao', 'Descrição / estabelecimento'], ['valor', 'Valor (com sinal)'],
  ['debito', 'Débito / saída'], ['credito', 'Crédito / entrada'], ['dc', 'D/C (débito ou crédito)'], ['tipo_transacao', 'Tipo do lançamento'],
  ['parcela', 'Parcela'], ['cartao_final', 'Final do cartão'], ['cartao_tipo', 'Tipo do cartão (físico/virtual)'],
  ['titular', 'Titular / nome'], ['titularidade', 'Titular ou adicional'], ['cidade', 'Cidade'], ['saldo', 'Saldo (não é lançamento)'],
];


export async function viewImportar(main) {
  const conta = h('select', { required: true });
  const preencherContas = async (selecionar = null) => {
    const { contas } = await cadastros(true);
    const atual = selecionar || conta.value;
    conta.replaceChildren(...contas.filter((c) => c.ativo).map((c) => h('option', { value: c.id, selected: String(c.id) === String(atual) },
      `${c.apelido} (${c.tipo === 'cartao' ? 'cartão' : 'conta'})`)));
  };
  await preencherContas();
  const novaConta = async (tipo = 'cartao') => {
    const r = await pedir('Nova conta ou cartão', [
      { nome: 'apelido', rotulo: 'Nome (ex.: Cartão Itaú Gold)' },
      { nome: 'tipo', rotulo: 'Tipo', valor: tipo, opcoes: [['cartao', 'Cartão de crédito'], ['conta', 'Conta corrente']] },
    ]);
    if (!r) return;
    try {
      const c = await api('/api/contas', { method: 'POST', json: r });
      await preencherContas(c.id);
      msg.replaceChildren();
      toast(`'${c.apelido}' cadastrado e selecionado.`);
    } catch (e) { toast(e.message); }
  };
  const arquivo = h('input', { type: 'file', accept: '.ofx,.qfx,.csv,.tsv,.txt,.pdf,.xlsx,.xls,.png,.jpg,.jpeg,.webp,image/*', required: true });
  const msg = h('div', { role: 'alert' });
  const resultado = h('div', {});
  const btn = h('button', { class: 'btn primario bloco', type: 'submit' }, 'Importar');

  const enviar = async (mapeamento) => {
    const f = arquivo.files[0];
    if (!f) return;
    const form = new FormData();
    form.append('arquivo', f);
    form.append('conta_id', conta.value);
    if (mapeamento) form.append('mapeamento', JSON.stringify(mapeamento));
    btn.disabled = true;
    btn.textContent = 'Lendo arquivo…';
    msg.replaceChildren();
    resultado.replaceChildren();
    // OCR (PDF escaneado/foto) demora: mostra o andamento
    const progresso = (ev) => { btn.textContent = `Lendo a imagem (OCR) ${Math.round(ev.detail * 100)}%…`; };
    window.addEventListener('ocr-progresso', progresso);
    try {
      const r = await api('/api/importar', { method: 'POST', form });
      resultado.replaceChildren(resumo(r));
      arquivo.value = '';
      atualizarBadge();
      historico(hist);
    } catch (e) {
      if (e.corpo && e.corpo.precisa_mapeamento && e.corpo.sem_linhas) {
        resultado.replaceChildren(previaTexto(f.name, e.corpo.previa));
      } else if (e.corpo && e.corpo.precisa_mapeamento) {
        resultado.replaceChildren(formMapeamento({ previa: e.corpo.previa || [e.corpo.colunas || []], sugestao: e.corpo.sugestao, cabecalho: e.corpo.cabecalho ?? -1, nome: f.name }, enviar));
        resultado.scrollIntoView({ behavior: 'smooth' });
      } else if (e.corpo && e.corpo.tipo_arquivo) {
        const tipo = e.corpo.tipo_arquivo;
        msg.replaceChildren(h('p', { class: 'erro' }, e.message),
          h('button', { class: 'btn bloco', type: 'button', onclick: () => novaConta(tipo) },
            tipo === 'cartao' ? '+ Cadastrar o cartão agora' : '+ Cadastrar a conta agora'));
      } else {
        msg.replaceChildren(h('p', { class: 'erro' }, e.message));
      }
    } finally {
      window.removeEventListener('ocr-progresso', progresso);
      btn.disabled = false;
      btn.textContent = 'Importar';
    }
  };

  const hist = h('div', {});
  main.append(
    h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); enviar(null); } },
      h('label', { class: 'campo' }, 'Conta ou cartão do extrato', conta),
      h('button', { class: 'btn link', type: 'button', onclick: () => novaConta() }, '+ Nova conta ou cartão'),
      h('label', { class: 'campo' }, 'Arquivo de qualquer banco: OFX, CSV, TXT, planilha (.xlsx/.xls), PDF ou foto do extrato', arquivo),
      msg, btn,
      h('p', { class: 'sec pequeno' },
        'O arquivo é lido aqui mesmo no celular, não é enviado para lugar nenhum e nada dele fica salvo. CPF, agência, conta e número de cartão são mascarados. ',
        'Lançamentos já existentes não são alterados — inclusive os que você já classificou. ',
        'Depois de importar, você pode apagar o arquivo do seu aparelho. Foto ou PDF escaneado: a leitura (OCR) também é feita aqui; na 1ª vez o app baixa o leitor (~5 MB).')),
    resultado,
    h('section', { class: 'card' }, h('h2', {}, 'Últimas importações'), hist));
  historico(hist);
}

function resumo(r) {
  return h('section', { class: 'card' },
    h('h2', {}, `Importação concluída — ${r.conta}`),
    h('div', { class: 'resumo-imp' },
      h('div', {}, h('b', {}, String(r.lidos)), h('span', {}, 'lidos')),
      h('div', {}, h('b', {}, String(r.existentes)), h('span', {}, 'já existentes')),
      h('div', {}, h('b', {}, String(r.novos)), h('span', {}, 'novos'))),
    h('p', {}, `${r.classificados_por_regra} classificado(s) automaticamente por regra · `,
      h('strong', {}, `${r.pendentes} pendente(s)`)),
    r.avisos.length ? h('ul', { class: 'aviso' }, r.avisos.map((a) => h('li', {}, a))) : null,
    r.descartes && r.descartes.length ? h('details', { class: 'descartes' }, h('summary', {}, `${r.ignorados} linha(s) descartada(s): por quê`),
      h('ul', { class: 'lista' }, r.descartes.map((d) => h('li', {},
        h('div', { class: 'linha entre' }, h('span', {}, d.texto), h('b', { class: 'num' }, String(d.quantas))),
        d.exemplos.map((x) => h('div', { class: 'sec pequeno exemplo' }, x)))))) : null,
    r.leitura ? h('p', { class: 'sec pequeno' }, `Como li: ${r.leitura.ocr ? 'OCR (imagem) + ' : ''}${COMO[r.leitura.como] || 'leitura automática'}`,
      r.leitura.formato_numero ? ` · números no formato ${r.leitura.formato_numero === 'us' ? 'EUA (1,234.56)' : 'BR (1.234,56)'}` : '',
      '. Se algo saiu errado, use "Desfazer" em Últimas importações.') : null,
    r.parcelas_criadas ? h('p', {}, `${r.parcelas_criadas} parcela(s) de compras parceladas criada(s) nos meses anteriores e próximos.`) : null,
    r.saldo ? h('p', {}, `Saldo da conta em ${dataBr(r.saldo.data)}: `, h('strong', { class: 'num' }, moeda(r.saldo.valor_centavos)),
      ` · ${r.previstos} lançamento(s) futuro(s) na previsão. `, h('a', { href: '#/previsao' }, 'Ver previsão'))
      : r.previstos ? h('p', {}, `${r.previstos} previsto(s) (faturas e lançamentos futuros) incluído(s) na previsão. `,
        h('a', { href: '#/previsao' }, 'Ver previsão')) : null,
    r.pendentes ? h('a', { class: 'btn primario bloco', href: '#/lancamentos?pendentes=1' }, 'Classificar pendentes') : null);
}

/** O que foi lido de um PDF onde nada virou lançamento (nunca só "não reconhecido"). */
function previaTexto(nome, linhas) {
  return h('section', { class: 'card' }, h('h2', {}, `O que li em ${nome}`),
    h('p', { class: 'sec' }, 'Não achei nenhuma linha com data e valor. Se for um extrato, tente o PDF baixado do app/site do banco, o OFX ou a planilha (CSV/Excel), ou uma foto bem nítida.'),
    h('div', { class: 'previa-texto' }, (linhas || []).map((l) => h('div', { class: 'pequeno' }, l.join(' ')))));
}

/**
 * Mapeamento manual sobre a PRÉVIA das linhas: em cada coluna você escolhe o que ela é; a linha do cabeçalho e
 * o formato dos números também. "Salvar como modelo": vale para os próximos arquivos com as mesmas colunas.
 */
function formMapeamento({ previa = [], sugestao = null, cabecalho = -1, formato = null, pdf = null, nome = '' }, enviar, cancelar = null) {
  const ncol = Math.max(1, ...previa.map((l) => l.length));
  const inicial = {};
  for (const [campo, idx] of Object.entries(sugestao || {})) if (Number.isInteger(idx) && idx >= 0 && inicial[idx] === undefined) inicial[idx] = campo;
  const seletores = Array.from({ length: ncol }, (_, i) => h('select', { 'aria-label': `Coluna ${i + 1}` },
    CAMPOS_MAPA.map(([v, t]) => h('option', { value: v, selected: inicial[i] === v }, t))));
  const selCab = h('select', {}, h('option', { value: '-1' }, 'Não tem cabeçalho'),
    previa.slice(0, 20).map((l, i) => h('option', { value: String(i), selected: i === cabecalho }, `Linha ${i + 1}: ${l.filter(Boolean).join(' | ').slice(0, 50)}`)));
  const selFmt = h('select', {}, [['', 'Descobrir sozinho'], ['br', 'Brasil: 1.234,56'], ['us', 'EUA: 1,234.56']]
    .map(([v, t]) => h('option', { value: v, selected: (formato || '') === v && !!formato === !!v }, t)));
  const inverter = h('input', { type: 'checkbox' });
  const salvar = h('input', { type: 'checkbox', checked: true });
  const nomeModelo = h('input', { type: 'text', value: String(nome).replace(/\.[^.]+$/, '').slice(0, 40), maxlength: 60 });
  const msg = h('p', { class: 'erro', role: 'alert' });
  const tabela = h('div', { class: 'previa-tabela' }, h('table', {},
    h('thead', {}, h('tr', {}, seletores.map((s) => h('th', {}, s)))),
    h('tbody', {}, previa.map((l, i) => h('tr', { class: i === cabecalho ? 'cabecalho' : '' },
      Array.from({ length: ncol }, (_, k) => h('td', {}, l[k] || '')))))));
  selCab.onchange = () => tabela.querySelectorAll('tbody tr').forEach((tr, i) => tr.classList.toggle('cabecalho', String(i) === selCab.value));
  return h('form', {
    class: 'card mapeamento',
    onsubmit: (e) => {
      e.preventDefault();
      const colunas = {};
      seletores.forEach((s, i) => { if (s.value && colunas[s.value] === undefined) colunas[s.value] = i; });
      const tem = (c) => colunas[c] !== undefined;
      if (!tem('data') || !tem('descricao')) { msg.textContent = 'Aponte pelo menos a coluna da data e a da descrição.'; return; }
      if (!tem('valor') && !tem('debito') && !tem('credito')) { msg.textContent = 'Aponte a coluna do valor (ou as de débito e crédito).'; return; }
      const cab = Number(selCab.value);
      enviar({
        colunas, cabecalho: cab, nomes_cabecalho: cab >= 0 ? previa[cab] : null, formato_numero: selFmt.value || null,
        inverter_sinal: inverter.checked ? true : null, salvar: salvar.checked, nome: nomeModelo.value.trim(), pdf: pdf || undefined,
      });
    },
  },
  h('h2', {}, 'Qual coluna é qual?'),
  h('p', { class: 'sec' }, 'Esta é a prévia das linhas que li. Escolha, em cima de cada coluna, o que ela é. Colunas que não importam ficam em "ignorar".'),
  tabela,
  h('label', { class: 'campo' }, 'Linha do cabeçalho (os nomes das colunas)', selCab),
  h('label', { class: 'campo' }, 'Formato dos números', selFmt),
  h('label', { class: 'linha campo' }, inverter, 'Gastos aparecem como valores positivos (comum em fatura de cartão)'),
  h('label', { class: 'linha campo' }, salvar, 'Salvar como modelo para a próxima vez'),
  h('label', { class: 'campo' }, 'Nome do modelo', nomeModelo),
  msg,
  h('div', { class: 'linha botoes-revisao' },
    cancelar ? h('button', { class: 'btn', type: 'button', onclick: cancelar }, 'Voltar') : null,
    h('button', { class: 'btn primario cresce', type: 'submit' }, 'Ler com estas colunas')));
}

async function historico(alvo) {
  try {
    const itens = await api('/api/importacoes');
    if (!itens.length) { alvo.replaceChildren(h('p', { class: 'vazio' }, 'Nenhuma importação ainda.')); return; }
    alvo.replaceChildren(h('ul', { class: 'lista' }, itens.slice(0, 10).map((i) => h('li', { class: 'item' },
      h('div', { class: 'cresce' },
        h('div', {}, `${i.conta} · ${i.formato.toUpperCase()}`),
        h('div', { class: 'sec pequeno' }, new Date(i.criado_em).toLocaleString('pt-BR'))),
      h('span', { class: 'sec pequeno num' }, `${i.lidos} lidos · ${i.novos} novos`),
      h('button', {
        class: 'btn link perigo', type: 'button',
        onclick: async () => {
          if (!await confirmar('Desfazer importação?',
            `Os ${i.novos} lançamento(s) que esta importação trouxe para '${i.conta}' serão apagados, inclusive se você já os classificou. Lançamentos que já existiam antes não mudam.`,
            'Desfazer')) return;
          try {
            const r = await api(`/api/importacoes/${i.id}`, { method: 'DELETE' });
            toast(`${r.removidos} lançamento(s) apagado(s).`);
            atualizarBadge();
            historico(alvo);
          } catch (e) { toast(e.message); }
        },
      }, 'Desfazer')))));
  } catch { /* ignora */ }
}
