// Fluxo de importação: ler -> mascarar -> deduplicar -> gravar -> aplicar regras.
// O arquivo só existe na memória durante a leitura; nada dele é guardado.
import { estaPendente, inserir, obter } from './dados.js';
import { chaveDedup, destinoLancamento } from './destino.js';
import { ehCsvItauConsolidado, lerCsv, linhasCsv } from './importers/csv.js';
import { lerOfx } from './importers/ofx.js';
import { lerPdf } from './importers/pdf.js';
import { lerPdfGenerico } from './importers/pdfgenerico.js';
import { lerPlanilha, textoParaLinhas } from './importers/planilha.js';
import { ehXls, xlsParaLinhas } from './importers/xls.js';
import { ehXlsAntigo, ehZip, xlsxParaCsv } from './importers/xlsx.js';
import { mascarar } from './masking.js';
import { completarFatura } from './faturas.js';
import { gerarParcelas, parcelaJaCriada } from './parcelas.js';
import { ehSalario } from './previsao.js';
import { classificarNovo } from './regras.js';
import { agoraIso, ErroImportacao, normalizar } from './util.js';

export function detectarFormato(nome, bytes) {
  const cab = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
  if (cab.trimStart().startsWith('%PDF')) return 'pdf';
  if (bytes[0] === 0x89 && cab.slice(1, 4) === 'PNG') return 'imagem';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'imagem';
  if (cab.slice(0, 4) === 'RIFF' && cab.slice(8, 12) === 'WEBP') return 'imagem';
  if (ehZip(bytes)) return 'xlsx';
  if (ehXlsAntigo(bytes)) return 'xls';
  if (/OFXHEADER|<OFX>/i.test(cab)) return 'ofx';
  const ext = (nome || '').toLowerCase().split('.').pop();
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'txt' || ext === 'tsv' || ext === 'prn') return 'txt';
  return 'csv';
}

/**
 * Importação universal (21/12/2026, igual ao app novo): lê qualquer formato, em camadas.
 * 1 OFX/QFX (FITID) -> 2 planilhas CSV/TSV/TXT/XLSX/XLS -> 3 PDF (leitores do Itaú primeiro, senão o genérico)
 * -> 4 PDF escaneado ou foto: OCR no celular -> 5 mapeamento manual (ErroImportacao com a prévia; vira modelo).
 */
export async function lerArquivo(bytes, nomeArquivo, conta, mapeamento, getDocument, opts = {}) {
  const formato = detectarFormato(nomeArquivo, bytes);
  let resultado;
  if (formato === 'ofx') resultado = lerOfx(bytes);
  else if (formato === 'pdf') resultado = await lerPdf(bytes.slice(), getDocument, { ...opts, mapeamento, tipoConta: conta.tipo });
  else if (formato === 'imagem') {
    if (!opts.ocr) throw new ErroImportacao('Foto de extrato: a leitura por OCR só funciona no celular, no app.');
    resultado = lerPdfGenerico(await opts.ocr.imagem(bytes), { ...opts, mapeamento, tipoConta: conta.tipo, origem: 'ocr' });
  } else resultado = await lerPlanilhaDoArquivo(bytes, formato, conta, mapeamento, opts);
  resultado.formato = formato === 'txt' ? 'csv' : formato === 'imagem' ? 'pdf' : formato;
  if (formato === 'imagem') resultado.fonte = 'auto-ocr';
  return resultado;
}

async function lerPlanilhaDoArquivo(bytes, formato, conta, mapeamento, opts) {
  let linhas;
  if (formato === 'xls') {
    if (!ehXls(bytes)) throw new ErroImportacao('Este arquivo .xls não é uma planilha do Excel.');
    linhas = xlsParaLinhas(bytes);
  } else if (formato === 'xlsx') linhas = linhasCsv(await xlsxParaCsv(bytes), ';');
  else linhas = textoParaLinhas(bytes).linhas;
  if (linhas.length && ehCsvItauConsolidado(linhas[0].map((c) => String(c || '')))) {
    const texto = formato === 'csv' || formato === 'txt' ? bytes : new TextEncoder().encode(linhas.map((l) => l.join(';')).join('\n'));
    return lerCsv(texto, null, conta.tipo, conta.apelido); // CSV consolidado do Itaú: leitor próprio (traz previstos)
  }
  const doBanco = (opts.modelos || []).filter((m) => !m.conta_id || m.conta_id === conta.id);
  return lerPlanilha(linhas, { mapeamento: mapeamento || conta.csv_mapeamento || null, modelos: doBanco, tipoConta: conta.tipo, formato, cidades: opts.cidades });
}

