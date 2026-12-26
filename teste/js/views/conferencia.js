// Conferência dos dados: contagens, totais, saldos mês a mês, o que falta cadastrar e comparação com um backup.
// Esta tela só lê: não altera nenhum lançamento, nem ao comparar.
import { api } from '../api.js';
import { carregando, dataBr, erroBox, h, mesCurto, moeda, pedir, toast } from '../ui.js';

const linha = (rotulo, valor, sub = null) => h('li', { class: 'linha entre' },
  h('span', { class: 'cresce' }, rotulo, sub ? h('span', { class: 'sec pequeno bloco-sub' }, sub) : null), h('b', { class: 'num' }, valor));
const n = (x) => x.toLocaleString('pt-BR');
const plural = (q, um, varios) => `${n(q)} ${q === 1 ? um : varios}`;

export async function viewConferencia(main) {
  const corpo = h('div', {}, carregando());
  main.append(h('a', { class: 'btn link', href: '#/cadastros' }, '‹ Cadastros'), corpo);
  let r;
  try { r = await api('/api/conferencia'); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
  corpo.replaceChildren(comparacao(), totais(r), preparo(r), tabelaMeses(r), tabelaCartao(r));
}

function totais(r) {
  return h('section', { class: 'card' }, h('h2', {}, 'O que está guardado'),
    h('ul', { class: 'lista' }, r.tabelas.filter((t) => t.total).map((t) => linha(t.nome, n(t.total))),
      linha('Soma de todas as entradas', moeda(r.entradas)), linha('Soma de todas as saídas', moeda(r.saidas)),
      r.saldos.map((s) => linha(`Saldo: ${s.conta}`, moeda(s.valor_centavos), `em ${dataBr(s.data)}`))),
    h('p', { class: 'sec pequeno' }, 'As somas incluem tudo: transferências, pagamentos de fatura, Volkswagen e parcelas futuras. ',
      `Servem para conferir se nada sumiu, não para saber quanto a família gastou. Banco de dados versão ${r.versao}.`));
}

function preparo(r) {
  const q = r.qualidade;
  const itens = [
    q.sem_categoria ? linha('Sem categoria', n(q.sem_categoria)) : null,
    q.sem_pessoa ? linha('Sem pessoa', n(q.sem_pessoa)) : null,
    q.fatura_estimada ? linha('Compras no cartão com fatura estimada', n(q.fatura_estimada), 'o arquivo importado não dizia o mês da fatura') : null,
    q.contas_sem_saldo.length ? linha('Conta sem saldo informado', q.contas_sem_saldo.join(', ')) : null,
  ].filter(Boolean);
  return h('section', { class: 'card' }, h('h2', {}, 'Preparação para 2027'),
    itens.length ? h('ul', { class: 'lista' }, itens) : h('p', {}, '✓ Nenhuma pendência de cadastro.'),
    q.pendentes ? h('a', { class: 'btn bloco', href: '#/lancamentos?pendentes=1' }, 'Ver pendentes ›') : null);
}

// nas tabelas o valor vai sem "R$", para caber na tela do celular
const semRS = (v) => moeda(v).replace(/R\$\s*/, '');
const valor = (v) => (v === null ? h('td', { class: 'num sec' }, '—') : h('td', { class: `num ${v < 0 ? 'neg' : ''}` }, semRS(v)));
const tabela = (rotulo, colunas, linhas) => h('div', { class: 'conf-tabela', tabindex: '0', role: 'region', 'aria-label': rotulo },
  h('table', {}, h('thead', {}, h('tr', {}, colunas.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, linhas)));
const celMes = (m) => h('th', { scope: 'row' }, mesCurto(m.mes), m.futuro ? h('span', { class: 'sec pequeno bloco-sub' }, 'futuro') : null);

function tabelaMeses(r) {
  return h('section', { class: 'card' }, h('h2', {}, 'Mês a mês'),
    r.meses.length ? tabela('Lançamentos e saldo mês a mês', ['Mês', 'Lanç.', 'Pend.', 'Saldo inicial', 'Saldo final'],
      r.meses.map((m) => h('tr', {}, celMes(m), h('td', { class: 'num' }, n(m.lancamentos)), h('td', { class: 'num' }, n(m.pendentes)),
        valor(m.saldo_inicio), valor(m.saldo_fim)))) : h('p', { class: 'sec' }, 'Nenhum lançamento ainda.'),
    h('p', { class: 'sec pequeno' }, 'Saldo da conta corrente. O traço (—) indica mês sem extrato suficiente para calcular o saldo.'));
}

function tabelaCartao(r) {
  const ms = r.meses.filter((m) => m.cartao_compra || m.cartao_fatura || m.faturas_pagas);
  return h('section', { class: 'card' }, h('h2', {}, 'Cartão: data da compra ou mês da fatura?'),
    h('p', { class: 'sec' }, 'As mesmas compras vistas dos dois jeitos. Se o detalhe da fatura estiver completo, a coluna “Pela fatura” fica igual à “Pago na conta”.'),
    ms.length ? tabela('Cartão mês a mês', ['Mês', 'Pela compra', 'Pela fatura', 'Pago na conta'],
      ms.map((m) => h('tr', {}, celMes(m), valor(m.cartao_compra), valor(m.cartao_fatura), valor(m.faturas_pagas))))
      : h('p', { class: 'sec' }, 'Nenhuma compra no cartão ainda.'));
}

// ---- comparação com um backup ----
function comparacao() {
  const saida = h('div', { 'aria-live': 'polite' });
  const arquivo = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': 'Arquivo de backup' });
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files[0];
    arquivo.value = '';
    if (!f) return;
    let backup;
    try { backup = JSON.parse(await f.text()); } catch { toast('Este arquivo não é um backup do Finanças da Família.'); return; }
    const r = await pedir('Abrir o backup', [{ nome: 'segredo', rotulo: 'PIN (ou código de recuperação) da época do backup', tipo: 'password' }], 'Comparar');
    if (!r) return;
    saida.replaceChildren(carregando());
    try { saida.replaceChildren(resultado(await api('/api/conferencia/comparar', { method: 'POST', json: { backup, segredo: r.segredo } }), f.name)); }
    catch (e) { saida.replaceChildren(erroBox(e)); }
  });
  return h('section', { class: 'card' }, h('h2', {}, 'Comparar com um backup'),
    h('p', { class: 'sec' }, 'Confere, registro por registro, se este app tem os mesmos dados do arquivo de backup. Nada é alterado, nem aqui nem no arquivo.'),
    h('button', { class: 'btn primario bloco', type: 'button', onclick: () => arquivo.click() }, 'Escolher backup e comparar'), arquivo, saida);
}

