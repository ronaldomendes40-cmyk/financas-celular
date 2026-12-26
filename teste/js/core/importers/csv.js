// Leitor de CSV de conta e cartão. Detecta separador, cabeçalho e colunas pelo nome;
// se não conseguir, pede o mapeamento (ErroImportacao com precisa_mapeamento).
// Mapeamento: {data, descricao, valor|null, credito|null, debito|null, inverter_sinal: bool|null}
import { decodificar, ErroImportacao, normalizar, parseData, parseValor } from '../util.js';
import { dataDaParcela } from './pdf.js';

const SINONIMOS = {
  data: ['data', 'date', 'data lancamento', 'data de lancamento', 'data da compra', 'data movimento',
    'data mov', 'dt', 'data transacao'],
  descricao: ['descricao', 'historico', 'lancamento', 'estabelecimento', 'title', 'description', 'memo',
    'detalhes', 'titulo', 'descricao do lancamento'],
  valor: ['valor', 'amount', 'valor (r$)', 'valor r$', 'valor em r$', 'quantia', 'valor rs', 'valor (rs)'],
  credito: ['credito', 'creditos', 'entrada', 'entradas', 'credito (r$)'],
  debito: ['debito', 'debitos', 'saida', 'saidas', 'debito (r$)'],
};

const norm = (s) => (s || '').normalize('NFKD').replace(/[^\x00-\x7F]/g, '').toLowerCase().trim().split(/\s+/).join(' ');

function separador(texto) {
  const amostra = texto.split(/\r?\n/).slice(0, 15).join('\n');
  const cont = (c) => amostra.split(c).length - 1;
  return [';', ',', '\t'].reduce((a, b) => (cont(b) > cont(a) ? b : a));
}

/** Parser de CSV com aspas. */
export function linhasCsv(texto, sep) {
  const linhas = [];
  let linha = [], campo = '', aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += ch;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((c) => c.trim()));
}

function autoMapear(cab) {
  const normal = new Map(cab.map((c) => [norm(c), c]));
  const m = {};
  for (const [campo, nomes] of Object.entries(SINONIMOS)) {
    const achado = nomes.find((n) => normal.has(n));
    m[campo] = achado ? normal.get(achado) : null;
  }
  return m.data && m.descricao && (m.valor || (m.credito && m.debito)) ? m : null;
}

export function lerCsv(bytes, mapeamento = null, tipoConta = 'conta', apelidoConta = '') {
  const texto = decodificar(bytes);
  const linhas = linhasCsv(texto, separador(texto));
  if (!linhas.length) throw new ErroImportacao('CSV vazio.');
  if (ehCsvItauConsolidado(linhas[0])) {
    // arquivo de cartão: escolhida uma conta corrente, a importação recusa logo (conferirTipo)
    if (tipoConta !== 'cartao') return { transacoes: [], formato: 'csv', tipoConta: 'cartao', ignorados: 0, avisos: [] };
    return lerCsvItauConsolidado(linhas, apelidoConta);
  }

  let idxCab = -1, mapa = null;
  for (let i = 0; i < Math.min(20, linhas.length); i++) {
    const cab = linhas[i].map((c) => c.trim());
    if (mapeamento) {
      if (cab.includes(mapeamento.data)) { idxCab = i; mapa = mapeamento; break; }
    } else {
      const auto = autoMapear(cab);
      if (auto) { idxCab = i; mapa = auto; break; }
    }
  }
  if (!mapa) {
    const candidatas = linhas.slice(0, 20).reduce((a, b) => (b.length > a.length ? b : a));
    throw new ErroImportacao('Não reconheci as colunas do CSV. Indique qual coluna é a data, a descrição e o valor.',
      { precisa_mapeamento: true, colunas: candidatas.map((c) => c.trim()) });
  }
  const cab = linhas[idxCab].map((c) => c.trim());
  const pos = {};
  for (const campo of ['data', 'descricao', 'valor', 'credito', 'debito']) {
    const i = mapa[campo] ? cab.indexOf(mapa[campo]) : -1;
    pos[campo] = i >= 0 ? i : null;
  }
  if (pos.data === null || pos.descricao === null || (pos.valor === null && (pos.credito === null || pos.debito === null))) {
    throw new ErroImportacao('Mapeamento de colunas incompleto.', { precisa_mapeamento: true, colunas: cab });
  }
  const cel = (linha, campo) => (pos[campo] !== null && pos[campo] < linha.length ? linha[pos[campo]].trim() : '');

  const transacoes = [];
  let ignorados = 0;
  for (const linha of linhas.slice(idxCab + 1)) {
    try {
      const data = parseData(cel(linha, 'data'));
      const desc = cel(linha, 'descricao').split(/\s+/).filter(Boolean).join(' ');
      if (!desc || /^SALDO\b/.test(norm(desc).toUpperCase())) { ignorados++; continue; }
      let valor;
      if (pos.valor !== null && cel(linha, 'valor')) valor = parseValor(cel(linha, 'valor'));
      else {
        const cr = cel(linha, 'credito');
        const db = cel(linha, 'debito');
        valor = cr ? Math.abs(parseValor(cr)) : -Math.abs(parseValor(db));
      }
      transacoes.push({ data, valor, descricao: desc, tipoTransacao: null, fitid: null });
    } catch { ignorados++; }
  }

  const avisos = [];
  let inverter = mapa.inverter_sinal;
  if ((inverter === null || inverter === undefined) && tipoConta === 'cartao' && transacoes.length) {
    const positivos = transacoes.filter((t) => t.valor > 0).length;
    inverter = positivos / transacoes.length > 0.6;
    if (inverter) avisos.push('CSV de cartão com compras positivas: valores positivos tratados como gastos.');
  }
  if (inverter) for (const t of transacoes) t.valor = -t.valor;
  return { transacoes, formato: 'csv', tipoConta: null, ignorados, avisos };
}

