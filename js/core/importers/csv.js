// Leitor de CSV de conta e cartão. Detecta separador, cabeçalho e colunas pelo nome;
// se não conseguir, pede o mapeamento (ErroImportacao com precisa_mapeamento).
// Mapeamento: {data, descricao, valor|null, credito|null, debito|null, inverter_sinal: bool|null}
import { decodificar, ErroImportacao, parseData, parseValor } from '../util.js';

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

export function lerCsv(bytes, mapeamento = null, tipoConta = 'conta') {
  const texto = decodificar(bytes);
  const linhas = linhasCsv(texto, separador(texto));
  if (!linhas.length) throw new ErroImportacao('CSV vazio.');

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
