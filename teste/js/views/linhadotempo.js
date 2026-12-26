// Linha do Tempo Financeira: meses lado a lado, do saldo inicial ao final. Tocar no nome abre os grupos; tocar num
// valor mostra o que o forma, até o lançamento original (que abre no editor de sempre, sem sair desta aba).
import { api } from '../api.js';
import { abrirSheet, carregando, dataBr, erroBox, h, juntar, mesCurto, mesNome, moeda, textoCompraFatura } from '../ui.js';
import { abrirEditor } from './editor.js';

// lembrados enquanto o app está aberto (só a forma da tabela, nenhum dado financeiro)
const estado = { base: 'compra', abertos: new Set(['entradas', 'saidas']), rolagem: null };
const FIXAS = new Set(['inicio', 'resultado', 'fim']);
const semRS = (v) => moeda(v).replace(/R\$\s*/, '');
const cor = (v) => (v < 0 ? 'neg' : v > 0 ? 'pos' : '');

export async function viewLinhaDoTempo(main) {
  const corpo = h('div', {}, carregando());
  main.append(corpo);
  let d;
  const carregar = async () => {
    guardarRolagem();
    try { d = await api('/api/linhadotempo', { params: { base: estado.base } }); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    desenhar();
  };
  const guardarRolagem = () => {
    const q = corpo.querySelector('.lt-quadro');
    if (q) estado.rolagem = { x: q.scrollLeft, y: q.scrollTop, meses: d.colunas.length };
  };
  const alternar = (chave) => {
    if (estado.abertos.has(chave)) estado.abertos.delete(chave); else estado.abertos.add(chave);
    guardarRolagem();
    desenhar();
    corpo.querySelector(`[data-chave="${chave}"]`)?.focus({ preventScroll: true });
  };
  function desenhar() {
    if (!d.colunas.length) {
      corpo.replaceChildren(h('section', { class: 'card' }, h('p', {}, 'Nenhum lançamento ainda. Importe um extrato para montar a linha do tempo.'),
        h('a', { class: 'btn primario bloco', href: '#/importar' }, 'Importar extrato')));
      return;
    }
    const quadro = h('div', { class: 'lt-quadro', tabindex: '0', role: 'region', 'aria-label': 'Linha do tempo: meses lado a lado' }, tabela(d, alternar, carregar));
    corpo.replaceChildren(...[escolhaDaBase(carregar), anos(d, quadro), quadro, avisos(d), comoLer(d)].filter(Boolean));
    // abre nos meses mais recentes; depois, volta para onde a pessoa estava
    const r = estado.rolagem;
    quadro.scrollLeft = r && r.meses === d.colunas.length ? r.x : quadro.scrollWidth;
    quadro.scrollTop = r ? r.y : 0;
  }
  estado.rolagem = null;
  await carregar();
}

function escolhaDaBase(carregar) {
  const opcao = (base, rotulo) => h('button', { type: 'button', 'aria-pressed': String(estado.base === base),
    onclick: () => { if (estado.base !== base) { estado.base = base; carregar(); } } }, rotulo);
  return h('div', { class: 'lt-base' }, h('span', { class: 'sec', id: 'lt-base' }, 'Compras do cartão contam:'),
    h('div', { class: 'segmentado', role: 'group', 'aria-labelledby': 'lt-base' }, opcao('compra', 'Na data da compra'), opcao('fatura', 'No mês da fatura')));
}

/** Com mais de um ano, atalhos para ir direto a janeiro de cada um. */
function anos(d, quadro) {
  const lista = [...new Set(d.colunas.map((c) => c.mes.slice(0, 4)))];
  if (lista.length < 2) return null;
  return h('div', { class: 'segmentado lt-anos', role: 'group', 'aria-label': 'Ir para o ano' }, lista.map((a) => h('button', { type: 'button', onclick: () => {
    const ths = quadro.querySelectorAll('thead th');
    const alvo = ths[1 + d.colunas.findIndex((c) => c.mes.startsWith(a))];
    quadro.scrollLeft = alvo.offsetLeft - ths[0].offsetWidth;
  } }, a)));
}

function tabela(d, alternar, recarregar) {
  const atual = d.hoje.slice(0, 7);
  const linhas = [];
  const por = (linha, nivel, caminho) => {
    const aberto = estado.abertos.has(linha.chave);
    const nomes = [...caminho, linha.nome];
    const saldo = linha.chave === 'inicio' || linha.chave === 'fim';
    const comSinal = saldo || linha.chave === 'resultado' || linha.chave.startsWith('fora');
    linhas.push(h('tr', { class: `lt-n${nivel}${FIXAS.has(linha.chave) ? ' lt-forte' : ''}${linha.chave === 'fim' ? ' lt-fim' : ''}` },
      h('th', { scope: 'row' }, linha.filhos.length
        ? h('button', { class: 'lt-nome', type: 'button', 'aria-expanded': String(aberto), dataset: { chave: linha.chave }, onclick: () => alternar(linha.chave) },
          h('span', { class: 'lt-seta', 'aria-hidden': 'true' }, aberto ? '▾' : '▸'), linha.nome)
        : h('span', { class: 'lt-nome' }, FIXAS.has(linha.chave) ? null : h('span', { class: 'lt-seta' }), linha.nome)),
      linha.valores.map((v, i) => {
        const mes = d.colunas[i].mes;
        if (v === null) return h('td', { class: 'sec' }, '—');
        if (!v && !saldo) return h('td', { class: 'sec' }, '0,00');
        return h('td', {}, h('button', { class: `lt-valor num ${comSinal ? cor(v) : ''}`, type: 'button', 'aria-label': `${nomes.join(', ')}, ${mesNome(mes)}: ${moeda(v)}`,
          onclick: () => abrirValor(d, linha, i, nomes, recarregar) }, semRS(v)));
      })));
    if (aberto) for (const f of linha.filhos) por(f, nivel + 1, nomes);
  };
  for (const l of d.linhas) por(l, 1, []);
  return h('table', { class: 'lt' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'R$'),
    d.colunas.map((c) => h('th', { scope: 'col' }, mesCurto(c.mes), c.mes === atual ? h('span', { class: 'lt-sub' }, `até ${dataBr(d.hoje).slice(0, 5)}`) : null)))),
  h('tbody', {}, linhas));
}

