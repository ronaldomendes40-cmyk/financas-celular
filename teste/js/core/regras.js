// Regras de recorrência.
// - Classificar à mão cria/atualiza a regra do destino.
// - Novas importações aplicam as regras (classificado_por = "regra").
// - "Aplicar aos outros meses": prévia, lote, desfazer.
// - NUNCA altera lançamento com classificado_por = "manual".
import { categoriaEntrada, categoriaTransferencia, ENTRADAS_AUTOMATICAS, inserir, obter, PADROES_TRANSFERENCIA } from './dados.js';
import { agoraIso, normalizar } from './util.js';

export function buscarRegra(db, destino, tipo) {
  if (!destino) return null;
  return db.regras.find((r) => r.destino === destino && r.tipo === tipo) || null;
}

/** manterMotivo: confirmar um pendente sem motivo não apaga o motivo que a regra já tinha. */
export function salvarRegraDe(db, l, { manterMotivo = false } = {}) {
  if (!l.destino || !l.categoria_id) return null;
  let r = buscarRegra(db, l.destino, l.tipo);
  if (!r) r = inserir(db, 'regras', { destino: l.destino, tipo: l.tipo });
  Object.assign(r, { categoria_id: l.categoria_id, pessoa_id: l.pessoa_id || null, motivo: l.motivo || (manterMotivo ? r.motivo : null) || null, atualizado_em: agoraIso() });
  return r;
}

function aplica(l, r) {
  l.categoria_id = r.categoria_id;
  l.pessoa_id = r.pessoa_id;
  if (r.motivo) l.motivo = r.motivo;
  l.classificado_por = 'regra';
}

/** Usado na importação. Devolve true se classificou. */
export function classificarNovo(db, l) {
  const r = buscarRegra(db, l.destino, l.tipo);
  if (r) { aplica(l, r); return true; }
  const txt = normalizar(`${l.tipo_transacao || ''} ${l.descricao}`);
  if (PADROES_TRANSFERENCIA.some((p) => p.test(txt))) {
    const cat = categoriaTransferencia(db);
    if (cat) { l.categoria_id = cat.id; l.classificado_por = 'regra'; return true; }
  }
  if (l.tipo === 'entrada') {
    const tipo = normalizar(l.tipo_transacao || '');
    for (const a of ENTRADAS_AUTOMATICAS) {
      if (!a.padrao.test(a.campo === 'tipo' ? tipo : txt)) continue;
      const cat = categoriaEntrada(db, a.categoria);
      if (cat) { l.categoria_id = cat.id; l.classificado_por = 'regra'; return true; }
    }
  }
  return false;
}

export function candidatos(db, r, excluirId = null) {
  return db.lancamentos
    .filter((l) => l.destino === r.destino && l.tipo === r.tipo && l.classificado_por !== 'manual' && l.id !== excluirId)
    .filter((l) => l.categoria_id !== r.categoria_id || (l.pessoa_id || null) !== (r.pessoa_id || null)
      || (r.motivo && l.motivo !== r.motivo))
    .sort((a, b) => b.data.localeCompare(a.data));
}

export function regraDoLancamento(db, lancamentoId) {
  const l = obter(db, 'lancamentos', lancamentoId);
  if (!l) throw new LookupError('Lançamento não encontrado.');
  const r = buscarRegra(db, l.destino, l.tipo);
  if (!r) throw new LookupError('Este lançamento ainda não tem regra. Classifique-o primeiro.');
  return [l, r];
}

export class LookupError extends Error {}

export function aplicar(db, lancamentoId, ids = null) {
  const [l, r] = regraDoLancamento(db, lancamentoId);
  let alvo = candidatos(db, r, l.id);
  if (ids) { const ok = new Set(ids); alvo = alvo.filter((x) => ok.has(x.id)); }
  const lote = inserir(db, 'lotes', { regra_id: r.id, destino: r.destino, criado_em: agoraIso(), desfeito: false, itens: [] });
  for (const x of alvo) {
    const item = {
      lancamento_id: x.id, categoria_antes: x.categoria_id, pessoa_antes: x.pessoa_id,
      motivo_antes: x.motivo, classificado_por_antes: x.classificado_por,
    };
    aplica(x, r);
    item.categoria_depois = x.categoria_id;
    item.pessoa_depois = x.pessoa_id;
    lote.itens.push(item);
  }
  return lote;
}

export function desfazer(db, loteId) {
  const lote = obter(db, 'lotes', loteId);
  if (!lote) throw new LookupError('Aplicação não encontrada.');
  if (lote.desfeito) return { restaurados: 0, mantidos: 0 };
  let restaurados = 0, mantidos = 0;
  for (const it of lote.itens) {
    const l = obter(db, 'lancamentos', it.lancamento_id);
    if (!l) continue;
    // se você mexeu no lançamento depois, sua edição prevalece
    if (l.classificado_por === 'manual' || l.categoria_id !== it.categoria_depois || l.pessoa_id !== it.pessoa_depois) {
      mantidos++;
      continue;
    }
    Object.assign(l, {
      categoria_id: it.categoria_antes, pessoa_id: it.pessoa_antes,
      motivo: it.motivo_antes, classificado_por: it.classificado_por_antes,
    });
    restaurados++;
  }
  lote.desfeito = true;
  return { restaurados, mantidos };
}
