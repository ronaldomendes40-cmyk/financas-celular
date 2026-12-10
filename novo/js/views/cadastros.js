// Pessoas, categorias/subcategorias, contas, regras, backup e segurança.
import { api, cadastros } from '../api.js';
import { secaoPlanilhas } from './planilhas.js';
import { bloquear } from '../app.js';
import { abrirSheet, confirmar, h, pedir, toast } from '../ui.js';

// Mostrada em Cadastros > Segurança: ajuda a saber se o celular já pegou a atualização.
const VERSAO_APP = 'NOVO 2026.12.10-3';

export async function viewCadastros(main) {
  const dados = await cadastros(true);
  const recarregar = () => { main.replaceChildren(); viewCadastros(main); };
  main.append(
    secaoQuemUsa(dados.pessoas),
    await secaoExemplo(recarregar),
    secaoPessoas(dados.pessoas, recarregar),
    secaoCategorias(dados.categorias, recarregar),
    secaoContas(dados.contas, recarregar),
    await secaoRegras(),
    secaoBackup(recarregar),
    secaoPlanilhas(),
    secaoSeguranca());
}

const acao = (rotulo, fn, extra = '') => h('button', { class: `btn link ${extra}`, type: 'button', onclick: fn }, rotulo);

async function tentar(fn, recarregar) {
  try { await fn(); recarregar(); } catch (e) { toast(e.message); }
}

const ROTULO_TIPO = { pessoa: 'Pessoa', todos: 'Todos (compartilhado)', empresa: 'Empresa (reembolso)' };

// Quem está usando este celular: vai junto nas correções (histórico) e preenche "quem comprou" no novo lançamento.
function secaoQuemUsa(pessoas) {
  const sel = h('select', { id: 'quem-usa', onchange: () => {
    if (sel.value) localStorage.setItem('novo-quem', sel.value); else localStorage.removeItem('novo-quem');
    toast('Guardado neste celular.');
  } }, h('option', { value: '' }, '(não informar)'),
  pessoas.filter((p) => p.ativo && p.tipo === 'pessoa').map((p) => h('option', { value: p.nome }, p.nome)));
  sel.value = localStorage.getItem('novo-quem') || '';
  return h('section', { class: 'card' }, h('h2', {}, 'Quem está usando este celular'),
    h('label', { for: 'quem-usa', class: 'sec pequeno' }, 'Aparece no histórico de cada correção (quem mudou o quê). Fica só neste aparelho.'), sel);
}

// Dados de exemplo (fictícios, com "EXEMPLO" na descrição) para conhecer as telas antes de importar extratos.
async function secaoExemplo(recarregar) {
  let st;
  try { st = await api('/api/exemplo'); } catch { return null; }
  if (!st.tem && !st.pode_carregar) return null;
  return h('section', { class: 'card' }, h('h2', {}, 'Dados de exemplo'),
    h('p', { class: 'sec pequeno' }, st.tem
      ? 'O app está com dados de exemplo (fictícios, com EXEMPLO na descrição). Apague antes de importar seus extratos.'
      : 'Carrega dois meses fictícios (salários, despesas de cada pessoa, cartão com parcelas, juros) para ver as telas novas funcionando. Dá para apagar depois sem afetar nada.'),
    st.tem
      ? h('button', { class: 'btn', type: 'button', onclick: async () => {
        if (await confirmar('Apagar exemplos', 'Apagar todos os dados de exemplo? Seus dados reais não são afetados.', 'Apagar')) {
          tentar(async () => { await api('/api/exemplo', { method: 'DELETE' }); toast('Exemplos apagados.'); }, recarregar);
        }
      } }, 'Apagar dados de exemplo')
      : h('button', { class: 'btn primario', type: 'button', onclick: () =>
        tentar(async () => { await api('/api/exemplo', { method: 'POST' }); toast('Exemplos carregados. Veja o Início.'); }, recarregar) }, 'Carregar dados de exemplo'));
}

