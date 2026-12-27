// Contas que se repetem todo mês (Etapa 4B). Cada uma é UM registro: as ocorrências de cada mês são calculadas, não gravadas.
//
// {id, descricao, tipo, valor_centavos, dia, conta_id, categoria_id, pessoa_id, motivo, inicio, fim, excecoes, substitui_media, anterior_id}
// - `inicio`/`fim`: "AAAA-MM" (fim null = sem prazo). Encerrar põe `fim`; nada do passado é apagado.
// - `excecoes[mes]`: o que muda só naquele mês: {valor_centavos, data, pular, lancamento_id}.
// - `substitui_media`: valor que a pessoa definiu para um gasto variável, no lugar da média daquela pessoa e categoria.
// - `anterior_id`: "mudar deste mês em diante" encerra a antiga e continua numa nova, para o passado ficar como era.
import { ehEmpresa, inserir, obter, remover } from './dados.js';
import { marcaParcela } from './parcelas.js';
import { ehSalario, previstosRealizados, somaMeses } from './previsao.js';
import { SEMELHANCA_MINIMA, semelhanca, textoComparavel } from './sugestoes.js';

const dois = (n) => String(n).padStart(2, '0');
export const dataNoMes = (mes, dia) => `${mes}-${dois(Math.min(dia, new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate()))}`;
const distancia = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
/** CONFIGURAÇÃO: até quantos dias de distância e quanto de diferença no valor ainda é "a mesma conta" do mês. */
const DIAS = 10;
const DIFERENCA = 0.4;

const vale = (r, mes) => mes >= r.inicio && (!r.fim || mes <= r.fim);

/** A ocorrência de um mês, no formato de um previsto, ou null (fora do período ou pulada). */
export function ocorrencia(r, mes) {
  const e = (r.excecoes || {})[mes] || {};
  if (!vale(r, mes) || e.pular) return null;
  return {
    recorrencia_id: r.id, mes, data: e.data || dataNoMes(mes, r.dia), valor_centavos: e.valor_centavos ?? r.valor_centavos, tipo: r.tipo,
    descricao: r.descricao, conta_id: r.conta_id, categoria_id: r.categoria_id, pessoa_id: r.pessoa_id, motivo: r.motivo,
    lancamento_id: e.lancamento_id || null, substitui_media: !!r.substitui_media,
  };
}

const textos = new Map(); // descrição -> texto comparável (só memória, limpo quando cresce)
function comparavel(s) {
  if (!textos.has(s)) { if (textos.size > 20000) textos.clear(); textos.set(s, textoComparavel(s)); }
  return textos.get(s);
}
const salarioDe = (db, x) => {
  if (x.tipo !== 'entrada') return false;
  const c = obter(db, 'categorias', x.categoria_id);
  const raiz = c && (obter(db, 'categorias', c.parent_id) || c);
  return !!x.salario || (raiz ? raiz.nome === 'Salário' : ehSalario(x.tipo_transacao, x.descricao));
};

/** x (lançamento ou previsto) é esta ocorrência? Mesmo sentido, data próxima, valor parecido e mesmo nome (ou ambos salário). */
export function casa(db, o, x) {
  if (o.tipo !== x.tipo || distancia(o.data, x.data) > DIAS) return false;
  if (Math.abs(o.valor_centavos - x.valor_centavos) > DIFERENCA * Math.max(o.valor_centavos, x.valor_centavos)) return false;
  if (salarioDe(db, o) && salarioDe(db, x)) return true;
  const a = comparavel(o.descricao), b = comparavel(x.descricao);
  return !!a && !!b && semelhanca(a, b) >= SEMELHANCA_MINIMA;
}

/**
 * Quais lançamentos realizaram cada previsto e cada ocorrência. O vínculo marcado pela pessoa vale mais que a
 * semelhança; cada lançamento realiza no máximo um. {previstos: Map(id -> l), ocorrencias: Map("id|mes" -> l), usados: Set}
 */
