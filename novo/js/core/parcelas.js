// Compras parceladas no cartão (espelha app/parcelas.py).
//
// Uma compra "LOJA 05/10" diz a compra inteira: parcelas 01 a 10, uma por mês. O app cria as que faltam,
// antes e depois (origem 'parcela'), com a mesma descrição (só troca o número), o mesmo valor, o mesmo
// cartão e a mesma classificação. Quando a fatura de verdade chega com a parcela, ela "casa" com a
// parcela criada (não duplica) e a data/valor passam a ser os da fatura.
import { inserir, obter } from './dados.js';
import { somaMeses } from './previsao.js';
import { agoraIso } from './util.js';

const MARCA = /(?:^|\s)(\d{2})\/(\d{2})$/;
const dois = (n) => String(n).padStart(2, '0');

/** "LOJA 05/10" -> {k: 5, n: 10}; sem marcador (ou inválido) -> null. */
export function marcaParcela(descricao) {
  const m = MARCA.exec((descricao || '').trim());
  if (!m) return null;
  const [k, n] = [+m[1], +m[2]];
  return n >= 2 && k >= 1 && k <= n ? { k, n } : null;
}

/** Mesma data, n meses depois (dia limitado ao fim do mês). */
export function somaMesesData(data, n) {
  const mes = somaMeses(data.slice(0, 7), n);
  const ultimo = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();
  return `${mes}-${dois(Math.min(+data.slice(8, 10), ultimo))}`;
}

/** Mês da 1ª parcela: identifica a compra (junto com cartão, nº de parcelas e valor). */
function compra(l) {
  const p = marcaParcela(l.descricao);
  return p ? { ...p, inicio: somaMeses(l.data.slice(0, 7), -(p.k - 1)) } : null;
}

// A 1ª parcela às vezes leva os centavos que sobram da divisão.
const valoresProximos = (a, b) => Math.abs(a - b) <= Math.max(2, Math.round(Math.max(a, b) / 100));

/** Duas parcelas da mesma compra (mesmo cartão, nº de parcelas, mês da 1ª parcela e valor). */
export function mesmaCompra(a, b) {
  if (a.conta_id !== b.conta_id || a.tipo !== b.tipo) return false;
  const ca = compra(a), cb = compra(b);
  return !!ca && !!cb && ca.n === cb.n && ca.inicio === cb.inicio && valoresProximos(a.valor_centavos, b.valor_centavos);
}

const ehCartao = (db, contaId) => (obter(db, 'contas', contaId) || {}).tipo === 'cartao';

/**
 * Cria as parcelas que faltam da compra (1 até n, antes e depois desta), se ainda não existirem.
 * Só para compras (saída) importadas de um cartão. Devolve quantas criou.
 */
export function gerarParcelas(db, l, importacaoId = l.importacao_id ?? null) {
  if (l.tipo !== 'saida' || ['manual', 'parcela'].includes(l.origem) || !ehCartao(db, l.conta_id)) return 0;
  const p = marcaParcela(l.descricao);
  if (!p) return 0;
  const irmas = db.lancamentos.filter((x) => mesmaCompra(x, l));
  const classificado = !!(l.categoria_id || l.pessoa_id);
  let n = 0;
  for (let j = 1; j <= p.n; j++) {
    if (j === p.k || irmas.some((x) => marcaParcela(x.descricao).k === j)) continue;
    const descricao = l.descricao.trim().replace(/\d{2}\/\d{2}$/, `${dois(j)}/${dois(p.n)}`);
    inserir(db, 'lancamentos', {
      data: somaMesesData(l.data, j - p.k), valor_centavos: l.valor_centavos, tipo: l.tipo, descricao,
      tipo_transacao: l.tipo_transacao, destino: l.destino, categoria_id: l.categoria_id, pessoa_id: l.pessoa_id,
      responsavel_id: l.responsavel_id ?? null,
      motivo: l.motivo, conta_id: l.conta_id, origem: 'parcela', fitid: null, chave_dedup: null,
      importacao_id: importacaoId, classificado_por: classificado ? 'regra' : null, criado_em: agoraIso(),
      // mesma compra: mesma data da compra; a fatura anda um mês por parcela
      data_compra: l.data_compra || null, fatura: l.fatura ? somaMeses(l.fatura, j - p.k) : null,
      // importação universal: mesmo cartão/cidade/titular; parcela própria
      ...(l.parcela_n ? { parcela_k: j, parcela_n: p.n } : {}),
      ...(l.cartao_final ? { cartao_final: l.cartao_final } : {}), ...(l.cartao_tipo ? { cartao_tipo: l.cartao_tipo } : {}),
      ...(l.cidade ? { cidade: l.cidade } : {}), ...(l.titular ? { titular: l.titular } : {}),
    });
    n++;
  }
  return n;
}

/**
 * Na importação: a parcela que chega na fatura "casa" com a parcela criada antes pelo app (mesma compra e
 * mesmo número). Ela não entra de novo; a criada fica com a data e o valor da fatura. Cada criada casa uma vez.
 */
export function parcelaJaCriada(db, contaId, { aplicar = true } = {}) {
  const criadas = db.lancamentos.filter((x) => x.conta_id === contaId && x.origem === 'parcela');
  const usadas = new Set();
  return (t, descricao) => {
    const p = marcaParcela(descricao);
    if (!p || !criadas.length) return false;
    const nova = { conta_id: contaId, tipo: t.valor > 0 ? 'entrada' : 'saida', valor_centavos: Math.abs(t.valor), descricao, data: t.data };
    const g = criadas.find((x) => !usadas.has(x.id) && marcaParcela(x.descricao).k === p.k && mesmaCompra(x, nova));
    if (!g) return false;
    usadas.add(g.id);
    if (aplicar) {
      g.data = t.data; g.valor_centavos = Math.abs(t.valor);
      if (t.dataCompra) g.data_compra = t.dataCompra;
      if (t.fatura) g.fatura = t.fatura;
    }
    return true;
  };
}

/**
 * Ao classificar uma parcela à mão, as outras parcelas da mesma compra (anteriores e próximas, criadas pelo
 * app ou importadas) recebem a mesma classificação. Só não muda a que você classificou à mão.
 */
export function propagarClassificacao(db, l) {
  let n = 0;
  for (const x of db.lancamentos) {
    if (x.id === l.id || x.classificado_por === 'manual' || !mesmaCompra(x, l)) continue;
    Object.assign(x, {
      categoria_id: l.categoria_id, pessoa_id: l.pessoa_id, responsavel_id: l.responsavel_id ?? null, motivo: l.motivo,
      classificado_por: l.categoria_id || l.pessoa_id ? 'regra' : null,
    });
    n++;
  }
  return n;
}

/** Bancos antigos: cria as parcelas que faltam das compras já importadas (da parcela mais recente). */
export function gerarParcelasExistentes(db) {
  const ordem = [...db.lancamentos].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
  let n = 0;
  for (const l of ordem) n += gerarParcelas(db, l);
  return n;
}