function secaoPessoas(pessoas, recarregar) {
  return h('section', { class: 'card' },
    h('div', { class: 'linha entre' }, h('h2', {}, 'Pessoas'),
      acao('+ Adicionar', async () => {
        const r = await pedir('Nova pessoa', [{ nome: 'nome', rotulo: 'Nome' }]);
        if (r) tentar(() => api('/api/pessoas', { method: 'POST', json: r }), recarregar);
      })),
    h('ul', { class: 'lista' }, pessoas.map((p) => h('li', { class: 'linha entre item' },
      h('span', { class: p.ativo ? '' : 'inativo' }, p.nome, ' ', h('span', { class: 'chip' }, ROTULO_TIPO[p.tipo] || 'Pessoa')),
      h('span', {},
        acao('Renomear', async () => {
          const r = await pedir('Renomear pessoa', [{ nome: 'nome', rotulo: 'Nome', valor: p.nome }]);
          if (r) tentar(() => api(`/api/pessoas/${p.id}`, { method: 'PATCH', json: r }), recarregar);
        }),
        acao(p.ativo ? 'Desativar' : 'Reativar', () =>
          tentar(() => api(`/api/pessoas/${p.id}`, { method: 'PATCH', json: { ativo: !p.ativo } }), recarregar)))))));
}

function secaoCategorias(categorias, recarregar) {
  const renomear = (c) => async () => {
    const r = await pedir('Renomear categoria', [{ nome: 'nome', rotulo: 'Nome', valor: c.nome }]);
    if (r) tentar(() => api(`/api/categorias/${c.id}`, { method: 'PATCH', json: r }), recarregar);
  };
  const alternar = (c) => () => tentar(() => api(`/api/categorias/${c.id}`, { method: 'PATCH', json: { ativo: !c.ativo } }), recarregar);
  const bloco = (tipo, titulo) => {
    const pais = categorias.filter((c) => !c.parent_id && (c.tipo === tipo));
    return h('div', {},
      h('div', { class: 'linha entre' }, h('h3', {}, titulo),
        acao('+ Categoria', async () => {
          const r = await pedir(`Nova categoria de ${titulo.toLowerCase()}`, [{ nome: 'nome', rotulo: 'Nome' }]);
          if (r) tentar(() => api('/api/categorias', { method: 'POST', json: { ...r, tipo } }), recarregar);
        })),
      h('ul', { class: 'lista' }, pais.map((p) => {
        const subs = categorias.filter((c) => c.parent_id === p.id);
        return h('li', {},
          h('div', { class: 'linha entre item' },
            h('span', { class: `cat-pai ${p.ativo ? '' : 'inativo'}` }, p.nome),
            h('span', {}, acao('Renomear', renomear(p)), acao(p.ativo ? 'Desativar' : 'Reativar', alternar(p)))),
          h('ul', { class: 'subs' },
            subs.map((s) => h('li', {},
              h('span', { class: s.ativo ? '' : 'inativo' }, s.nome),
              h('span', {}, acao('Renomear', renomear(s)), acao(s.ativo ? '✕' : '↺', alternar(s))))),
            h('li', {}, acao('+ Subcategoria', async () => {
              const r = await pedir(`Nova subcategoria em ${p.nome}`, [{ nome: 'nome', rotulo: 'Nome' }]);
              if (r) tentar(() => api('/api/categorias', { method: 'POST', json: { ...r, parent_id: p.id } }), recarregar);
            }))));
      })));
  };
  const transf = categorias.filter((c) => c.tipo === 'ambos');
  return h('section', { class: 'card' },
    h('h2', {}, 'Categorias'),
    h('p', { class: 'sec pequeno' }, 'Desativar esconde a categoria nas listas, sem afetar lançamentos antigos.'),
    bloco('saida', 'Saídas'), bloco('entrada', 'Entradas'),
    h('h3', {}, 'Fora dos gráficos'),
    h('ul', { class: 'lista' }, transf.map((c) => h('li', { class: 'linha entre item' }, h('span', {}, c.nome), acao('Renomear', renomear(c))))));
}