/** Guarda o mapeamento manual como "modelo" (vale para os próximos arquivos com as mesmas colunas). */
export function salvarModelo(db, mapeamento, conta, leitura = null) {
  if (leitura && leitura.assinatura) mapeamento = { ...mapeamento, assinatura: leitura.assinatura, nomes_cabecalho: leitura.nomes_cabecalho ?? mapeamento.nomes_cabecalho };
  if (!mapeamento || !mapeamento.colunas || !mapeamento.assinatura) return null;
  db.modelos_importacao ||= [];
  const antigo = db.modelos_importacao.find((m) => m.assinatura === mapeamento.assinatura && (m.conta_id || null) === (conta.id || null));
  const dados = {
    nome: String(mapeamento.nome || conta.apelido || 'Modelo').slice(0, 60), assinatura: mapeamento.assinatura, conta_id: conta.id,
    colunas: mapeamento.colunas, cabecalho: mapeamento.cabecalho ?? -1, nomes_cabecalho: mapeamento.nomes_cabecalho || null,
    formato_numero: mapeamento.formato_numero || null, inverter_sinal: mapeamento.inverter_sinal ?? null, pdf: mapeamento.pdf || null, atualizado_em: agoraIso(),
  };
  if (antigo) { Object.assign(antigo, dados); return antigo; }
  return inserir(db, 'modelos_importacao', { ...dados, criado_em: agoraIso() });
}

// Campos próprios da importação universal (só os que vieram). Final do cartão = só 4 dígitos.
function camposExtras(t) {
  const x = {};
  if (t.cidade) x.cidade = String(t.cidade).slice(0, 60);
  if (t.parcela_k && t.parcela_n) { x.parcela_k = t.parcela_k; x.parcela_n = t.parcela_n; }
  if (t.cartao_final && /^\d{4}$/.test(t.cartao_final)) x.cartao_final = t.cartao_final;
  if (t.cartao_tipo) x.cartao_tipo = t.cartao_tipo;
  if (t.titular) x.titular = mascarar(String(t.titular)).slice(0, 60);
  return x;
}

/**
 * Chave por transação.
 * OFX: FITID (único por conta); se repetido no arquivo, FITID+data+valor+ocorrência.
 * CSV/PDF: data + valor + descrição normalizada + nº da ocorrência no arquivo
 * (duas compras idênticas no mesmo dia continuam sendo duas).
 */
async function chaves(resultado, contaId) {
  const fitids = new Map();
  for (const t of resultado.transacoes) if (t.fitid) fitids.set(t.fitid, (fitids.get(t.fitid) || 0) + 1);
  const ocorr = new Map();
  const out = [];
  for (const t of resultado.transacoes) {
    if (resultado.formato === 'ofx' && t.fitid && fitids.get(t.fitid) === 1) {
      out.push(await chaveDedup('ofx', contaId, t.fitid));
      continue;
    }
    const base = resultado.formato === 'ofx' && t.fitid
      ? ['ofx-rep', t.fitid, t.data, t.valor]
      : ['txt', t.data, t.valor, normalizar(mascarar(t.descricao))];
    const k = base.join('|');
    ocorr.set(k, (ocorr.get(k) || 0) + 1);
    out.push(await chaveDedup(base[0], contaId, ...base.slice(1), ocorr.get(k)));
  }
  return out;
}

/** OFX e PDF dizem se são de conta ou de cartão: importar no lugar errado misturaria os dados. */
export function conferirTipo(tipoArquivo, conta) {
  if (!tipoArquivo || tipoArquivo === conta.tipo) return;
  const oque = tipoArquivo === 'cartao' ? 'uma fatura de cartão de crédito' : 'um extrato de conta corrente';
  const onde = tipoArquivo === 'cartao' ? 'um cartão' : 'uma conta';
  throw new ErroImportacao(
    `Este arquivo é ${oque}, mas você escolheu '${conta.apelido}'. Escolha ${onde} na lista (ou cadastre em "+ Nova conta ou cartão"). Nada foi importado.`,
    { tipo_arquivo: tipoArquivo },
  );
}