function resultado(c, nome) {
  const mudou = c.tabelas.filter((t) => t.apagados || t.alterados || t.novos);
  return h('div', { class: 'conf-resultado' },
    h('p', { class: c.iguais ? 'conf-ok' : 'aviso' }, c.iguais ? '✓ Tudo igual: nada foi apagado, alterado ou criado.'
      : `Há diferenças: ${plural(c.apagados, 'apagado', 'apagados')}, ${plural(c.alterados, 'alterado', 'alterados')} e ${plural(c.novos, 'novo', 'novos')} em relação ao backup.`),
    h('p', { class: 'sec pequeno' }, nome),
    tabela('Backup e app', ['', 'No backup', 'Neste app'], [
      ...c.tabelas.filter((t) => t.antes || t.depois).map((t) => h('tr', {}, h('th', { scope: 'row' }, t.nome), h('td', { class: 'num' }, n(t.antes)), h('td', { class: 'num' }, n(t.depois)))),
      ...[['Entradas', 'entradas'], ['Saídas', 'saidas'], ['Saldo da conta', 'saldo']].map(([rot, k]) => h('tr', {}, h('th', { scope: 'row' }, rot), valor(c.antes[k]), valor(c.depois[k])))]),
    mudou.length ? h('ul', { class: 'lista' }, mudou.map((t) => linha(t.nome, '',
      [t.apagados && plural(t.apagados, 'apagado', 'apagados'), t.alterados && `${plural(t.alterados, 'alterado', 'alterados')} (${Object.keys(t.campos).join(', ')})`,
        t.novos && plural(t.novos, 'novo', 'novos')].filter(Boolean).join(' · ')))) : null);
}