function secaoContas(contas, recarregar) {
  return h('section', { class: 'card' },
    h('div', { class: 'linha entre' }, h('h2', {}, 'Contas e cartões'),
      acao('+ Adicionar', async () => {
        const r = await pedir('Nova conta ou cartão', [
          { nome: 'apelido', rotulo: 'Apelido (ex.: Itaú conta, Nubank cartão)' },
          { nome: 'tipo', rotulo: 'Tipo', valor: 'conta', opcoes: [['conta', 'Conta corrente'], ['cartao', 'Cartão de crédito']] },
        ]);
        if (r) tentar(() => api('/api/contas', { method: 'POST', json: r }), recarregar);
      })),
    h('ul', { class: 'lista' }, contas.map((c) => h('li', { class: 'linha entre item' },
      h('div', { class: 'cresce' }, h('div', { class: c.ativo ? '' : 'inativo' }, c.apelido),
        h('div', { class: 'sec pequeno' }, c.tipo === 'cartao' ? 'Cartão' : 'Conta', c.tem_mapeamento_csv ? ' · colunas de CSV salvas' : '')),
      acao('Renomear', async () => {
        const r = await pedir('Renomear', [{ nome: 'apelido', rotulo: 'Apelido', valor: c.apelido }]);
        if (r) tentar(() => api(`/api/contas/${c.id}`, { method: 'PATCH', json: r }), recarregar);
      })))));
}

async function secaoRegras() {
  const corpo = h('div', {});
  const carregar = async () => {
    const [regras, lotes] = await Promise.all([api('/api/regras'), api('/api/regras/lotes')]);
    corpo.replaceChildren(...[
      lotes.length ? h('div', {},
        h('h3', {}, 'Aplicações recentes (dá para desfazer)'),
        h('ul', { class: 'lista' }, lotes.map((l) => h('li', { class: 'linha entre item' },
          h('div', { class: 'cresce' }, h('div', { class: 'desc' }, l.destino),
            h('div', { class: 'sec pequeno' }, `${l.alterados} alterado(s) · ${new Date(l.criado_em).toLocaleString('pt-BR')}`)),
          acao('Desfazer', async () => {
            const d = await api(`/api/regras/desfazer/${l.id}`, { method: 'POST' });
            toast(`Desfeito: ${d.restaurados} restaurado(s)${d.mantidos ? `, ${d.mantidos} mantido(s)` : ''}.`);
            carregar();
          }))))) : null,
      h('h3', {}, `Regras por destino (${regras.length})`),
      regras.length ? h('ul', { class: 'lista' }, regras.map((r) => h('li', { class: 'linha entre item' },
        h('div', { class: 'cresce' },
          h('div', { class: 'desc' }, r.destino),
          h('div', { class: 'sec pequeno' }, [r.tipo === 'entrada' ? 'entrada' : 'saída', r.categoria, r.pessoa, r.motivo].filter(Boolean).join(' · '))),
        acao('Excluir', async () => {
          if (await confirmar('Excluir regra?', `Novos lançamentos de “${r.destino}” voltarão a chegar como pendentes. Nada já classificado muda.`, 'Excluir')) {
            await api(`/api/regras/${r.id}`, { method: 'DELETE' });
            carregar();
          }
        }, 'perigo'))))
        : h('p', { class: 'sec' }, 'Nenhuma regra ainda. Elas são criadas quando você classifica um lançamento.')].filter(Boolean));
  };
  await carregar();
  return h('section', { class: 'card' }, h('h2', {}, 'Regras de recorrência'), corpo);
}

