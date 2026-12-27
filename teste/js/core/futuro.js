// O que ainda vai acontecer (Etapa 4B): os itens dos meses futuros da Linha do Tempo. SÓ LÊ o banco.
//
// Cada item é `previsto` (valor conhecido: parcela já lançada, previsto cadastrado, conta que se repete) ou `estimado`
// (média). Para nada contar duas vezes:
// - o que já apareceu no extrato sai da previsão (realizados());
// - conta que se repete e que o banco já listou em "lançamentos futuros" vale uma vez só (fica a do banco);
// - a média ignora parcelas, contas fixas e previstos já realizados, e desconta os previstos avulsos da mesma categoria;
// - a fatura do cartão não é gasto: é só o pagamento das compras (ver `pagamentos`).
import { ehEmpresa, obter } from './dados.js';
import { faturaDe } from './faturas.js';
import { marcaParcela } from './parcelas.js';
import { modelosSalario, PADRAO_FATURA, saldosAtuais, somaMeses } from './previsao.js';
import { casa, dataNoMes, lancamentosFixos, ocorrencia, realizados } from './recorrencias.js';
import { normalizar } from './util.js';

export const MAX_MESES_FUTUROS = 60;
const MESES_MEDIA = 3;
const metade = (data) => (+data.slice(8, 10) <= 20 ? 1 : 2);