export function realizados(db, ateMes) {
  const previstos = previstosRealizados(db);
  const usados = new Set([...previstos.values()].map((l) => l.id));
  const ocorrencias = new Map();
  const soltas = [];
  for (const r of db.recorrencias || []) {
    if (r.substitui_media) continue; // é um limite para a categoria, não uma conta que "acontece"
    for (let m = r.inicio; m <= ateMes && (!r.fim || m <= r.fim); m = somaMeses(m, 1)) {
      const o = ocorrencia(r, m);
      if (!o) continue;
      const l = obter(db, 'lancamentos', o.lancamento_id);
      if (l) { ocorrencias.set(`${r.id}|${m}`, l); usados.add(l.id); } else soltas.push(o);
    }
  }
  const porMes = new Map();
  if (soltas.length) for (const l of db.lancamentos) { const m = l.data.slice(0, 7); if (!porMes.has(m)) porMes.set(m, []); porMes.get(m).push(l); }
  for (const o of soltas.sort((a, b) => a.data.localeCompare(b.data))) {
    const m = o.data.slice(0, 7);
    const c = [-1, 0, 1].flatMap((n) => porMes.get(somaMeses(m, n)) || []).filter((l) => !usados.has(l.id) && casa(db, o, l));
    if (!c.length) continue;
    c.sort((a, b) => distancia(a.data, o.data) - distancia(b.data, o.data) || a.id - b.id);
    ocorrencias.set(`${o.recorrencia_id}|${o.mes}`, c[0]);
    usados.add(c[0].id);
  }
  return { previstos, ocorrencias, usados };
}

/** Lançamentos do passado que são contas fixas (inclusive antes do início e depois do fim): não entram na média. */
export function lancamentosFixos(db, meses, usadosAntes) {
  const usados = new Set(usadosAntes);
  const rs = (db.recorrencias || []).filter((r) => !r.substitui_media);
  const [de, ate] = [somaMeses([...meses].sort()[0] || '9999-01', -1), somaMeses([...meses].sort().at(-1) || '0001-01', 1)];
  const ls = rs.length ? db.lancamentos.filter((l) => l.data.slice(0, 7) >= de && l.data.slice(0, 7) <= ate) : [];
  const continuadas = new Set(rs.map((r) => r.anterior_id).filter(Boolean));
  for (const r of rs) {
    for (const m of meses) {
      if ((m < r.inicio && r.anterior_id) || (r.fim && m > r.fim && continuadas.has(r.id))) continue; // esse mês é da outra parte
      const o = { ...r, data: dataNoMes(m, r.dia) };
      const c = ls.filter((l) => !usados.has(l.id) && casa(db, o, l))
        .sort((a, b) => distancia(a.data, o.data) - distancia(b.data, o.data))[0];
      if (c) usados.add(c.id);
    }
  }
  return usados;
}

/**
 * Contas que parecem se repetir e ainda não estão cadastradas: mesmo nome em 2 meses ou mais dos últimos 6, uma vez
 * por mês (ou por metade do mês), em dias próximos e com valor parecido. Só sugestão: nada é gravado aqui.
 */