function secaoSeguranca() {
  return h('section', { class: 'card' },
    h('h2', {}, 'Segurança'),
    h('div', { class: 'linha' },
      h('button', {
        class: 'btn cresce', type: 'button',
        onclick: async () => {
          const r = await pedir('Alterar PIN', [
            { nome: 'pin_atual', rotulo: 'PIN atual', tipo: 'password' },
            { nome: 'novo_pin', rotulo: 'Novo PIN (mín. 6)', tipo: 'password' },
            { nome: 'confirma', rotulo: 'Repita o novo PIN', tipo: 'password' },
          ]);
          if (!r) return;
          if (r.novo_pin !== r.confirma) { toast('Os PINs não conferem.'); return; }
          try {
            const out = await api('/api/auth/alterar-pin', { method: 'POST', json: { pin_atual: r.pin_atual, novo_pin: r.novo_pin } });
            abrirSheet('PIN alterado', h('div', {},
              h('p', {}, 'Seu NOVO código de recuperação (o anterior deixou de valer):'),
              h('div', { class: 'codigo' }, out.codigo_recuperacao),
              h('p', { class: 'aviso' }, 'Guarde fora do app.')));
          } catch (e) { toast(e.message); }
        },
      }, 'Alterar PIN'),
      h('button', { class: 'btn cresce', type: 'button', onclick: () => bloquear() }, 'Bloquear agora')),
    h('p', { class: 'sec pequeno' }, `Versão do app: ${VERSAO_APP}`));
}

// ---- Backup: os dados só existem neste celular, então a cópia é essencial ----------------
const nomeBackup = () => `financas-backup-${new Date().toISOString().slice(0, 10)}.json`;

async function exportarBackup() {
  const b = await api('/api/backup');
  const arquivo = new File([JSON.stringify(b)], nomeBackup(), { type: 'application/json' });
  // No celular, "Compartilhar" permite salvar no Google Drive, mandar por e-mail etc.
  if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
    try {
      await navigator.share({ files: [arquivo], title: 'Backup Finanças da Família' });
      localStorage.setItem('novo-ultimo-backup', new Date().toISOString());
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(arquivo);
  const a = h('a', { href: url, download: arquivo.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  localStorage.setItem('novo-ultimo-backup', new Date().toISOString());
  return true;
}

function secaoBackup(recarregar) {
  const ultimo = localStorage.getItem('novo-ultimo-backup');
  const arquivo = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files[0];
    arquivo.value = '';
    if (!f) return;
    let backup;
    try { backup = JSON.parse(await f.text()); } catch { toast('Este arquivo não é um backup do Finanças da Família.'); return; }
    const r = await pedir('Restaurar backup', [
      { nome: 'segredo', rotulo: 'PIN (ou código de recuperação) da época do backup', tipo: 'password' },
    ]);
    if (!r) return;
    if (!await confirmar('Substituir os dados?', 'Tudo o que está neste celular será trocado pelo conteúdo do backup. O PIN atual continua o mesmo.', 'Substituir')) return;
    tentar(async () => {
      await api('/api/backup/restaurar', { method: 'POST', json: { backup, segredo: r.segredo } });
      toast('Backup restaurado.');
    }, recarregar);
  });
  return h('section', { class: 'card' },
    h('h2', {}, 'Backup'),
    h('p', { class: 'sec' }, 'Os dados ficam só neste celular. Se ele for perdido, trocado ou o navegador for limpo, só o backup salva os dados. ',
      'Faça um por semana e guarde fora do celular (Google Drive, e-mail, computador). O arquivo vai criptografado: abre com o PIN ou o código de recuperação de hoje.'),
    h('p', { class: 'sec pequeno' }, ultimo ? `Último backup: ${new Date(ultimo).toLocaleString('pt-BR')}` : 'Nenhum backup feito neste celular ainda.'),
    h('div', { class: 'linha' },
      h('button', {
        class: 'btn primario cresce', type: 'button',
        onclick: () => tentar(async () => { if (await exportarBackup()) toast('Backup gerado.'); }, recarregar),
      }, 'Fazer backup'),
      h('button', { class: 'btn cresce', type: 'button', onclick: () => arquivo.click() }, 'Restaurar'),
      arquivo));
}
