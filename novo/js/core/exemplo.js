// Dados de EXEMPLO (fictícios), para experimentar as telas novas antes de usar os dados reais.
// Tudo é marcado com `exemplo: true` e a descrição leva "EXEMPLO"; "Apagar exemplos" tira só isso.
// Os dois meses de exemplo são os dois meses ANTERIORES ao de hoje (meses completos).
// Mês 1 segue o exemplo do prompt: salário de R$ 2.800 no dia 15, fixas de R$ 1.700 (Sarah 700, Ronaldo 500,
// Lucas 300, Isabela 200) e novas despesas (Sarah 500, Ronaldo 700, Lucas 250, Isabela 150): o saldo, que
// começa em zero, fica negativo na despesa de R$ 700 e chega a −R$ 500.
import { categoriaTransferencia, inserir } from './dados.js';
import { somaMesesData } from './parcelas.js';
import { somaMeses } from './previsao.js';
import { agoraIso } from './util.js';

const ultimoDia = (mes) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();

export const temExemplo = (db) => db.lancamentos.some((l) => l.exemplo);

function categoria(db, raiz, sub) {
  const pai = db.categorias.find((c) => !c.parent_id && c.nome === raiz);
  if (!pai) return null;
  return (sub && db.categorias.find((c) => c.parent_id === pai.id && c.nome === sub)) || pai;
}