/** {itens, pagamentos: Map(mes -> {informada, conhecida})}; `ate` = último mês ("AAAA-MM"). */
export function itensFuturos(db, hoje, ate) {
  const mesHoje = hoje.slice(0, 7);
  const contas = new Map(db.contas.map((c) => [c.id, c]));
  const ehCartao = (id) => (contas.get(id) || {}).tipo === 'cartao';
  const transferencia = (x) => { const c = obter(db, 'categorias', x.categoria_id); return !!(c && c.ignorar_dashboard); };
  // o que venceu depois do último saldo do banco pode só não ter chegado no extrato: continua previsto
  const base = saldosAtuais(db).map((s) => s.data).sort().at(-1) || hoje;
  const desde = base < hoje ? base : hoje;
  const itens = [];
  const informada = new Map();
  const conhecida = new Map();
  const daConta = new Map(); // fatura vista pela conta corrente x pelo cartão: é a mesma, vale a maior
  const doCartao = new Map();
  const somar = (mapa, k, v) => mapa.set(k, (mapa.get(k) || 0) + v);
  const por = (l, estado, fonte, extra = {}) => {
    const cartao = ehCartao(l.conta_id);
    itens.push({ l, estado, fonte, cartao, data: l.data, fatura: cartao ? extra.fatura || faturaDe(db, l).fatura : null, ref: extra.ref || null, porque: extra.porque || null });
  };

  // 1) já lançado com data futura (parcelas) e compras já feitas que uma fatura futura vai cobrar
  const antigas = `${somaMeses(mesHoje, -3)}-01`;
  for (const l of db.lancamentos) {
    if (ehCartao(l.conta_id)) {
      if ((l.data < antigas && !(l.fatura >= mesHoje)) || transferencia(l)) continue;
      const fatura = faturaDe(db, l).fatura;
      somar(conhecida, fatura, l.tipo === 'saida' ? l.valor_centavos : -l.valor_centavos);
      if (l.data > hoje || fatura > mesHoje) por(l, 'previsto', 'lancado', { fatura });
    } else if (l.data > hoje) {
      if (l.tipo === 'saida' && transferencia(l) && PADRAO_FATURA.test(normalizar(l.descricao))) somar(daConta, l.data.slice(0, 7), l.valor_centavos);
      else por(l, 'previsto', 'lancado');
    }
  }

  // 2) previstos cadastrados ou do extrato
  const real = realizados(db, ate);
  const avulsos = db.previstos.filter((p) => !real.previstos.has(p.id) && p.data >= desde && p.data.slice(0, 7) <= ate);
  for (const p of avulsos) {
    const mes = p.data.slice(0, 7) < mesHoje ? mesHoje : p.data.slice(0, 7);
    const semCategoria = !p.categoria_id || transferencia(p);
    if (p.tipo === 'saida' && semCategoria && ehCartao(p.conta_id)) { somar(doCartao, mes, p.valor_centavos); continue; }
    if (p.tipo === 'saida' && semCategoria && PADRAO_FATURA.test(normalizar(p.descricao))) { somar(daConta, mes, p.valor_centavos); continue; }
    const salario = p.salario && !p.categoria_id ? (db.categorias.find((c) => c.nome === 'Salário' && !c.parent_id) || {}).id ?? null : p.categoria_id ?? null;
    por({ ...p, categoria_id: salario }, 'previsto', 'previsto', { ref: { previsto_id: p.id } });
  }
  for (const m of new Set([...daConta.keys(), ...doCartao.keys()])) informada.set(m, Math.max(daConta.get(m) || 0, doCartao.get(m) || 0));

  // 3) contas que se repetem (menos as que o extrato ou um previsto já traz)
  const cobertos = new Set();
  const limites = [];
  for (const r of db.recorrencias || []) {
    for (let m = r.inicio > somaMeses(mesHoje, -1) ? r.inicio : somaMeses(mesHoje, -1); m <= ate && (!r.fim || m <= r.fim); m = somaMeses(m, 1)) {
      const o = ocorrencia(r, m);
      if (!o) continue;
      if (r.substitui_media) { if (m >= mesHoje) limites.push(o); continue; }
      if (o.data < desde || real.ocorrencias.has(`${r.id}|${m}`)) continue;
      const p = avulsos.find((x) => !cobertos.has(x.id) && casa(db, o, x));
      if (p) { cobertos.add(p.id); continue; }
      por({ ...o, id: null, origem: 'recorrencia' }, 'previsto', 'recorrencia', { ref: { recorrencia_id: r.id, mes: m } });
    }
  }

  // 4) salário ainda não confirmado como fixo: a mesma estimativa da tela Previsão
  const raizSalario = db.categorias.find((c) => c.nome === 'Salário' && !c.parent_id);
  const deSalario = (x) => { const c = obter(db, 'categorias', x.categoria_id); return !!raizSalario && !!c && (c.id === raizSalario.id || c.parent_id === raizSalario.id); };
  const temSalario = new Set([...db.lancamentos.filter((l) => l.data.slice(0, 7) >= mesHoje), ...itens.map((i) => i.l), ...real.ocorrencias.values()]
    .filter((x) => x.tipo === 'entrada' && deSalario(x)).map((x) => `${x.data.slice(0, 7)}|${metade(x.data)}`));
  const futuros = [];
  for (let m = mesHoje; m <= ate; m = somaMeses(m, 1)) futuros.push(m);
  const pulado = (m, md) => (db.recorrencias || []).some((r) => deSalario(r) && metade(dataNoMes(m, r.dia)) === md); // já decidiu sobre esse salário
  for (const md of modelosSalario(db, base)) {
    for (const m of futuros) {
      const data = dataNoMes(m, md.dia);
      if (data <= base || temSalario.has(`${m}|${md.metade}`) || pulado(m, md.metade)) continue;
      por({ id: null, data, valor_centavos: md.valor_centavos, tipo: 'entrada', descricao: 'Salário', categoria_id: raizSalario ? raizSalario.id : null, pessoa_id: null, conta_id: null, origem: 'media' },
        'estimado', 'salario', { porque: `mediana dos salários dessa época do mês (${md.meses} meses)` });
    }
  }

  // 5) gastos variáveis: média por pessoa e categoria dos últimos meses completos
  estimarMedias(db, { hoje, mesHoje, futuros, itens, limites, real, ehCartao, transferencia, por });

  return { itens: itens.filter((i) => i.data.slice(0, 7) <= ate || (i.fatura && i.fatura <= ate)), informada, conhecida };
}

