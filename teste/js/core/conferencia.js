// Conferência dos dados (Etapa 2 da evolução, 26/12/2026). SÓ LÊ: nenhuma função daqui altera o banco.
//
// - `retrato(db)`: quantos registros há em cada tabela, totais e saldo por mês e o que falta cadastrar.
// - `comparar(antes, depois)`: registro por registro, o que foi apagado, mudou ou é novo entre dois bancos (ex.: um
//   backup e o app aberto). É a prova, no próprio celular, de que uma atualização não mexeu nos dados.
import { ehEmpresa, estaPendente, obter } from './dados.js';
import { faturaDe } from './faturas.js';
import { saldosAtuais, saldosDosMeses, somaMeses } from './previsao.js';

export const NOMES_TABELAS = {
  lancamentos: 'Lançamentos', previstos: 'Previstos', saldos: 'Saldos informados', pessoas: 'Pessoas',
  categorias: 'Categorias e subcategorias', contas: 'Contas e cartões', regras: 'Regras', lotes: 'Aplicações de regras',
  importacoes: 'Importações', modelos_importacao: 'Modelos de importação',
  recorrencias: 'Contas que se repetem',
};
/** Todas as tabelas do banco, inclusive as que esta versão do app ainda não conhece. */
const tabelasDe = (...dbs) => [...new Set([...Object.keys(NOMES_TABELAS), ...dbs.flatMap((db) => Object.keys(db).filter((k) => Array.isArray(db[k])))])];
const nomeTabela = (t) => NOMES_TABELAS[t] || t;
const soma = (ls, tipo) => ls.reduce((a, l) => a + (l.tipo === tipo ? l.valor_centavos : 0), 0);

/** `hoje` separa o que já aconteceu das parcelas futuras que o app já deixou lançadas. */
export function retrato(db, hoje) {
  const mesHoje = hoje.slice(0, 7);
  const meses = new Map();
  const doMes = (m) => {
    if (!meses.has(m)) meses.set(m, { mes: m, lancamentos: 0, pendentes: 0, entradas: 0, saidas: 0, cartao_compra: 0, cartao_fatura: 0 });
    return meses.get(m);
  };
  const cartoes = new Set(db.contas.filter((c) => c.tipo === 'cartao').map((c) => c.id));
  let estimadas = 0;
  for (const l of db.lancamentos) {
    const m = doMes(l.data.slice(0, 7));
    m.lancamentos++;
    if (estaPendente(db, l)) m.pendentes++;
    m[l.tipo === 'entrada' ? 'entradas' : 'saidas'] += l.valor_centavos;
    const cat = obter(db, 'categorias', l.categoria_id);
    if (!cartoes.has(l.conta_id) || (cat && cat.ignorar_dashboard)) continue;
    // a mesma compra pelas duas datas: o dia em que foi feita e o mês da fatura que a cobra
    const v = l.tipo === 'saida' ? l.valor_centavos : -l.valor_centavos;
    const f = faturaDe(db, l);
    m.cartao_compra += v;
    doMes(f.fatura).cartao_fatura += v;
    if (f.estimada) estimadas++;
  }
  // meses seguidos, sem buraco: um mês sem nada também precisa aparecer
  const chaves = [...meses.keys()].sort();
  const lista = [];
  for (let m = chaves[0]; m && m <= chaves.at(-1); m = somaMeses(m, 1)) lista.push(m);
  const conta = saldosDosMeses(db, lista);
  const porMes = lista.map((m, i) => ({
    ...doMes(m), futuro: m > mesHoje, faturas_pagas: conta[i].faturas, saldo_inicio: conta[i].saldo_inicio, saldo_fim: conta[i].saldo_fim,
  }));

  const passados = db.lancamentos.filter((l) => l.data <= hoje);
  const semSaldo = db.contas.filter((c) => c.ativo && c.tipo === 'conta' && !db.saldos.some((s) => s.conta_id === c.id));
  return {
    versao: db.versao,
    tabelas: tabelasDe(db).map((t) => ({ tabela: t, nome: nomeTabela(t), total: (db[t] || []).length })),
    entradas: soma(db.lancamentos, 'entrada'), saidas: soma(db.lancamentos, 'saida'),
    saldos: saldosAtuais(db),
    meses: porMes,
    qualidade: {
      sem_categoria: passados.filter((l) => l.origem !== 'parcela' && !l.categoria_id).length,
      sem_pessoa: passados.filter((l) => l.origem !== 'parcela' && l.categoria_id && estaPendente(db, l)).length,
      pendentes: db.lancamentos.filter((l) => estaPendente(db, l)).length,
      fatura_estimada: estimadas,
      contas_sem_saldo: semSaldo.map((c) => c.apelido),
      vw: db.lancamentos.filter((l) => ehEmpresa(db, l)).length,
    },
  };
}

const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null); // campo ausente = vazio

/** Compara dois bancos pelo id de cada registro. `iguais` só é true se nada foi apagado, alterado ou criado. */
export function comparar(antes, depois) {
  const tabelas = tabelasDe(antes, depois).map((t) => {
    const a = new Map((antes[t] || []).map((x) => [x.id, x]));
    const b = new Map((depois[t] || []).map((x) => [x.id, x]));
    const campos = {};
    let alterados = 0;
    for (const [id, x] of a) {
      const y = b.get(id);
      if (!y) continue;
      const mudou = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !igual(x[k], y[k]));
      if (mudou.length) alterados++;
      for (const k of mudou) campos[k] = (campos[k] || 0) + 1;
    }
    return {
      tabela: t, nome: nomeTabela(t), antes: a.size, depois: b.size,
      apagados: [...a.keys()].filter((id) => !b.has(id)).length,
      novos: [...b.keys()].filter((id) => !a.has(id)).length,
      alterados, campos,
    };
  });
  const total = (k) => tabelas.reduce((s, t) => s + t[k], 0);
  const valores = (db) => ({
    entradas: soma(db.lancamentos || [], 'entrada'), saidas: soma(db.lancamentos || [], 'saida'),
    saldo: saldosAtuais(db).reduce((s, x) => s + x.valor_centavos, 0),
  });
  return {
    iguais: !total('apagados') && !total('alterados') && !total('novos'),
    apagados: total('apagados'), alterados: total('alterados'), novos: total('novos'),
    antes: valores(antes), depois: valores(depois), tabelas,
  };
}