export function carregarExemplo(db, hoje) {
  if (db.lancamentos.some((l) => !l.exemplo)) {
    throw Object.assign(new Error('Os exemplos só podem ser carregados com o app vazio (sem lançamentos seus).'), { status: 409 });
  }
  if (temExemplo(db)) return { criados: 0 };
  const pessoa = (nome) => (db.pessoas.find((p) => p.nome === nome) || {}).id || null;
  let conta = db.contas.find((c) => c.tipo === 'conta' && c.ativo);
  if (!conta) conta = inserir(db, 'contas', { apelido: 'Conta corrente', tipo: 'conta', ativo: true, csv_mapeamento: null });
  const cartao = inserir(db, 'contas', { apelido: 'Cartão EXEMPLO', tipo: 'cartao', ativo: true, csv_mapeamento: null, exemplo: true });
  const transf = categoriaTransferencia(db);
  const m1 = somaMeses(hoje.slice(0, 7), -2);
  const m2 = somaMeses(hoje.slice(0, 7), -1);
  let criados = 0;
  const lanc = (mes, dia, desc, valor, tipo, [raiz, sub] = [], para = null, quem = null, motivo = null, extra = {}) => {
    const c = raiz ? categoria(db, raiz, sub) : null;
    const pId = pessoa(para);
    inserir(db, 'lancamentos', {
      data: `${mes}-${String(Math.min(dia, ultimoDia(mes))).padStart(2, '0')}`, valor_centavos: Math.round(valor * 100), tipo,
      descricao: desc, tipo_transacao: null, destino: desc, categoria_id: c ? c.id : null, pessoa_id: pId,
      responsavel_id: pessoa(quem), motivo, conta_id: conta.id, origem: 'manual', fitid: null, chave_dedup: null,
      importacao_id: null, classificado_por: c || pId ? 'manual' : null, criado_em: agoraIso(), exemplo: true, ...extra,
    });
    criados++;
  };
  for (const mes of [m1, m2]) {
    lanc(mes, 15, 'SALARIO EXEMPLO', 2800, 'entrada', ['Salário', 'Salário mensal'], 'Ronaldo', 'Ronaldo', 'Salário', { tipo_transacao: 'SALÁRIO' });
    // despesas fixas
    lanc(mes, 16, 'PLANO SAUDE EXEMPLO', 700, 'saida', ['Saúde', 'Plano de saúde'], 'Sarah', 'Sarah', 'Plano mensal');
    lanc(mes, 16, 'ACADEMIA EXEMPLO', 500, 'saida', ['Lazer'], 'Ronaldo', 'Ronaldo', 'Mensalidade da academia');
    lanc(mes, 17, 'ESCOLA EXEMPLO', 300, 'saida', ['Educação', 'Mensalidade'], 'Lucas', 'Ronaldo', 'Mensalidade escolar');
    lanc(mes, 17, 'CURSO INGLES EXEMPLO', 200, 'saida', ['Educação', 'Cursos'], 'Isabela', 'Sarah', 'Curso de inglês');
    // novas despesas (variáveis)
    lanc(mes, 20, 'LOJA ROUPAS EXEMPLO', 500, 'saida', ['Compras', 'Roupas'], 'Sarah', 'Sarah', 'Roupas de trabalho');
    lanc(mes, 22, 'OFICINA EXEMPLO', 700, 'saida', ['Transporte', 'Manutenção do veículo'], 'Ronaldo', 'Ronaldo', 'Revisão do carro');
    lanc(mes, 24, 'LIVRARIA EXEMPLO', 250, 'saida', ['Educação', 'Material'], 'Lucas', 'Sarah', 'Livros do semestre');
    lanc(mes, 25, 'PAPELARIA EXEMPLO', 150, 'saida', ['Educação', 'Material'], 'Isabela', 'Ronaldo', 'Material escolar');
    lanc(mes, 30, 'SALARIO EXEMPLO', 2000, 'entrada', ['Salário', 'Salário mensal'], 'Ronaldo', 'Ronaldo', 'Salário', { tipo_transacao: 'SALÁRIO' });
    lanc(mes, 26, 'PAGTO FATURA CARTAO EXEMPLO', 400, 'saida', transf ? [transf.nome] : []);
    lanc(mes, 27, 'JUROS LIMITE DA CONTA EXEMPLO', 46.24, 'saida', ['Impostos e taxas', 'Juros / IOF'], 'Todos', null, 'Juros do cheque especial');
    lanc(mes, 27, 'IOF EXEMPLO', 9.33, 'saida', ['Impostos e taxas', 'Juros / IOF'], 'Todos', null, 'IOF do cheque especial');
  }
  // já identificado no 1º mês: ensina a sugestão do 2º
  lanc(m1, 28, 'PADARIA PAO DOURADO EXEMPLO', 18.5, 'saida', ['Alimentação', 'Padaria'], 'Todos', 'Sarah', 'Café da manhã');
  // a identificar (pendentes)
  lanc(m2, 28, 'PADARIA PAO DOURADO EXEMPLO', 22.9, 'saida');
  lanc(m2, 18, 'SALAO BELLA VITA EXEMPLO', 180, 'saida');
  lanc(m2, 26, 'FARMACIA SAUDE EXEMPLO', 64.9, 'saida');
  lanc(m2, 27, 'PIX ENVIADO FULANA EXEMPLO', 120, 'saida');
  // compra parcelada no cartão: 2ª parcela de 10 neste mês; as demais (anteriores e próximas) já criadas
  for (let k = 1; k <= 10; k++) {
    inserir(db, 'lancamentos', {
      data: somaMesesData(`${m2}-08`, k - 2), valor_centavos: 20000, tipo: 'saida',
      descricao: `TV EXEMPLO ${String(k).padStart(2, '0')}/10`, tipo_transacao: null, destino: 'TV EXEMPLO',
      categoria_id: (categoria(db, 'Compras', 'Eletrônicos') || {}).id || null, pessoa_id: pessoa('Todos'), responsavel_id: pessoa('Ronaldo'),
      motivo: 'TV da sala', conta_id: cartao.id, origem: k === 2 ? 'manual' : 'parcela', fitid: null, chave_dedup: null,
      importacao_id: null, classificado_por: k === 2 ? 'manual' : 'regra', criado_em: agoraIso(), exemplo: true,
    });
    criados++;
  }
  // saldo da conta no fim do 2º mês (o 1º começa em zero)
  const fim = `${m2}-${String(ultimoDia(m2)).padStart(2, '0')}`;
  const saldo = db.lancamentos.filter((l) => l.exemplo && l.conta_id === conta.id)
    .reduce((a, l) => a + (l.tipo === 'entrada' ? l.valor_centavos : -l.valor_centavos), 0);
  inserir(db, 'saldos', { conta_id: conta.id, data: fim, valor_centavos: saldo, origem: 'manual', importacao_id: null, exemplo: true });
  return { criados, meses: [m1, m2] };
}

export function apagarExemplo(db) {
  const antes = db.lancamentos.length;
  db.lancamentos = db.lancamentos.filter((l) => !l.exemplo);
  db.saldos = db.saldos.filter((s) => !s.exemplo);
  const usadas = new Set(db.lancamentos.map((l) => l.conta_id));
  db.contas = db.contas.filter((c) => !(c.exemplo && !usadas.has(c.id)));
  const ids = new Set(db.lancamentos.map((l) => l.id));
  db.historico = (db.historico || []).filter((x) => ids.has(x.lancamento_id));
  // regras criadas ao identificar os exemplos (destino com EXEMPLO)
  db.regras = db.regras.filter((r) => !/\bEXEMPLO\b/.test(r.destino));
  return { apagados: antes - db.lancamentos.length };
}