function avisos(d) {
  const a = d.contas_sem_saldo.length ? `Sem saldo informado: ${d.contas_sem_saldo.join(', ')}. ` : '';
  const semSaldo = d.colunas.every((c) => c.saldo_fim === null);
  if (!a && !semSaldo) return null;
  return h('p', { class: 'aviso' }, a, semSaldo ? 'Sem o saldo da conta não dá para calcular o saldo inicial e o final. ' : 'O que passou por essas contas aparece em “Diferenças a conferir”. ',
    'Importe o extrato em PDF ou informe o saldo em Mais › Previsão.');
}

function comoLer(d) {
  return h('details', { class: 'card' }, h('summary', {}, 'Como ler esta tabela'),
    h('p', {}, h('b', {}, 'Saldo inicial + Entradas − Saídas + Fora do resultado = Saldo final.'), ' O saldo final de um mês é o inicial do seguinte, inclusive quando fica negativo.'),
    h('ul', {},
      h('li', {}, 'Toque no nome para abrir as pessoas, categorias e subcategorias. Toque no valor para ver os lançamentos.'),
      h('li', {}, 'Só aparece o que já aconteceu. Parcelas futuras e previsões ficam para a próxima etapa.'),
      h('li', {}, h('b', {}, 'Cartão × fatura paga: '), 'as compras já estão nas Saídas. Esta linha mostra quanto elas diferem do que saiu da conta para pagar a fatura. ',
        d.base === 'compra' ? 'É normal ter valor: você compra num mês e paga no outro. Positivo: comprou mais do que pagou no mês. Negativo: pagou mais do que comprou.'
          : 'Fica em zero quando o detalhe da fatura está completo.'),
      h('li', {}, h('b', {}, 'Diferenças a conferir: '), 'quando os lançamentos não chegam no saldo que o banco informou, o que falta aparece aqui.'),
      h('li', {}, 'O dinheiro da Volkswagen mexe no saldo, mas não conta como renda nem como gasto da família.')),
    h('p', { class: 'sec pequeno' }, d.base === 'fatura' ? 'O Início conta o cartão pela data da compra; por isso o gasto do mês pode ser diferente do daqui.'
      : 'Neste modo o gasto do mês segue a mesma regra do Início.',
    d.ultimo_saldo ? ` Último saldo do banco: ${dataBr(d.ultimo_saldo)}.` : '',
    d.parcelas_antigas ? ` ${d.parcelas_antigas} parcela(s) de meses anteriores ao primeiro extrato ficaram de fora.` : ''));
}

// ---- o que forma um valor -------------------------------------------------------------
const linhaValor = (rotulo, v, { sub = null, forte = false } = {}) => h('li', { class: 'linha entre item' },
  h('span', { class: `cresce ${forte ? 'forte' : ''}` }, rotulo, sub ? h('span', { class: 'sec pequeno bloco-sub' }, sub) : null),
  h('b', { class: `num ${cor(v)}` }, moeda(v)));

function contaDoMes(d, i) {
  const c = d.colunas[i];
  if (c.saldo_fim === null) return [linhaValor('Entradas', c.entradas), linhaValor('Saídas', -c.saidas), linhaValor('Resultado do mês', c.resultado, { forte: true })];
  return [linhaValor('Saldo inicial', c.saldo_inicio, { sub: i && d.colunas[i - 1].saldo_fim !== null ? 'saldo final do mês anterior' : 'o que havia na conta quando o extrato começa' }),
    linhaValor('Entradas', c.entradas), linhaValor('Saídas', -c.saidas), linhaValor('Fora do resultado', c.fora, { sub: 'Volkswagen, transferências e diferenças' }),
    linhaValor('Saldo final', c.saldo_fim, { forte: true })];
}

