// Leitor UNIVERSAL de planilhas (CSV, TSV, TXT, XLSX, XLS): sem layout fixo de banco.
//   1. texto: codificação (UTF-8/UTF-16/Windows-1252) e separador (; , tab |) detectados sozinhos;
//   2. linha do cabeçalho: a que mais tem nomes conhecidos (sinônimos) nas primeiras 40 linhas;
//   3. sem cabeçalho: as colunas são deduzidas pelo conteúdo (coluna de datas, de valores, de texto);
//   4. modelo salvo (mapeamento manual de uma importação anterior) vale mais que tudo isso.
// Cada linha que não vira lançamento é contada com o motivo (saldo, total, cabeçalho repetido, sem data...).
// Nunca lança "layout não reconhecido": quando não dá para ter certeza das colunas, devolve a PRÉVIA das linhas
// (ErroImportacao com precisa_mapeamento + previa) para a pessoa apontar as colunas na tela.
import { ErroImportacao, normalizar } from '../util.js';
import { mascarar } from '../masking.js';
import {
  comParcela, conferirTotais, decodificarTexto, detectarFormatoNumerico, extrairCartao, extrairParcela, lerDataFlex,
  lerValorFmt, motivoDescarte, pareceCreditoNoCartao, pareceDinheiro, referenciaDoDocumento, resumoDescartes,
  separarCidade, somaMesesIso, tipoDoDocumento,
} from './comum.js';

// Nomes de coluna conhecidos (sem acento, minúsculas). O primeiro campo que casar com a coluna leva.
export const SINONIMOS = {
  data: ['data', 'date', 'data lancamento', 'data de lancamento', 'data do lancamento', 'data da compra', 'data compra',
    'data movimento', 'data mov', 'data mov.', 'dt', 'dt lancamento', 'data transacao', 'data da transacao',
    'transaction date', 'posting date', 'dia', 'data operacao', 'data contabil'],
  descricao: ['descricao', 'historico', 'lancamento', 'lancamentos', 'estabelecimento', 'title', 'description', 'memo',
    'detalhes', 'titulo', 'descricao do lancamento', 'estabelecimento / descricao', 'historico / descricao',
    'favorecido', 'beneficiario', 'nome do estabelecimento', 'transacao', 'complemento', 'payee', 'details',
    'identificacao', 'movimentacao'],
  valor: ['valor', 'amount', 'valor (r$)', 'valor r$', 'valor em r$', 'quantia', 'valor rs', 'valor (rs)', 'valor total',
    'valor lancamento', 'valor do lancamento', 'value', 'montante', 'valor brl', 'valor (brl)', 'valor em reais'],
  credito: ['credito', 'creditos', 'entrada', 'entradas', 'credito (r$)', 'credit', 'credits', 'receita', 'recebido',
    'valor credito', 'creditos (r$)', 'entradas (r$)'],
  debito: ['debito', 'debitos', 'saida', 'saidas', 'debito (r$)', 'debit', 'debits', 'despesa', 'pago', 'valor debito',
    'debitos (r$)', 'saidas (r$)'],
  dc: ['d/c', 'c/d', 'dc', 'cd', 'natureza', 'debito/credito', 'credito/debito', 'tipo lancamento', 'sinal', 'cr/db'],
  parcela: ['parcela', 'parcelas', 'parcelamento', 'modalidade', 'tipo / meio', 'meio / tipo', 'n parcela', 'no parcela', 'num parcela', 'installment', 'prestacao'],
  cartao_final: ['numero final', 'final', 'final do cartao', 'final cartao', 'cartao', 'numero do cartao', 'n cartao',
    'card', 'numero cartao', 'ultimos digitos', 'cartao final'],
  cartao_tipo: ['tipo do cartao', 'tipo cartao', 'tipo de cartao', 'modalidade do cartao', 'card type'],
  titular: ['nome', 'portador', 'nome do titular', 'nome no cartao', 'usuario', 'cardholder', 'nome do portador'],
  titularidade: ['titularidade', 'titular', 'tipo de titular', 'titular/adicional'],
  saldo: ['saldo', 'saldo (r$)', 'balance', 'saldo do dia', 'saldo final'],
  cidade: ['cidade', 'local', 'city', 'municipio'],
  documento: ['documento', 'docto', 'docto.', 'doc', 'n documento', 'numero documento', 'id', 'identificador', 'fitid', 'nsu'],
};
export const CAMPOS = Object.keys(SINONIMOS);
const OBRIGATORIOS = ['data', 'descricao'];
const nc = (s) => normalizar(s).toLowerCase().replace(/[º°.:]/g, '').replace(/\s+/g, ' ').trim();

