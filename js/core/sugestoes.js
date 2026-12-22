// Sugestão pelo histórico (22/12/2026, pedido do usuário): lançamento pendente que se repete (conta de telefone,
// luz, assinatura, PIX para a mesma pessoa...) já vem com categoria, pessoa e motivo do mesmo lançamento
// classificado antes. O valor NÃO importa (pode variar um pouco de um mês para outro).
// A sugestão NUNCA é gravada sozinha: aparece preenchida e só vale quando você confirma.
import { estaPendente, nomeCategoria, obter } from './dados.js';
import { normalizar } from './util.js';

// Palavras que não identificam de onde veio o gasto.
const GENERICAS = new Set(['PIX', 'PAGAMENTO', 'PAGTO', 'PAG', 'COMPRA', 'DEBITO', 'CREDITO', 'ENVIADO', 'ENVIADA',
  'RECEBIDO', 'RECEBIDA', 'BOLETO', 'TRANSF', 'TRANSFERENCIA', 'SAIDA', 'ENTRADA', 'TED', 'DOC', 'AUTOMATICO',
  'CARTAO', 'LTDA', 'EIRELI', 'COMERCIO', 'SERVICOS', 'BRASIL', 'BRA', 'SAO', 'SANTO', 'PAULO', 'ANDRE', 'CONTA', 'PARA',
  'INT', 'SISPAG', 'TAR', 'TARIFA', 'MENSAL', 'DEB', 'AUT']);

/** Destino sem números (código do cliente, nº do documento, datas): "DA VIVO 123456" -> "DA VIVO". */
export const semNumeros = (d) => normalizar(d || '').replace(/[^A-Z ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** 1ª palavra marcante (4+ letras, não genérica) da descrição. */
export function palavraChave(d) {
  return semNumeros(d).split(' ').find((w) => w.length >= 4 && !GENERICAS.has(w)) || null;
}

/**
 * Índice dos lançamentos já classificados (os mais recentes valem mais), por três chaves:
 * 1) mesmo destino (a descrição sem data/parcela, a mesma chave das regras), em qualquer conta;
 * 2) mesma conta + destino sem números;
 * 3) mesma conta + mesma 1ª palavra marcante.
 */
export function indiceHistorico(db) {
  const idx = new Map();
  const conta = new Map(); // quantas vezes cada combinação apareceu, por chave
  const ordem = [...db.lancamentos].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
  for (const x of ordem) {
    if (x.origem === 'parcela' || !x.categoria_id || estaPendente(db, x)) continue;
    const chaves = [`d|${x.tipo}|${x.destino}`, `n|${x.conta_id}|${x.tipo}|${semNumeros(x.destino)}`];
    const p = palavraChave(x.destino);
    if (p) chaves.push(`p|${x.conta_id}|${x.tipo}|${p}`);
    for (const k of chaves) {
      if (!idx.has(k)) idx.set(k, x); // o mais recente
      conta.set(k, (conta.get(k) || 0) + 1);
    }
  }
  return { idx, conta };
}

/** Sugestão para um lançamento pendente (ou null). Só preenche o que está vazio. */
export function sugerir(db, l, indice = indiceHistorico(db)) {
  if (!estaPendente(db, l)) return null;
  const p = palavraChave(l.destino);
  const tentativas = [
    [`d|${l.tipo}|${l.destino}`, 'mesma descrição'],
    [`n|${l.conta_id}|${l.tipo}|${semNumeros(l.destino)}`, 'mesma descrição (sem os números)'],
    p ? [`p|${l.conta_id}|${l.tipo}|${p}`, `mesmo nome "${p}" na mesma conta`] : null,
  ].filter(Boolean);
  for (const [k, como] of tentativas) {
    const x = indice.idx.get(k);
    if (!x || x.id === l.id) continue;
    const s = {
      categoria_id: l.categoria_id || x.categoria_id, pessoa_id: l.pessoa_id || x.pessoa_id || null,
      motivo: l.motivo || x.motivo || null, de_id: x.id, de_data: x.data, de_descricao: x.descricao,
      de_valor: x.valor_centavos, vezes: indice.conta.get(k) || 1, como,
    };
    // categoria/pessoa desativadas não são sugeridas
    const c = obter(db, 'categorias', s.categoria_id);
    if (!c || !c.ativo) continue;
    const pe = s.pessoa_id && obter(db, 'pessoas', s.pessoa_id);
    if (s.pessoa_id && (!pe || !pe.ativo)) s.pessoa_id = null;
    return s;
  }
  return null;
}

export function sugestaoOut(db, s) {
  if (!s) return null;
  const pessoa = obter(db, 'pessoas', s.pessoa_id);
  return { ...s, categoria: nomeCategoria(db, s.categoria_id), pessoa: pessoa ? pessoa.nome : null };
}
