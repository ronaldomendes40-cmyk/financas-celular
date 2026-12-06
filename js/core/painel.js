// Dados do dashboard: gastos (saídas) do mês por pessoa, por categoria e por dia.
// Transferências/pagamento de fatura (ignorar_dashboard) ficam de fora.
import { estaPendente, lancamentoOut, obter } from './dados.js';

const SEM = 0; // id de "Sem categoria" / "Sem pessoa"

export function intervaloMes(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(mes || '');
  if (!m || +m[2] < 1 || +m[2] > 12) throw Object.assign(new Error('Mês inválido (use AAAA-MM).'), { status: 422 });
  return [mes, +m[1], +m[2]];
}

function doMes(db, mes) {
  return db.lancamentos
    .filter((l) => l.data.slice(0, 7) === mes)
    .filter((l) => { const c = obter(db, 'categorias', l.categoria_id); return !(c && c.ignorar_dashboard); })
    .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
}

function raiz(db, l) {
  const c = obter(db, 'categorias', l.categoria_id);
  if (!c) return [SEM, 'Sem categoria'];
  const pai = obter(db, 'categorias', c.parent_id);
  return pai ? [pai.id, pai.nome] : [c.id, c.nome];
}

function agrupa(itens, chave) {
  const tot = new Map();
  for (const l of itens) {
    const [k, nome] = chave(l);
    const atual = tot.get(k) || { id: k, nome, total: 0 };
    atual.total += l.valor_centavos;
    tot.set(k, atual);
  }
  return [...tot.values()].sort((a, b) => b.total - a.total);
}

const pessoaDe = (db, l) => { const p = obter(db, 'pessoas', l.pessoa_id); return p ? [p.id, p.nome] : [SEM, 'Sem pessoa']; };

export function resumo(db, mes) {
  const [, ano, m] = intervaloMes(mes);
  const lanc = doMes(db, mes);
  const saidas = lanc.filter((l) => l.tipo === 'saida');
  const dias = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  const porDia = Array(dias).fill(0);
  for (const l of saidas) porDia[Number(l.data.slice(8, 10)) - 1] += l.valor_centavos;
  return {
    mes,
    entradas: lanc.filter((l) => l.tipo === 'entrada').reduce((a, l) => a + l.valor_centavos, 0),
    saidas: saidas.reduce((a, l) => a + l.valor_centavos, 0),
    pendentes: db.lancamentos.filter((l) => l.data.slice(0, 7) === mes && estaPendente(db, l)).length,
    por_pessoa: agrupa(saidas, (l) => pessoaDe(db, l)),
    por_categoria: agrupa(saidas, (l) => raiz(db, l)),
    por_dia: porDia.map((total, i) => ({ dia: i + 1, total })),
  };
}

export function detalhe(db, mes, { categoria_id: cat, pessoa_id: pes, dia } = {}) {
  intervaloMes(mes);
  let itens = doMes(db, mes).filter((l) => l.tipo === 'saida');
  if (cat !== undefined && cat !== null) itens = itens.filter((l) => raiz(db, l)[0] === Number(cat));
  if (pes !== undefined && pes !== null) itens = itens.filter((l) => (l.pessoa_id || SEM) === Number(pes));
  if (dia !== undefined && dia !== null) itens = itens.filter((l) => Number(l.data.slice(8, 10)) === Number(dia));
  let quebra;
  if (cat !== undefined && cat !== null) {
    quebra = agrupa(itens, (l) => {
      const c = obter(db, 'categorias', l.categoria_id);
      if (!c || !c.parent_id) return [c ? c.id : SEM, '(sem subcategoria)'];
      return [c.id, c.nome];
    });
  } else quebra = agrupa(itens, (l) => raiz(db, l));
  return {
    total: itens.reduce((a, l) => a + l.valor_centavos, 0),
    quebra,
    lancamentos: itens.map((l) => lancamentoOut(db, l)),
  };
}