// ----------------------------------------------------------------------------------- texto -> linhas
/** Separador de um texto: o que divide as linhas no mesmo número de colunas com mais frequência. */
export function detectarSeparador(texto) {
  const amostra = texto.split(/\r?\n/).filter((l) => l.trim()).slice(0, 60);
  let melhor = { sep: ';', nota: -1 };
  for (const sep of [';', ',', '\t', '|']) {
    const contagens = amostra.map((l) => linhasCsv(l, sep)[0]?.length || 1).filter((n) => n > 1);
    if (!contagens.length) continue;
    const freq = new Map();
    for (const n of contagens) freq.set(n, (freq.get(n) || 0) + 1);
    const [cols, vezes] = [...freq].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const nota = vezes * Math.min(cols, 8) + (sep === ';' || sep === '\t' ? 0.5 : 0);
    if (nota > melhor.nota) melhor = { sep, nota };
  }
  return melhor.sep;
}

/** Parser de CSV com aspas (o campo entre aspas pode ter o separador e quebra de linha). */
export function linhasCsv(texto, sep) {
  const linhas = [];
  let linha = [], campo = '', aspas = false, inicioCampo = true;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += ch;
    } else if (ch === '"' && inicioCampo) { aspas = true; inicioCampo = false; }
    else if (ch === sep) { linha.push(campo); campo = ''; inicioCampo = true; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = ''; inicioCampo = true;
    } else { campo += ch; if (ch !== ' ') inicioCampo = false; }
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

/** TXT de largura fixa (colunas alinhadas com espaços, sem separador): corta onde todas as linhas têm 2+ espaços. */
function linhasLarguraFixa(texto) {
  return texto.split(/\r?\n/).map((l) => l.trim().split(/\s{2,}/));
}

/** Bytes de texto -> {linhas, separador}. */
export function textoParaLinhas(bytes) {
  const texto = decodificarTexto(bytes).replace(/^\ufeff/, '');
  const sep = detectarSeparador(texto);
  let linhas = linhasCsv(texto, sep);
  const multi = linhas.filter((l) => l.length > 1).length;
  if (multi < Math.max(2, linhas.filter((l) => l.join('').trim()).length / 3)) {
    linhas = linhasLarguraFixa(texto);
    return { linhas, separador: 'espacos', texto };
  }
  return { linhas, separador: sep, texto };
}

// ------------------------------------------------------------------------------------ colunas
/** Que campo é esta célula de cabeçalho? (nome exato, depois "começa com"). */
function campoDoNome(celula) {
  const n = nc(celula);
  if (!n || n.length > 40) return null;
  for (const c of CAMPOS) if (SINONIMOS[c].includes(n)) return c;
  for (const c of CAMPOS) if (SINONIMOS[c].some((s) => s.length >= 4 && (n.startsWith(`${s} `) || n.startsWith(`${s}(`)))) return c;
  return null;
}

/** Mapa {campo: índice} de uma linha de cabeçalho (ou null se não parece cabeçalho). */
function mapaDoCabecalho(linha) {
  const m = {};
  linha.forEach((cel, i) => {
    const c = campoDoNome(cel);
    if (c && m[c] === undefined) m[c] = i;
    else if (c === 'descricao' && m.descricao_extra === undefined) m.descricao_extra = i; // "Lançamentos" + "Descrição"
  });
  // duas colunas de descrição ("Lançamentos" + "Descrição", como no extrato Itaú): a 1ª é o tipo (PIX ENVIADO...)
  if (m.descricao_extra !== undefined) { m.tipo_transacao = m.descricao; m.descricao = m.descricao_extra; delete m.descricao_extra; }
  // "Cartão" sozinho pode ser o nome do cartão e não o final; "Nome" pode ser a descrição em alguns bancos
  if (m.descricao === undefined && m.titular !== undefined && m.cartao_final === undefined) { m.descricao = m.titular; delete m.titular; }
  const tem = (c) => m[c] !== undefined;
  const ok = tem('data') && (tem('descricao') || tem('valor')) && (tem('valor') || tem('credito') || tem('debito'));
  return ok ? m : null;
}

const ehVazia = (l) => !l || !l.some((c) => String(c || '').trim());