async function abrirValor(d, linha, i, nomes, recarregar) {
  const col = d.colunas[i];
  const titulo = `${nomes.slice(-2).join(' › ')} · ${mesCurto(col.mes)}`;
  const partes = [];
  if (FIXAS.has(linha.chave)) {
    const itens = linha.chave === 'resultado' ? [linhaValor('Entradas', col.entradas), linhaValor('Saídas', -col.saidas), linhaValor('Resultado do mês', col.resultado, { forte: true })] : contaDoMes(d, i);
    abrirSheet(titulo, h('div', {}, h('ul', { class: 'lista' }, itens),
      linha.chave === 'resultado' ? h('p', { class: 'sec pequeno' }, 'Quanto a família ganhou menos o que gastou. Não é o saldo da conta.') : null));
    return;
  }
  if (linha.chave === 'fora/outros') {
    const x = col.diferencas;
    abrirSheet(titulo, h('div', {}, h('ul', { class: 'lista' }, [
      x.sem_lancamento ? linhaValor('Movimento sem lançamento', x.sem_lancamento, { sub: 'diferença até o último saldo informado pelo banco ou por você' }) : null,
      x.sem_conta ? linhaValor('Lançamentos fora da conta corrente', x.sem_conta, { sub: 'digitados sem conta, ou em conta sem saldo informado' }) : null,
      x.conta_nova ? linhaValor('Saldo de conta que entrou no app', x.conta_nova) : null].filter(Boolean)),
    h('p', { class: 'sec pequeno' }, 'Importar o extrato completo do mês costuma zerar a primeira diferença.')));
    return;
  }
  abrirSheet(titulo, carregando());
  const caixa = document.getElementById('sheet-corpo');
  let r;
  try { r = await api('/api/linhadotempo/detalhe', { params: { base: d.base, mes: col.mes, chave: linha.chave } }); } catch (e) { caixa.replaceChildren(erroBox(e)); return; }
  if (linha.chave === 'fora/cartao') {
    partes.push(h('ul', { class: 'lista' }, linhaValor('Compras do cartão neste mês', col.compras, { sub: 'já contadas nas Saídas (menos estornos)' }),
      linhaValor('Fatura paga pela conta', -col.pago), linhaValor('Diferença', col.cartao, { forte: true })),
    h('p', { class: 'sec pequeno' }, d.base === 'compra' ? (col.cartao > 0 ? 'Vocês compraram mais no cartão do que pagaram de fatura neste mês: a diferença ainda vai sair da conta.'
      : 'A fatura paga neste mês foi maior que as compras do mês: ela cobra compras de antes.')
      : col.cartao < 0 ? 'A fatura paga foi maior que as compras que o app conhece: falta importar a fatura ou parte dela.'
        : 'As compras são maiores que o pagamento encontrado: a fatura ainda não foi paga, foi paga em outro mês ou só em parte.'));
  } else {
    partes.push(h('p', { class: 'lt-total' }, h('b', { class: 'num' }, moeda(linha.valores[i]))));
    const filhos = linha.filhos.filter((f) => f.valores[i]);
    if (filhos.length) {
      partes.push(h('ul', { class: 'lista' }, filhos.map((f) => h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => abrirValor(d, f, i, [...nomes, f.nome], recarregar) },
        h('span', { class: 'cresce' }, f.nome), h('b', { class: 'num' }, moeda(f.valores[i])), h('span', { class: 'sec', 'aria-hidden': 'true' }, '›'))))));
    }
  }
  if (r.lancamentos.length) {
    partes.push(h('h3', {}, `${r.lancamentos.length} lançamento(s)`), h('ul', { class: 'lista' }, r.lancamentos.map((l) => h('li', {}, itemLancamento(l, recarregar)))));
  }
  caixa.replaceChildren(...partes);
}

function itemLancamento(l, recarregar) {
  const situacao = juntar('Realizado', l.pendente && 'pendente de classificação', l.parcela_n ? `parcela ${l.parcela_k}/${l.parcela_n}` : null, l.origem === 'parcela' && 'parcela criada pelo app');
  return h('button', { class: 'item lt-item', type: 'button', onclick: () => abrirEditor(l, recarregar) },
    h('span', { class: 'cresce' }, h('span', { class: 'desc bloco-sub' }, l.descricao),
      h('span', { class: 'pequeno sec bloco-sub' }, juntar(dataBr(l.data), l.conta || 'sem conta', l.pessoa || 'Sem pessoa')),
      h('span', { class: 'pequeno sec bloco-sub' }, juntar(l.categoria || 'Sem categoria', l.motivo)),
      h('span', { class: 'pequeno sec bloco-sub' }, juntar(situacao, textoCompraFatura(l)))),
    h('span', { class: `num ${l.tipo === 'entrada' ? 'entrada-tx' : ''}` }, `${l.tipo === 'entrada' ? '+' : '−'} ${moeda(l.valor_centavos)}`));
}