export async function importar(db, bytes, nomeArquivo, contaId, mapeamento, getDocument, opts = {}) {
  const conta = obter(db, 'contas', contaId);
  if (!conta) throw new ErroImportacao('Escolha a conta/cartão deste extrato.');
  const resultado = await lerArquivo(bytes, nomeArquivo, conta, mapeamento, getDocument, { ...opts, modelos: db.modelos_importacao });
  const formato = resultado.formato;
  conferirTipo(resultado.tipoConta, conta);
  if (mapeamento && mapeamento.colunas) { if (mapeamento.salvar !== false) salvarModelo(db, mapeamento, conta, resultado.leitura); }
  else if (formato === 'csv' && mapeamento) conta.csv_mapeamento = mapeamento;

  const ks = await chaves(resultado, conta.id);
  const existentes = new Set(db.lancamentos.map((l) => l.chave_dedup).filter(Boolean));
  const imp = inserir(db, 'importacoes', {
    criado_em: agoraIso(), formato, fonte: resultado.fonte || formato, conta_id: conta.id, lidos: resultado.transacoes.length, existentes: 0, novos: 0,
  });
  let porRegra = 0, pendentes = 0, novos = 0;
  const outraFonte = duplicadosDeOutraFonte(db, conta.id, resultado.fonte || formato, resultado.transacoes, ks);
  const jaCriada = parcelaJaCriada(db, conta.id);
  const inseridos = [];
  const cartao = conta.tipo === 'cartao';
  const porChave = new Map(db.lancamentos.filter((l) => l.conta_id === conta.id && l.chave_dedup).map((l) => [l.chave_dedup, l]));
  resultado.transacoes.forEach((t, i) => {
    const chave = ks[i];
    // já existe: NÃO mexe em nada (só completa a data da compra e a fatura, se estiverem vazias)
    if (existentes.has(chave)) { completarFatura(db, porChave.get(chave), t); return; }
    const desc = mascarar(t.descricao).slice(0, 300);
    if (jaCriada(t, desc)) return;     // parcela que o app já tinha criado a partir da fatura anterior
    if (outraFonte.has(i)) { completarFatura(db, obter(db, 'lancamentos', outraFonte.get(i)), t); return; } // já veio por outro arquivo
    existentes.add(chave);
    const l = inserir(db, 'lancamentos', {
      data: t.data, valor_centavos: Math.abs(t.valor), tipo: t.valor > 0 ? 'entrada' : 'saida',
      descricao: desc, tipo_transacao: mascarar(t.tipoTransacao) || null, destino: destinoLancamento(desc, t.data, t.tipoTransacao),
      categoria_id: null, pessoa_id: null, motivo: null, conta_id: conta.id, origem: formato,
      fitid: t.fitid || null, chave_dedup: chave, importacao_id: imp.id, classificado_por: null, criado_em: agoraIso(),
      data_compra: cartao ? t.dataCompra || null : null, fatura: cartao ? t.fatura || null : null,
      ...camposExtras(t),
    });
    if (classificarNovo(db, l)) porRegra++;
    if (estaPendente(db, l)) pendentes++;
    inseridos.push(l);
    novos++;
  });
  // Compra parcelada ("LOJA 05/10"): cria as parcelas dos próximos meses, com a mesma classificação.
  let parcelasCriadas = 0;
  for (const l of inseridos) parcelasCriadas += gerarParcelas(db, l, imp.id);
  imp.novos = novos;
  imp.existentes = imp.lidos - novos;
  const avisos = [...resultado.avisos];
  const { saldo, previstos: doExtrato } = guardarSaldoEFuturos(db, conta, resultado, imp.id);
  const doArquivo = guardarPrevistosDoArquivo(db, conta, resultado, imp.id, avisos);
  const previstos = doExtrato + doArquivo;
  return {
    saldo, previstos, parcelas_criadas: parcelasCriadas,
    importacao_id: imp.id, formato, conta: conta.apelido, lidos: imp.lidos, existentes: imp.existentes,
    novos, classificados_por_regra: porRegra, pendentes, ignorados: resultado.ignorados, avisos,
    descartes: resultado.descartes || [], leitura: resultado.leitura ? { como: resultado.leitura.como, formato_numero: resultado.leitura.formato_numero || null, ocr: resultado.fonte === 'auto-ocr' } : null,
  };
}