function estimarMedias(db, { hoje, mesHoje, futuros, itens, limites, real, ehCartao, transferencia, por }) {
  const variavel = (l) => l.tipo === 'saida' && l.origem !== 'parcela' && !l.parcela_n && !marcaParcela(l.descricao)
    && l.categoria_id && l.data <= hoje && !transferencia(l) && !ehEmpresa(db, l);
  const primeiro = db.lancamentos.reduce((a, l) => (l.origem !== 'parcela' && l.data < a ? l.data : a), '9').slice(0, 7);
  let meses = Array.from({ length: MESES_MEDIA }, (_, i) => somaMeses(mesHoje, -1 - i))
    .filter((m) => m >= primeiro && db.lancamentos.some((l) => l.data.slice(0, 7) === m && l.origem !== 'parcela'));
  // o extrato costuma começar no meio do 1º mês: ele só entra se não houver outro
  if (meses.length > 1) meses = meses.filter((m) => m > primeiro);
  const fixos = lancamentosFixos(db, [...meses, mesHoje], real.usados);
  const chave = (x) => `${x.pessoa_id || 0}|${x.categoria_id || 0}`;
  const grupos = new Map();
  for (const l of db.lancamentos) {
    const m = l.data.slice(0, 7);
    if ((m !== mesHoje && !meses.includes(m)) || fixos.has(l.id) || !variavel(l)) continue;
    const k = chave(l);
    if (!grupos.has(k)) grupos.set(k, { pessoa_id: l.pessoa_id || null, categoria_id: l.categoria_id, porMes: new Map(), agora: 0, cartao: 0, total: 0, conta: null });
    const g = grupos.get(k);
    if (m === mesHoje) { g.agora += l.valor_centavos; continue; }
    g.porMes.set(m, (g.porMes.get(m) || 0) + l.valor_centavos);
    g.total += l.valor_centavos;
    if (ehCartao(l.conta_id)) { g.cartao += l.valor_centavos; g.conta = l.conta_id; }
  }
  const definidos = new Map(limites.map((o) => [`${chave(o)}|${o.mes}`, o]));
  for (const o of limites) if (!grupos.has(chave(o))) grupos.set(chave(o), { pessoa_id: o.pessoa_id, categoria_id: o.categoria_id, porMes: new Map(), agora: 0, cartao: 0, total: 0, conta: null });
  const avulsos = new Map();
  for (const i of itens) if (i.fonte === 'previsto' && i.l.tipo === 'saida') { const k = `${chave(i.l)}|${i.data.slice(0, 7)}`; avulsos.set(k, (avulsos.get(k) || 0) + i.l.valor_centavos); }
  const fim = (m) => dataNoMes(m, 31);
  for (const [k, g] of grupos) {
    // gasto eventual não se repete: precisa ter acontecido em mais da metade dos meses olhados
    const media = meses.length && g.porMes.size > meses.length / 2 ? Math.round(g.total / meses.length) : 0;
    for (const m of futuros) {
      const o = definidos.get(`${k}|${m}`);
      const valor = (o ? o.valor_centavos : media) - (avulsos.get(`${k}|${m}`) || 0) - (m === mesHoje ? g.agora : 0);
      if (valor <= 0) continue;
      const c = obter(db, 'categorias', g.categoria_id);
      const extra = o ? { ref: { recorrencia_id: o.recorrencia_id, mes: m }, porque: 'valor que você definiu para este gasto' }
        : { porque: `média de ${meses.length === 1 ? '1 mês completo' : `${meses.length} meses completos`}`, ref: { media: true, meses: Object.fromEntries([...meses].sort().map((x) => [x, g.porMes.get(x) || 0])) } };
      const l = { id: null, data: fim(m), tipo: 'saida', descricao: c ? c.nome : 'Gastos', categoria_id: g.categoria_id, pessoa_id: g.pessoa_id, origem: 'media' };
      // parte do cartão: a compra é do mês, mas sai da conta na fatura seguinte
      const conta = o && o.conta_id ? o.conta_id : g.conta;
      const cartao = o && o.conta_id ? (ehCartao(o.conta_id) ? valor : 0) : g.total ? Math.round(valor * g.cartao / g.total) : 0;
      if (cartao) por({ ...l, valor_centavos: cartao, conta_id: conta }, 'estimado', 'media', { ...extra, fatura: somaMeses(m, 1) });
      if (valor - cartao) por({ ...l, valor_centavos: valor - cartao, conta_id: o && o.conta_id && !ehCartao(o.conta_id) ? o.conta_id : null }, 'estimado', 'media', extra);
    }
  }
}