/** Colunas pelo CONTEÚDO (sem cabeçalho): data = mais datas; valor = mais valores; descrição = texto mais longo. */
function mapaPeloConteudo(linhas, ref) {
  const corpo = linhas.filter((l) => !ehVazia(l)).slice(0, 200);
  if (!corpo.length) return null;
  const ncol = Math.max(...corpo.map((l) => l.length));
  const nota = Array.from({ length: ncol }, () => ({ datas: 0, dinheiro: 0, texto: 0, tam: 0, cheias: 0 }));
  for (const l of corpo) {
    l.forEach((c, i) => {
      const s = String(c || '').trim();
      if (!s) return;
      nota[i].cheias++;
      if (lerDataFlex(s, ref) && /\d/.test(s)) nota[i].datas++;
      else if (pareceDinheiro(s)) nota[i].dinheiro++;
      else if (/[A-Za-zÀ-ú]{2,}/.test(s)) { nota[i].texto++; nota[i].tam += s.length; }
    });
  }
  const linhasComData = corpo.length;
  const col = (crit) => nota.map((x, i) => ({ i, ...x })).filter(crit);
  const datas = col((x) => x.datas >= Math.max(1, linhasComData * 0.4)).sort((a, b) => b.datas - a.datas);
  const dinheiro = col((x) => x.dinheiro >= Math.max(1, linhasComData * 0.3)).sort((a, b) => a.i - b.i);
  const textos = col((x) => x.texto >= Math.max(1, linhasComData * 0.4)).sort((a, b) => b.tam - a.tam);
  if (!datas.length || !dinheiro.length || !textos.length) return { incerto: true, ncol };
  const m = { data: datas[0].i, descricao: textos[0].i };
  if (dinheiro.length === 1) m.valor = dinheiro[0].i;
  else {
    // várias colunas de dinheiro: valor + saldo (o saldo tem quase todas as linhas e vem por último) ou
    // débito + crédito (cada linha tem só uma das duas cheias) -> sem nome, não dá para ter certeza
    const [a, b] = dinheiro;
    const cheia = (c) => { const t = String(c || '').trim(); return !!t && /[1-9]/.test(t); }; // "0,00" = vazia
    const exclusivas = corpo.filter((l) => cheia(l[a.i]) !== cheia(l[b.i])).length;
    if (dinheiro.length === 2 && exclusivas >= corpo.length * 0.8) return { incerto: true, ncol, sugestao: { ...m, debito: a.i, credito: b.i } };
    return { incerto: true, ncol, sugestao: { ...m, valor: a.i, saldo: dinheiro.at(-1).i } };
  }
  return { mapa: m, ncol };
}

// ---------------------------------------------------------------------------------- modelos salvos
/** "Assinatura" do arquivo para achar o modelo salvo: nomes das colunas do cabeçalho, ou nº de colunas + tipos. */
export function assinatura(linhas, idxCab) {
  if (idxCab >= 0) return `cab:${linhas[idxCab].map(nc).join('|')}`;
  const corpo = linhas.filter((l) => !ehVazia(l)).slice(0, 30);
  const ncol = Math.max(0, ...corpo.map((l) => l.length));
  return `col:${ncol}`;
}

/**
 * Converte o mapeamento antigo da conta ({data: 'nome da coluna', ...}) ou um modelo ({colunas: {campo: índice},
 * cabecalho}) num mapa {campo: índice} para estas linhas. Devolve {mapa, idxCab} ou null.
 */
function aplicarMapeamento(linhas, mp) {
  if (!mp) return null;
  if (mp.colunas) {
    let idxCab = mp.cabecalho ?? -1;
    if (mp.nomes_cabecalho) { // acha a linha do cabeçalho pelos nomes (o arquivo pode ter um preâmbulo diferente)
      const alvo = mp.nomes_cabecalho.map(nc).join('|');
      const i = linhas.findIndex((l) => l.map(nc).join('|') === alvo);
      if (i >= 0) idxCab = i;
    }
    return { mapa: { ...mp.colunas }, idxCab, modelo: mp };
  }
  // formato antigo: nomes das colunas
  for (let i = 0; i < Math.min(40, linhas.length); i++) {
    const cab = linhas[i].map((c) => String(c || '').trim());
    if (!cab.includes(mp.data)) continue;
    const mapa = {};
    for (const campo of CAMPOS) if (mp[campo]) { const j = cab.indexOf(mp[campo]); if (j >= 0) mapa[campo] = j; }
    return { mapa, idxCab: i, modelo: { inverter_sinal: mp.inverter_sinal ?? null } };
  }
  return null;
}