/**
 * Extrato de conta com saldo no topo: guarda o saldo e troca os previstos "do extrato" desta conta
 * pelos futuros deste arquivo. Só se o extrato não for mais antigo que o último saldo conhecido.
 */
function guardarSaldoEFuturos(db, conta, resultado, importacaoId) {
  if (conta.tipo !== 'conta' || !resultado.saldo) return { saldo: null, previstos: 0 };
  const { data, valor } = resultado.saldo;
  const ultimo = db.saldos.filter((x) => x.conta_id === conta.id).map((x) => x.data).sort().at(-1);
  if (ultimo && data < ultimo) return { saldo: null, previstos: 0 };
  db.saldos = db.saldos.filter((x) => !(x.conta_id === conta.id && x.data === data));
  inserir(db, 'saldos', { conta_id: conta.id, data, valor_centavos: valor, origem: 'extrato', importacao_id: importacaoId, criado_em: agoraIso() });
  guardarSaldoDoDia(db, conta, resultado, importacaoId);
  db.previstos = db.previstos.filter((p) => !(p.conta_id === conta.id && p.origem === 'extrato'));
  const futuros = resultado.futuros || [];
  for (const f of futuros) {
    const descricao = mascarar(f.descricao).slice(0, 300);
    inserir(db, 'previstos', {
      data: f.data, valor_centavos: Math.abs(f.valor), tipo: f.valor > 0 ? 'entrada' : 'saida', descricao,
      salario: f.valor > 0 && ehSalario(f.tipoTransacao, descricao), conta_id: conta.id, origem: 'extrato', importacao_id: importacaoId,
    });
  }
  return { saldo: { data, valor_centavos: valor }, previstos: futuros.length };
}

/**
 * Último "saldo do dia" da tabela do extrato: é o saldo exato depois do último lançamento listado (o saldo
 * do topo pode já incluir movimentos que a tabela ainda não mostra). Vem impresso SEM sinal: o sinal é o
 * que fica mais perto de "saldo do topo - lançamentos listados depois daquele dia".
 * Serve de âncora para o saldo no fim de cada mês (painel).
 */
function guardarSaldoDoDia(db, conta, resultado, importacaoId) {
  const dia = resultado.saldoDia;
  if (!dia || dia.data >= resultado.saldo.data) return;
  const depois = resultado.transacoes.filter((t) => t.data > dia.data && t.data <= resultado.saldo.data).reduce((a, t) => a + t.valor, 0);
  const esperado = resultado.saldo.valor - depois;
  const valor = Math.abs(dia.valor - esperado) <= Math.abs(-dia.valor - esperado) ? dia.valor : -dia.valor;
  db.saldos = db.saldos.filter((x) => !(x.conta_id === conta.id && x.data === dia.data));
  inserir(db, 'saldos', { conta_id: conta.id, data: dia.data, valor_centavos: valor, origem: 'saldo_dia', importacao_id: importacaoId, criado_em: agoraIso() });
}

/**
 * Dedup entre formatos: o mesmo lançamento pode chegar por arquivos diferentes (ex.: CSV da fatura em
 * aberto e, depois, o PDF da fatura fechada), com descrições e às vezes datas diferentes. Numa mesma conta,
 * compara com os lançamentos que vieram de OUTRA FONTE. Fonte = o tipo de arquivo, ou o layout quando o
 * leitor diz (`resultado.fonte`, ex. "pdf-demonstrativo"): dois PDFs de layouts diferentes da mesma fatura
 * também não duplicam. Em passadas, do mais certo para o menos certo (cada existente casa com uma transação só):
 * 1. mesma chave (já existe; só marca como usado);
 * 2. mesma data e mesmo valor (com sinal);
 * 3. data incerta no arquivo (`dataAprox`): mesmo valor dentro do intervalo, a data mais perto;
 * 4. mesmo valor e mesma descrição (sem espaços e sem o nº da parcela) até 7 dias de diferença (arquivos
 *    montados de telas, que às vezes erram o dia).
 * Devolve um Map: índice da transação que já existe -> id do lançamento existente.
 */
