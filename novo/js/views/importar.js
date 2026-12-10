// Importação de extrato (OFX, CSV, PDF) com resumo e mapeamento de colunas de CSV.
import { api, cadastros } from '../api.js';
import { atualizarBadge } from '../app.js';
import { confirmar, dataBr, h, moeda, pedir, toast } from '../ui.js';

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
  const arquivo = h('input', { type: 'file', accept: '.ofx,.qfx,.csv,.txt,.pdf', required: true });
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
    try {
      const r = await api('/api/importar', { method: 'POST', form });
      resultado.replaceChildren(resumo(r));
      arquivo.value = '';
      atualizarBadge();
      historico(hist);
    } catch (e) {
      if (e.corpo && e.corpo.precisa_mapeamento) {
        resultado.replaceChildren(formMapeamento(e.corpo.colunas, enviar));
      } else if (e.corpo && e.corpo.tipo_arquivo) {
        const tipo = e.corpo.tipo_arquivo;
        msg.replaceChildren(h('p', { class: 'erro' }, e.message),
          h('button', { class: 'btn bloco', type: 'button', onclick: () => novaConta(tipo) },
            tipo === 'cartao' ? '+ Cadastrar o cartão agora' : '+ Cadastrar a conta agora'));
      } else {
        msg.replaceChildren(h('p', { class: 'erro' }, e.message));
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Importar';
    }
  };

  const hist = h('div', {});
  main.append(
    h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); enviar(null); } },
      h('label', { class: 'campo' }, 'Conta ou cartão do extrato', conta),
      h('button', { class: 'btn link', type: 'button', onclick: () => novaConta() }, '+ Nova conta ou cartão'),
      h('label', { class: 'campo' }, 'Arquivo (OFX, CSV ou PDF do Itaú)', arquivo),
      msg, btn,
      h('p', { class: 'sec pequeno' },
        'O arquivo é lido aqui mesmo no celular, não é enviado para lugar nenhum e nada dele fica salvo. CPF, agência, conta e número de cartão são mascarados. ',
        'Lançamentos já existentes não são alterados — inclusive os que você já classificou. ',
        'Depois de importar, você pode apagar o arquivo do seu aparelho.')),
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
    r.parcelas_criadas ? h('p', {}, `${r.parcelas_criadas} parcela(s) de compras parceladas criada(s) nos meses anteriores e próximos.`) : null,
    r.saldo ? h('p', {}, `Saldo da conta em ${dataBr(r.saldo.data)}: `, h('strong', { class: 'num' }, moeda(r.saldo.valor_centavos)),
      ` · ${r.previstos} lançamento(s) futuro(s) na previsão. `, h('a', { href: '#/previsao' }, 'Ver previsão'))
      : r.previstos ? h('p', {}, `${r.previstos} previsto(s) (faturas e lançamentos futuros) incluído(s) na previsão. `,
        h('a', { href: '#/previsao' }, 'Ver previsão')) : null,
    r.pendentes ? h('a', { class: 'btn primario bloco', href: '#/lancamentos?pendentes=1' }, 'Classificar pendentes') : null);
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
  h('p', { class: 'sec' }, 'Não reconheci o formato deste CSV. Indique as colunas uma vez; fica salvo para esta conta.'),
  l1, l2, l3, l4, l5,
  h('label', { class: 'linha campo' }, inverter, 'Gastos aparecem como valores positivos (comum em cartão)'),
  msg, h('button', { class: 'btn primario bloco', type: 'submit' }, 'Importar com estas colunas'));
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
