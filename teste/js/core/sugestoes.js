// Sugestões a partir do que você já classificou. NADA é gravado sozinho.
// 1) Pendentes: categoria e pessoa do lançamento classificado com a descrição mais parecida (mínimo de 90%).
// 2) Campo Motivo: lista de motivos já usados que contêm o texto digitado.
import { estaPendente, nomeCategoria, obter } from './dados.js';
import { normalizar } from './util.js';

/** CONFIGURAÇÃO: semelhança mínima para sugerir (0,90 = 90%). Exatamente no limite já sugere. */
export const SEMELHANCA_MINIMA = 0.90;
/** CONFIGURAÇÃO: quantos motivos mostrar na lista do campo Motivo. */
export const MAX_MOTIVOS = 5;

const DIAS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Descrição limpa para comparar: maiúsculas, sem acento, pontuação, parcela, datas e números soltos.
 * Número colado no fim de uma palavra só sai se for uma data DDMM válida:
 * "COIMBRAHO2412" -> "COIMBRAHO", mas "POSTO F1000" fica igual.
 */
export function textoComparavel(descricao) {
  return normalizar(descricao)
    .replace(/\b(PARC(ELA)?\b\.?\s*)?(?<!\d)\d{1,2}\s*(\/|\bDE\b)\s*\d{1,2}(?!\d)(\/\d{2,4})?/g, ' ')
    .replace(/(?<!\d)\d{1,2}\/\d{1,2}(\/\d{2,4})?/g, ' ') // data colada: "LOJA24/12"
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/(?<=[A-Z])(\d{2})(\d{2})\b/g, (t, d, m) => (Number(d) >= 1 && Number(d) <= (DIAS[Number(m) - 1] || 0) ? ' ' : t))
    .replace(/\b\d+\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Semelhança por caracteres (Levenshtein), de 0 a 1: 1 − trocas / tamanho do texto maior. */
export function semelhanca(a, b) {
  if (a === b) return a ? 1 : 0;
  const maior = Math.max(a.length, b.length);
  if (!a || !b) return 0;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const at = [i];
    for (let j = 1; j <= b.length; j++) {
      at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    ant = at;
  }
  return (maior - ant[b.length]) / maior;
}

// Entrada nunca se mistura com saída, nem salário com PIX do mesmo pagador (a descrição é a mesma).
const grupoDe = (l) => `${l.tipo}|${/\bSALARIO\b/.test(normalizar(l.tipo_transacao)) ? 'salario' : ''}`;

/** Lançamentos já classificados, um por texto (o mais recente), do mais recente para o mais antigo. */
export function indiceHistorico(db) {
  const grupos = new Map();
  const ordem = [...db.lancamentos].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
  for (const x of ordem) {
    if (x.origem === 'parcela' || !x.categoria_id || estaPendente(db, x)) continue;
    const c = obter(db, 'categorias', x.categoria_id);
    const p = x.pessoa_id ? obter(db, 'pessoas', x.pessoa_id) : null;
    if (!c || !c.ativo || (x.pessoa_id && (!p || !p.ativo))) continue; // cadastro desativado não é sugerido
    const texto = textoComparavel(x.descricao);
    if (!texto) continue;
    const g = grupoDe(x);
    if (!grupos.has(g)) grupos.set(g, new Map());
    if (!grupos.get(g).has(texto)) grupos.get(g).set(texto, x);
  }
  return { grupos, memo: new Map() };
}

function maisParecido(indice, grupo, texto) {
  const k = `${grupo}|${texto}`;
  if (indice.memo.has(k)) return indice.memo.get(k);
  let melhor = null;
  for (const [t, x] of indice.grupos.get(grupo) || []) {
    // só pelo tamanho já não chegaria ao limite
    if (Math.min(t.length, texto.length) / Math.max(t.length, texto.length) < SEMELHANCA_MINIMA) continue;
    const s = semelhanca(texto, t);
    // ">" e não ">=": no empate fica o primeiro, que é o mais recente
    if (s >= SEMELHANCA_MINIMA && (!melhor || s > melhor.s)) melhor = { x, s };
  }
  indice.memo.set(k, melhor);
  return melhor;
}

/** Sugestão de categoria e pessoa para um pendente, ou null. O motivo nunca é preenchido sozinho. */
export function sugerir(db, l, indice = indiceHistorico(db)) {
  if (!estaPendente(db, l)) return null;
  const texto = textoComparavel(l.descricao);
  const m = texto && maisParecido(indice, grupoDe(l), texto);
  if (!m) return null;
  const s = {
    categoria_id: l.categoria_id || m.x.categoria_id, pessoa_id: l.pessoa_id || m.x.pessoa_id || null,
    de_id: m.x.id, de_data: m.x.data, de_descricao: m.x.descricao, de_valor: m.x.valor_centavos,
    semelhanca: m.s,
  };
  return estaPendente(db, { ...l, ...s }) ? null : s; // não resolveria o pendente
}

export function sugestaoOut(db, s) {
  if (!s) return null;
  const pessoa = obter(db, 'pessoas', s.pessoa_id);
  return {
    ...s, categoria: nomeCategoria(db, s.categoria_id), pessoa: pessoa ? pessoa.nome : null,
    porcentagem: Math.floor(s.semelhanca * 100 + 1e-9),
  };
}

/**
 * Motivos já usados que contêm o texto digitado (sem ligar para maiúsculas e acentos).
 * Ordem: usados neste mesmo estabelecimento, depois os mais frequentes, depois os mais recentes.
 */
export function motivosUsados(db, digitado, { descricao = '', tipo = null } = {}) {
  const termo = normalizar(digitado);
  if (!termo) return [];
  const lugar = textoComparavel(descricao);
  const achados = new Map();
  for (const l of db.lancamentos) {
    if (!l.motivo || l.origem === 'parcela') continue; // parcela criada pelo app repetiria o mesmo motivo
    const k = normalizar(l.motivo);
    if (!k.includes(termo)) continue;
    let m = achados.get(k);
    if (!m) achados.set(k, m = { chave: k, motivo: l.motivo, data: l.data, vezes: 0, aqui: false });
    m.vezes++;
    if (l.data > m.data) { m.data = l.data; m.motivo = l.motivo; }
    if (!m.aqui && lugar && (!tipo || l.tipo === tipo) && textoComparavel(l.descricao) === lugar) m.aqui = true;
  }
  return [...achados.values()]
    .filter((m) => m.motivo !== String(digitado).trim()) // já está escrito igual
    .sort((a, b) => b.aqui - a.aqui || b.vezes - a.vezes || b.data.localeCompare(a.data) || a.chave.localeCompare(b.chave))
    .slice(0, MAX_MOTIVOS).map((m) => m.motivo);
}