// ------------------------------------------------------------------------------------ prévia
/** Prévia das primeiras linhas (para a tela de mapeamento manual): mascarada na tela, nunca guardada. */
export function previaDasLinhas(linhas, max = 25) {
  const ncol = Math.max(0, ...linhas.slice(0, 200).map((l) => l.length));
  // mascarada (CPF, agência, conta, cartão) mesmo só aparecendo na tela
  return { ncol, linhas: linhas.slice(0, max).map((l) => Array.from({ length: ncol }, (_, i) => mascarar(String(l[i] ?? '').trim()).slice(0, 80))) };
}

function pedirMapeamento(linhas, motivo, sugestao = null, idxCab = -1) {
  const pv = previaDasLinhas(linhas);
  const colunas = idxCab >= 0 ? pv.linhas[idxCab] || [] : Array.from({ length: pv.ncol }, (_, i) => `Coluna ${i + 1}`);
  throw new ErroImportacao(`${motivo} Aponte na prévia qual coluna é a data, a descrição e o valor (o app guarda como modelo para a próxima vez).`,
    { precisa_mapeamento: true, colunas, previa: pv.linhas, ncol: pv.ncol, sugestao, cabecalho: idxCab, assinatura: assinatura(linhas, idxCab) });
}

// ------------------------------------------------------------------------------------ leitura
/**
 * Linhas da planilha -> resultado de importação.
 * opts: {mapeamento (manual ou antigo da conta), modelos [{assinatura, ...}], tipoConta ('conta'|'cartao'),
 *        formato ('csv'|'xlsx'|'xls'|'txt'), cidades (extras)}
 */