export function duplicadosDeOutraFonte(db, contaId, fonte, transacoes, chavesDasTransacoes) {
  const fonteDe = (l) => (obter(db, 'importacoes', l.importacao_id) || {}).fonte || l.origem;
  const so = (d) => normalizar(mascarar(d || '')).replace(/\s*\d{2}\/\d{2}$/, '').replace(/[^A-Z0-9]/g, '');
  const lista = db.lancamentos
    .filter((l) => l.conta_id === contaId && !['manual', 'parcela'].includes(l.origem) && fonteDe(l) !== fonte)
    .map((l) => ({ id: l.id, data: l.data, valor: l.tipo === 'entrada' ? l.valor_centavos : -l.valor_centavos, chave: l.chave_dedup, desc: so(l.descricao), usado: false }));
  const dias = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
  const dup = new Map(); // índice da transação -> id do lançamento que já existe
  const pular = new Set(); // transações que já existem pela chave
  const passada = (condicao, escolher = (cs) => cs[0]) => transacoes.forEach((t, i) => {
    if (dup.has(i) || pular.has(i)) return;
    const cs = lista.filter((c) => !c.usado && c.valor === t.valor && condicao(c, t, i));
    const x = cs.length ? escolher(cs, t) : null;
    if (x) { x.usado = true; dup.set(i, x.id); }
  });
  const perto = (cs, t) => cs.sort((a, b) => dias(a.data, t.data) - dias(b.data, t.data))[0];
  const chavesSet = chavesDasTransacoes || [];
  // 1: chave igual (a transação já existe e não entra; o existente não pode casar com outra)
  const daConta = new Set(db.lancamentos.filter((l) => l.conta_id === contaId).map((l) => l.chave_dedup).filter(Boolean));
  transacoes.forEach((t, i) => {
    if (!daConta.has(chavesSet[i])) return;
    pular.add(i);
    const x = lista.find((c) => !c.usado && c.chave === chavesSet[i]);
    if (x) x.usado = true;
  });
  passada((c, t) => c.data === t.data);
  passada((c, t) => !!t.dataAprox && c.data >= t.dataAprox.de && c.data <= t.dataAprox.ate, perto);
  passada((c, t) => c.desc && c.desc === so(t.descricao) && dias(c.data, t.data) <= 7, perto);
  return dup;
}

/**
 * Previstos que vêm no próprio arquivo (CSV consolidado do Itaú): faturas do cartão e futuros da conta
 * corrente. Nunca sobrepõem o que já existe:
 * - fatura do cartão: os previstos "do arquivo" anteriores desse cartão são trocados pelos novos; se você
 *   já informou à mão uma fatura do mesmo cartão no mesmo mês, a sua fica e o app só avisa a diferença;
 * - futuro da conta: entra só se não houver previsto igual (mesma conta, data, valor e sentido).
 */
function guardarPrevistosDoArquivo(db, conta, resultado, importacaoId, avisos) {
  const lista = resultado.previstos || [];
  if (!lista.length) return 0;
  const corrente = db.contas.find((c) => c.ativo && c.tipo === 'conta') || null;
  if (lista.some((p) => p.alvo === 'cartao')) {
    db.previstos = db.previstos.filter((x) => !(x.conta_id === conta.id && x.origem === 'extrato'));
  }
  let n = 0;
  for (const p of lista) {
    const contaId = p.alvo === 'cartao' ? conta.id : (corrente ? corrente.id : null);
    const tipo = p.valor > 0 ? 'entrada' : 'saida';
    const valor = Math.abs(p.valor);
    const descricao = mascarar(p.alvo === 'cartao' && p.rotulo ? `Fatura ${conta.apelido} ${p.rotulo}` : p.descricao).slice(0, 300);
    if (p.alvo === 'cartao') {
      const sua = db.previstos.find((x) => x.conta_id === conta.id && x.origem === 'manual' && x.tipo === 'saida' && x.data.slice(0, 7) === p.fatura);
      if (sua) {
        if (sua.valor_centavos !== valor) avisos.push(`Você já informou "${sua.descricao}" (${(sua.valor_centavos / 100).toFixed(2).replace('.', ',')}); foi mantida. O arquivo diz ${(valor / 100).toFixed(2).replace('.', ',')}: se quiser, edite na Previsão.`);
        continue;
      }
    } else if (db.previstos.some((x) => x.conta_id === contaId && x.data === p.data && x.valor_centavos === valor && x.tipo === tipo)) continue;
    inserir(db, 'previstos', {
      data: p.data, valor_centavos: valor, tipo, descricao, salario: tipo === 'entrada' && ehSalario(null, descricao),
      conta_id: contaId, origem: 'extrato', importacao_id: importacaoId,
    });
    n++;
  }
  return n;
}
