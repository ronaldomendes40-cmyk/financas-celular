// Visão de uma pessoa (app novo): despesas em que ela é a BENEFICIÁRIA ("para quem foi"), por categoria,
// evolução de 6 meses, parcelas que ainda vão vir, compras que ela fez para outros, e quanto isso representa da
// renda da família. Despesas de "Todos" (compartilhadas) não são atribuídas a ninguém: aparecem à parte.
import { lancamentoOut, obter } from './dados.js';
import { marcaParcela } from './parcelas.js';
import { somaMeses } from './previsao.js';

const ehConsumo = (db, l) => { const c = obter(db, 'categorias', l.categoria_id); return !(c && c.ignorar_dashboard); };
function raizNome(db, id) {
  const c = obter(db, 'categorias', id);
  if (!c) return 'Sem categoria';
  return (obter(db, 'categorias', c.parent_id) || c).nome;
}

export function resumoPessoa(db, pessoaId, mes, hoje) {
  const p = obter(db, 'pessoas', pessoaId);
  if (!p) throw Object.assign(new Error('Pessoa não encontrada.'), { status: 404 });
  const saidas = db.lancamentos.filter((l) => l.tipo === 'saida' && ehConsumo(db, l));
  const doMes = (m) => saidas.filter((l) => l.data.slice(0, 7) === m);
  const dela = doMes(mes).filter((l) => l.pessoa_id === p.id).sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
  const total = dela.reduce((a, l) => a + l.valor_centavos, 0);
  const porCat = new Map();
  for (const l of dela) porCat.set(raizNome(db, l.categoria_id), (porCat.get(raizNome(db, l.categoria_id)) || 0) + l.valor_centavos);
  const meses = Array.from({ length: 6 }, (_, i) => somaMeses(mes, i - 5));
  const evolucao = meses.map((m) => ({ mes: m, total: doMes(m).filter((l) => l.pessoa_id === p.id).reduce((a, l) => a + l.valor_centavos, 0) }));
  // renda da família no mês: entradas que não são transferência nem reembolso/viagem da empresa
  const renda = db.lancamentos.filter((l) => l.tipo === 'entrada' && l.data.slice(0, 7) === mes && ehConsumo(db, l)
    && raizNome(db, l.categoria_id) !== 'Viagens (empresa)').reduce((a, l) => a + l.valor_centavos, 0);
  // parcelas que ainda vão vir (data depois de hoje) das compras em que ela é a beneficiária
  const futuras = saidas.filter((l) => l.pessoa_id === p.id && l.data > hoje && marcaParcela(l.descricao));
  const compras = new Map();
  for (const l of futuras) {
    const k = `${l.conta_id}|${l.destino}`;
    const c = compras.get(k) || { descricao: l.descricao.replace(/\s*\d{2}\/\d{2}$/, ''), restantes: 0, total: 0, ate: l.data };
    c.restantes++; c.total += l.valor_centavos; if (l.data > c.ate) c.ate = l.data;
    compras.set(k, c);
  }
  const fezParaOutros = doMes(mes).filter((l) => l.responsavel_id === p.id && l.pessoa_id !== p.id);
  const todos = db.pessoas.find((x) => (x.tipo || '') === 'todos' || x.nome === 'Todos');
  const compartilhadas = todos && todos.id !== p.id
    ? doMes(mes).filter((l) => l.pessoa_id === todos.id).reduce((a, l) => a + l.valor_centavos, 0) : 0;
  return {
    pessoa: { id: p.id, nome: p.nome, tipo: p.tipo || 'pessoa' }, mes, total, renda_familia: renda,
    percentual_renda: renda ? Math.round((total * 1000) / renda) / 10 : null,
    por_categoria: [...porCat.entries()].map(([nome, v]) => ({ nome, total: v })).sort((a, b) => b.total - a.total),
    evolucao, parcelamentos: [...compras.values()].sort((a, b) => b.total - a.total),
    parcelas_futuras: futuras.reduce((a, l) => a + l.valor_centavos, 0),
    fez_para_outros: fezParaOutros.reduce((a, l) => a + l.valor_centavos, 0), fez_para_outros_qtd: fezParaOutros.length,
    compartilhadas, compartilhadas_nome: todos ? todos.nome : null,
    lancamentos: dela.map((l) => lancamentoOut(db, l)),
  };
}