export function lerPlanilha(linhas, opts = {}) {
  const tipoContaEscolhida = opts.tipoConta || 'conta';
  linhas = linhas.map((l) => (l || []).map((c) => String(c ?? '').replace(/\u00a0/g, ' ').trim()));
  if (!linhas.some((l) => !ehVazia(l))) throw new ErroImportacao('O arquivo está vazio.');
  const textoTodo = opts.textoDocumento || linhas.slice(0, 400).map((l) => l.join(' ')).join('\n');
  const ref = referenciaDoDocumento(textoTodo);

  // 1) modelo/mapeamento manual; 2) cabeçalho por sinônimos; 3) conteúdo
  let mapa = null, idxCab = -1, modelo = null, como = null;
  const manual = aplicarMapeamento(linhas, opts.mapeamento);
  if (manual) ({ mapa, idxCab, modelo } = manual), (como = 'mapeamento');
  if (!mapa) {
    let melhor = null;
    for (let i = 0; i < Math.min(40, linhas.length); i++) {
      const m = mapaDoCabecalho(linhas[i]);
      if (m && (!melhor || Object.keys(m).length > Object.keys(melhor.m).length)) melhor = { m, i };
    }
    if (melhor) {
      const salvo = (opts.modelos || []).find((x) => x.assinatura === assinatura(linhas, melhor.i));
      if (salvo) ({ mapa, idxCab, modelo } = aplicarMapeamento(linhas, salvo)), (como = 'modelo');
      else { mapa = melhor.m; idxCab = melhor.i; como = 'cabecalho'; }
    }
  }
  if (!mapa) {
    const salvo = (opts.modelos || []).find((x) => x.assinatura === assinatura(linhas, -1));
    if (salvo) ({ mapa, idxCab, modelo } = aplicarMapeamento(linhas, salvo)), (como = 'modelo');
  }
  if (!mapa) {
    const pc = mapaPeloConteudo(linhas, ref);
    if (!pc || pc.incerto) pedirMapeamento(linhas, 'Não consegui ter certeza de quais são as colunas deste arquivo.', pc?.sugestao || null);
    mapa = pc.mapa; como = 'conteudo';
  }
  const tem = (c) => mapa[c] !== undefined && mapa[c] !== null && mapa[c] >= 0;
  if (!tem('data') || !tem('descricao') || !(tem('valor') || tem('credito') || tem('debito'))) {
    pedirMapeamento(linhas, 'Faltou indicar a coluna da data, da descrição ou do valor.', mapa, idxCab);
  }

  // formato dos números pelo arquivo INTEIRO
  const colsValor = ['valor', 'credito', 'debito', 'saldo'].filter(tem).map((c) => mapa[c]);
  const corpo = linhas.map((l, i) => ({ l, i })).filter(({ i }) => i > idxCab);
  const fmt = modelo?.formato_numero || detectarFormatoNumerico(corpo.flatMap(({ l }) => colsValor.map((j) => l[j])));

  // é fatura de cartão? (conta escolhida, colunas de cartão, ou palavras do texto)
  const colsCartao = ['parcela', 'cartao_final', 'cartao_tipo', 'titular', 'titularidade'].filter(tem).length;
  const tipoTexto = tipoDoDocumento(textoTodo);
  const ehCartaoArquivo = colsCartao >= 2 || (tipoTexto === 'cartao' && colsCartao >= 1) || opts.tipoArquivo === 'cartao';
  const cartao = tipoContaEscolhida === 'cartao' || ehCartaoArquivo;

  const cel = (l, c) => (tem(c) ? String(l[mapa[c]] ?? '').trim() : '');
  const transacoes = [], descartadas = [], totais = [];
  const cabNomes = idxCab >= 0 ? linhas[idxCab].map(nc).join('|') : null;
  for (const { l, i } of corpo) {
    const bruta = l.filter(Boolean).join(' | ');
    if (ehVazia(l)) continue;
    if (cabNomes && l.map(nc).join('|') === cabNomes) { descartadas.push({ motivo: 'cabecalho', linha: bruta }); continue; }
    const desc0 = (cel(l, 'descricao') || cel(l, 'tipo_transacao')).replace(/\s+/g, ' ');
    const txtData = cel(l, 'data');
    const motivo = motivoDescarte(desc0 || txtData || bruta);
    // valor
    let valor = null, valorTxt = '';
    try {
      if (tem('valor') && cel(l, 'valor')) { valorTxt = cel(l, 'valor'); valor = lerValorFmt(valorTxt, fmt); }
      else {
        const cr = cel(l, 'credito'), db = cel(l, 'debito');
        const vc = cr ? Math.abs(lerValorFmt(cr, fmt)) : 0, vd = db ? Math.abs(lerValorFmt(db, fmt)) : 0;
        if (cr || db) { valor = vc - vd; valorTxt = cr || db; if (!vc && !vd) valor = 0; }
      }
    } catch { valor = undefined; }
    if (motivo === 'total' && valor !== null && valor !== undefined) { totais.push({ rotulo: (desc0 || txtData).slice(0, 40).toLowerCase(), valor }); descartadas.push({ motivo, linha: bruta }); continue; }
    if (motivo) { descartadas.push({ motivo, linha: bruta }); continue; }
    if (tem('saldo') && !desc0 && valor === null) { descartadas.push({ motivo: 'saldo', linha: bruta }); continue; }
    const d = lerDataFlex(txtData, ref || undefined);
    // antes do 1º lançamento, linha sem data e sem valor é título/cabeçalho
    if (!d && !transacoes.length && (valor === undefined || valor === null)) { descartadas.push({ motivo: 'cabecalho', linha: bruta }); continue; }
    if (valor === undefined) { descartadas.push({ motivo: 'valor_invalido', linha: bruta }); continue; }
    if (valor === null || (valor === 0 && !valorTxt)) { descartadas.push({ motivo: 'sem_valor', linha: bruta }); continue; }
    if (!d) { descartadas.push({ motivo: txtData ? 'data_invalida' : 'sem_data', linha: bruta }); continue; }
    if (!desc0) { descartadas.push({ motivo: 'sem_valor', linha: bruta }); continue; }
    // D/C em coluna própria
    const dc = normalizar(cel(l, 'dc'));
    if (/^(D|DEB|DEBITO|-)$/.test(dc)) valor = -Math.abs(valor);
    else if (/^(C|CRED|CREDITO|\+)$/.test(dc)) valor = Math.abs(valor);
    transacoes.push({ i, data: d.data, semAno: d.semAno, valor, valorTxt, desc0, l, tipo: cel(l, 'descricao') ? cel(l, 'tipo_transacao') || null : null });
  }

  // sinal: na fatura do cartão o gasto vem positivo. Decide pelo arquivo todo (maioria positiva = inverter).
  const avisos = [];
  let inverter = modelo?.inverter_sinal;
  if ((inverter === null || inverter === undefined) && cartao && transacoes.length && !tem('credito') && !tem('debito') && !tem('dc')) {
    const positivos = transacoes.filter((t) => t.valor > 0).length;
    inverter = positivos / transacoes.length > 0.5;
    if (inverter) avisos.push('Fatura de cartão: valores positivos tratados como gastos e negativos (pagamentos, estornos) como créditos.');
  }
  const saida = [];
  let creditosPorPalavra = 0;
  for (const t of transacoes) {
    let valor = inverter ? -t.valor : t.valor;
    // cartão: estorno/pagamento sem sinal no arquivo é crédito
    if (cartao && valor < 0 && pareceCreditoNoCartao(t.desc0) && !/^-|\(|-$|D$/i.test(t.valorTxt.trim())) { valor = -valor; creditosPorPalavra++; }
    // parcela: coluna própria ou no texto da descrição
    let parcela = tem('parcela') ? extrairParcela(cel(t.l, 'parcela'), { noFim: false }) : null;
    let desc = t.desc0;
    const naDesc = extrairParcela(desc, { noFim: cartao });
    if (naDesc) { parcela = parcela || naDesc; if (cartao) desc = naDesc.resto || desc; } // na conta, o texto fica
    // cidade grudada (só em cartão)
    let cidade = tem('cidade') ? cel(t.l, 'cidade') || null : null;
    if (cartao && !cidade) {
      const sc = separarCidade(desc, opts.cidades || []);
      if (sc.cidade) { desc = sc.estabelecimento; cidade = sc.cidade; }
    }
    const cart = extrairCartao(cel(t.l, 'cartao_final'), cel(t.l, 'cartao_tipo') || cel(t.l, 'parcela'));
    const descricao = comParcela(desc, parcela && parcela.n >= 2 && valor < 0 && cartao ? parcela : null);
    const tr = { data: t.data, valor, descricao, tipoTransacao: t.tipo ? t.tipo.replace(/\s+/g, ' ') : null, fitid: cel(t.l, 'documento') && opts.formato === 'ofx' ? cel(t.l, 'documento') : null };
    if (cartao && parcela && valor < 0) {
      tr.dataCompra = t.data;
      if (parcela.k > 1) tr.data = somaMesesIso(t.data, parcela.k - 1);
    }
    if (parcela) { tr.parcela_k = parcela.k; tr.parcela_n = parcela.n; }
    if (cidade) tr.cidade = cidade;
    if (cart.final) tr.cartao_final = cart.final;
    if (cart.tipo) tr.cartao_tipo = cart.tipo;
    const titular = cel(t.l, 'titular') || cel(t.l, 'titularidade');
    if (titular) tr.titular = titular.slice(0, 60);
    if (/ADICIONAL/.test(normalizar(cel(t.l, 'titularidade')))) tr.adicional = true;
    if (t.semAno) tr.semAno = true;
    saida.push(tr);
  }
  if (creditosPorPalavra) avisos.push(`${creditosPorPalavra} estorno(s)/pagamento(s) sem sinal tratados como crédito.`);
  // fatura do mês (cartão com referência "FATURA JAN 27"/vencimento)
  if (cartao && ref && (ref.fonte === 'fatura' || ref.fonte === 'vencimento')) {
    const fat = `${ref.ano}-${String(ref.mes).padStart(2, '0')}`;
    for (const t of saida) if (t.valor < 0) t.fatura = fat;
  }
  const semAno = saida.filter((t) => t.semAno).length;
  if (semAno) avisos.push(`${semAno} data(s) sem ano: o ano veio ${ref ? `do documento (${String(ref.mes).padStart(2, '0')}/${ref.ano})` : 'do mês atual'}.`);
  saida.forEach((t) => delete t.semAno);
  const conf = conferirTotais(totais, saida, cartao ? 'cartao' : 'conta');
  if (conf) avisos.push(conf);
  if (!saida.length && descartadas.length) {
    pedirMapeamento(linhas, 'Nenhuma linha virou lançamento com as colunas que encontrei.', mapa, idxCab);
  }
  return {
    transacoes: saida, formato: opts.formato || 'csv', fonte: `auto-planilha`,
    tipoConta: ehCartaoArquivo ? 'cartao' : null,
    ignorados: descartadas.length, descartes: resumoDescartes(descartadas), avisos,
    leitura: {
      como, colunas: mapa, cabecalho: idxCab, formato_numero: fmt, assinatura: assinatura(linhas, idxCab), referencia: ref,
      nomes_cabecalho: idxCab >= 0 ? linhas[idxCab] : null, previa: previaDasLinhas(linhas),
    },
  };
}