export function sugestoesDeRecorrencia(db, hoje) {
  const mesHoje = hoje.slice(0, 7);
  const inicio = somaMeses(mesHoje, -6);
  const { usados } = realizados(db, mesHoje);
  const grupos = [];
  for (const l of [...db.lancamentos].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id)) {
    if (l.data > hoje || l.data.slice(0, 7) < inicio || l.origem === 'parcela' || l.parcela_n || marcaParcela(l.descricao) || usados.has(l.id)) continue;
    const c = obter(db, 'categorias', l.categoria_id);
    if ((c && c.ignorar_dashboard) || ehEmpresa(db, l)) continue;
    const sal = salarioDe(db, l);
    const t = sal ? 'SALARIO' : comparavel(l.descricao);
    if (!t) continue;
    const metade = +l.data.slice(8, 10) <= 20 ? 1 : 2;
    // salário: um grupo por metade do mês; o resto: dias próximos do mesmo nome
    const g = grupos.find((x) => x.tipo === l.tipo && x.conta_id === l.conta_id && (sal ? x.sal && x.metade === metade
      : !x.sal && Math.abs(x.dia - +l.data.slice(8, 10)) <= DIAS && semelhanca(x.t, t) >= SEMELHANCA_MINIMA));
    if (g) g.ls.push(l); else grupos.push({ tipo: l.tipo, conta_id: l.conta_id, t, sal, metade, dia: +l.data.slice(8, 10), ls: [l] });
  }
  const ja = (db.recorrencias || []).filter((r) => !r.substitui_media);
  const out = [];
  for (const g of grupos) {
    const meses = new Set(g.ls.map((l) => l.data.slice(0, 7)));
    const [u] = g.ls; // o mais recente
    if (meses.size < 2 || g.ls.length > meses.size || u.data.slice(0, 7) < somaMeses(mesHoje, -1)) continue;
    const vs = g.ls.map((l) => l.valor_centavos).sort((a, b) => a - b);
    if (vs.at(-1) - vs[0] > DIFERENCA * vs.at(-1)) continue;
    const dias = g.ls.map((l) => +l.data.slice(8, 10)).sort((a, b) => a - b);
    const dia = dias[Math.floor((dias.length - 1) / 2)];
    // já cadastrada (mesmo que encerrada: a pessoa já decidiu sobre ela)
    if (ja.some((r) => casa(db, { ...r, data: dataNoMes(mesHoje, r.dia) }, { ...u, data: dataNoMes(mesHoje, dia) }))) continue;
    out.push({
      descricao: g.sal ? `Salário (dia ${dia})` : u.descricao, tipo: u.tipo, valor_centavos: u.valor_centavos, dia,
      conta_id: u.conta_id, categoria_id: u.categoria_id, pessoa_id: u.pessoa_id,
      meses: [...meses].sort(), menor: vs[0], maior: vs.at(-1), lancamento_id: u.id,
    });
  }
  return out.sort((a, b) => (a.tipo === b.tipo ? b.valor_centavos - a.valor_centavos : a.tipo === 'entrada' ? -1 : 1));
}

// ---- alterações ----
const semVazios = (e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null && v !== undefined && v !== false));
export function mudarExcecao(r, mes, campos) {
  const e = semVazios({ ...((r.excecoes || {})[mes] || {}), ...campos });
  r.excecoes = { ...(r.excecoes || {}) };
  if (Object.keys(e).length) r.excecoes[mes] = e; else delete r.excecoes[mes];
}

/** Muda deste mês em diante: a antiga termina no mês anterior e uma nova continua. O passado fica como era. */
export function mudarSeguintes(db, r, mes, campos) {
  if (mes <= r.inicio) { Object.assign(r, campos); return r; }
  const depois = Object.fromEntries(Object.entries(r.excecoes || {}).filter(([m]) => m >= mes));
  const { id, ...copia } = r;
  const nova = inserir(db, 'recorrencias', { ...copia, ...campos, inicio: mes, excecoes: depois, anterior_id: id });
  r.excecoes = Object.fromEntries(Object.entries(r.excecoes || {}).filter(([m]) => m < mes));
  r.fim = somaMeses(mes, -1);
  return nova;
}

/** Encerra a partir do mês (inclusive). Se ela nem tinha começado, sai da lista. */
export function encerrar(db, r, mes) {
  if (mes <= r.inicio) { remover(db, 'recorrencias', r.id); return; }
  r.fim = somaMeses(mes, -1);
  r.excecoes = Object.fromEntries(Object.entries(r.excecoes || {}).filter(([m]) => m < mes));
}
