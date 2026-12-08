// Fluxo de importação: ler -> mascarar -> deduplicar -> gravar -> aplicar regras.
// O arquivo só existe na memória durante a leitura; nada dele é guardado.
import { estaPendente, inserir, obter } from './dados.js';
import { chaveDedup, destinoLancamento } from './destino.js';
import { lerCsv } from './importers/csv.js';
import { lerOfx } from './importers/ofx.js';
import { lerPdf } from './importers/pdf.js';
import { mascarar } from './masking.js';
import { ehSalario } from './previsao.js';
import { classificarNovo } from './regras.js';
import { agoraIso, ErroImportacao, normalizar } from './util.js';

export function detectarFormato(nome, bytes) {
  const cab = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
  if (cab.trimStart().startsWith('%PDF')) return 'pdf';
  if (/OFXHEADER|<OFX>/i.test(cab)) return 'ofx';
  const ext = (nome || '').toLowerCase().split('.').pop();
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'pdf') return 'pdf';
  return 'csv';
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

export async function importar(db, bytes, nomeArquivo, contaId, mapeamento, getDocument) {
  const conta = obter(db, 'contas', contaId);
  if (!conta) throw new ErroImportacao('Escolha a conta/cartão deste extrato.');
  const formato = detectarFormato(nomeArquivo, bytes);
  let resultado;
  if (formato === 'ofx') resultado = lerOfx(bytes);
  else if (formato === 'pdf') resultado = await lerPdf(bytes, getDocument);
  else resultado = lerCsv(bytes, mapeamento || conta.csv_mapeamento || null, conta.tipo);
  conferirTipo(resultado.tipoConta, conta);
  if (formato === 'csv' && mapeamento) conta.csv_mapeamento = mapeamento;

  const ks = await chaves(resultado, conta.id);
  const existentes = new Set(db.lancamentos.map((l) => l.chave_dedup).filter(Boolean));
  const imp = inserir(db, 'importacoes', {
    criado_em: agoraIso(), formato, conta_id: conta.id, lidos: resultado.transacoes.length, existentes: 0, novos: 0,
  });
  let porRegra = 0, pendentes = 0, novos = 0;
  resultado.transacoes.forEach((t, i) => {
    const chave = ks[i];
    if (existentes.has(chave)) return; // já existe: NÃO mexe em nada
    existentes.add(chave);
    const desc = mascarar(t.descricao).slice(0, 300);
    const l = inserir(db, 'lancamentos', {
      data: t.data, valor_centavos: Math.abs(t.valor), tipo: t.valor > 0 ? 'entrada' : 'saida',
      descricao: desc, tipo_transacao: mascarar(t.tipoTransacao) || null, destino: destinoLancamento(desc, t.data, t.tipoTransacao),
      categoria_id: null, pessoa_id: null, motivo: null, conta_id: conta.id, origem: formato,
      fitid: t.fitid || null, chave_dedup: chave, importacao_id: imp.id, classificado_por: null, criado_em: agoraIso(),
    });
    if (classificarNovo(db, l)) porRegra++;
    if (estaPendente(db, l)) pendentes++;
    novos++;
  });
  imp.novos = novos;
  imp.existentes = imp.lidos - novos;
  const avisos = [...resultado.avisos];
  const { saldo, previstos } = guardarSaldoEFuturos(db, conta, resultado, imp.id);
  return {
    saldo, previstos,
    importacao_id: imp.id, formato, conta: conta.apelido, lidos: imp.lidos, existentes: imp.existentes,
    novos, classificados_por_regra: porRegra, pendentes, ignorados: resultado.ignorados, avisos,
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