// ---- CSV "consolidado" do Itaú: fatura aberta do cartão + futuros da conta + próximas faturas --------
// Colunas: Data;Origem;Estabelecimento / Descrição;Meio / Tipo;Parcela;Valor (R$);Status
// - Origem "Cartão ... (Fatura Jan/27)": compra da fatura em aberto -> lançamento do cartão
//   (positivo = gasto; "Parcela k de n" -> data da cobrança, como na fatura em PDF). O pagamento da
//   fatura anterior não entra (já aparece na conta corrente como transferência).
//   O total de cada fatura vira um previsto do cartão no dia 1º do mês dela.
// - Origem "Conta Corrente - Lançamentos Futuros": previsto da conta corrente.
// - Origem "... (Próximas Faturas)": "Previsão Fatura" vira previsto do cartão; "Previsão Parcelas"
//   (total das parcelas futuras) é ignorado, porque já está dentro das próximas faturas.
const COLS_ITAU = ['data', 'origem', 'estabelecimento / descricao', 'meio / tipo', 'parcela', 'valor (r$)', 'status'];
const MESES_PT = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

export function ehCsvItauConsolidado(cab) {
  const c = cab.map((x) => norm(x));
  return COLS_ITAU.every((n) => c.includes(n));
}

/** "Fatura Jan/27" / "Fatura Fev/2027" -> {mes: '2027-01', rotulo: 'jan/2027'} */
function mesDaFatura(txt) {
  const m = normalizar(txt).match(/\bFATURA (JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\/(\d{2}|\d{4})\b/);
  if (!m) return null;
  const ano = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
  const n = MESES_PT.indexOf(m[1]) + 1;
  return { mes: `${ano}-${String(n).padStart(2, '0')}`, rotulo: `${m[1].toLowerCase()}/${ano}` };
}

const nomeCartao = (origem) => origem.replace(/\s*\(.*$/, '').trim();
const palavras = (s) => new Set(normalizar(s).split(/[^A-Z]+/).filter((w) => w.length > 2 && !['CARTAO', 'ITAU', 'CREDITO'].includes(w)));

export function lerCsvItauConsolidado(linhas, apelidoConta = '') {
  const cab = linhas[0].map((c) => norm(c));
  const col = Object.fromEntries(COLS_ITAU.map((n) => [n, cab.indexOf(n)]));
  const cel = (l, n) => (l[col[n]] || '').trim();
  const corpo = linhas.slice(1);

  // Mais de um cartão no arquivo: fica com o que combina com o nome da conta escolhida.
  const cartoes = [...new Set(corpo.map((l) => cel(l, 'origem')).filter((o) => /^CARTAO/.test(normalizar(o))).map(nomeCartao))];
  let cartao = cartoes[0] || null;
  if (cartoes.length > 1) {
    const doApelido = palavras(apelidoConta);
    const combina = cartoes.filter((c) => [...palavras(c)].some((w) => doApelido.has(w)));
    if (combina.length !== 1) {
      throw new ErroImportacao(`Este arquivo tem mais de um cartão (${cartoes.join(', ')}). Escolha na lista o cartão com o mesmo nome (ex.: "Cartão Black") para importar só as linhas dele.`);
    }
    cartao = combina[0];
  }

  const transacoes = [], previstos = [], faturas = new Map();
  let ignorados = 0, pagamentos = 0, parcelasTotais = 0, outros = 0;
  for (const l of corpo) {
    let data, valor;
    try { data = parseData(cel(l, 'data')); valor = parseValor(cel(l, 'valor (r$)')); } catch { ignorados++; continue; }
    const origem = cel(l, 'origem'), on = normalizar(origem);
    const desc = cel(l, 'estabelecimento / descricao').split(/\s+/).filter(Boolean).join(' ');
    const meio = normalizar(cel(l, 'meio / tipo')), parcela = normalizar(cel(l, 'parcela')), status = normalizar(cel(l, 'status'));
    if (/^CARTAO/.test(on) && nomeCartao(origem) !== cartao) { ignorados++; continue; }

    if (/LANCAMENTOS FUTUROS/.test(on)) {           // futuro da conta corrente
      previstos.push({ alvo: 'conta', data, valor, descricao: desc });
    } else if (/PROXIMAS FATURAS/.test(on)) {        // próximas faturas do cartão
      if (/PARCELAS/.test(meio)) { parcelasTotais++; ignorados++; continue; }
      const f = mesDaFatura(desc);
      previstos.push({ alvo: 'cartao', data, valor: -Math.abs(valor), fatura: f ? f.mes : data.slice(0, 7), rotulo: f ? f.rotulo : null, descricao: f ? `Fatura ${f.rotulo}` : desc });
    } else if (/^CARTAO/.test(on) && /\(FATURA /.test(on)) {  // compra da fatura em aberto
      const f = mesDaFatura(origem);
      if (valor < 0 && /PAGAMENTO|PGTO/.test(`${normalizar(desc)} ${parcela} ${status}`)) { pagamentos++; ignorados++; continue; }
      const k = parcela.match(/PARCELA (\d+) DE (\d+)/);
      const descricao = k ? `${desc} ${String(k[1]).padStart(2, '0')}/${String(k[2]).padStart(2, '0')}` : desc;
      transacoes.push({ data: dataDaParcela(data, descricao), valor: -valor, descricao, tipoTransacao: null, fitid: null,
        dataCompra: data, fatura: f ? f.mes : null });
      if (f) faturas.set(f.mes, { rotulo: f.rotulo, total: (faturas.get(f.mes)?.total || 0) + valor });
    } else { outros++; ignorados++; }
  }
  for (const [mes, f] of faturas) {
    if (f.total > 0) previstos.push({ alvo: 'cartao', data: `${mes}-01`, valor: -f.total, fatura: mes, rotulo: f.rotulo, descricao: `Fatura ${f.rotulo}` });
  }
  const avisos = [];
  if (pagamentos) avisos.push(`${pagamentos} pagamento(s) da fatura anterior não importado(s): já aparecem na conta corrente.`);
  if (parcelasTotais) avisos.push('O total de "parcelas futuras" não entrou na previsão: essas parcelas já estão dentro das próximas faturas.');
  if (outros) avisos.push(`${outros} linha(s) de outra origem não importada(s) (para a conta corrente, importe o extrato da conta).`);
  return { transacoes, previstos, cartao, formato: 'csv', tipoConta: 'cartao', ignorados, avisos };
}
