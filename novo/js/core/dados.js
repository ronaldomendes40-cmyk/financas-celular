// Modelo de dados em memória (o cofre persiste tudo criptografado).
// Dinheiro sempre em centavos inteiros e positivos; o sentido fica em `tipo`.
import { dataCompra, faturaDe } from './faturas.js';

// App novo (Etapa 1, decisões do usuário): pessoas da família + "Todos" (despesa compartilhada da casa)
// + VW como EMPRESA (reembolsos/despesas corporativas; nunca é renda nem responsável pelo consumo).
// No lançamento, `pessoa_id` = BENEFICIÁRIO ("para quem foi") e `responsavel_id` = quem fez a compra.
export const PESSOAS = ['Ronaldo', 'Sarah', 'Lucas', 'Isabela', 'Todos'];
export const EMPRESAS = ['VW'];
export const TIPOS_PESSOA = ['pessoa', 'todos', 'empresa'];
export const tipoPessoaPadrao = (nome) => (nome === 'Todos' ? 'todos' : EMPRESAS.includes(nome) ? 'empresa' : 'pessoa');
export const TRANSFERENCIA = 'Transferência / Pagamento de fatura';

export const CATEGORIAS = {
  saida: {
    Moradia: ['Aluguel / Financiamento', 'Condomínio', 'Energia', 'Água', 'Gás', 'Internet / Telefone', 'Manutenção'],
    'Alimentação': ['Supermercado', 'Padaria', 'Restaurante', 'Delivery'],
    Transporte: ['Combustível', 'Aplicativo / Táxi', 'Transporte público', 'Estacionamento', 'Manutenção do veículo'],
    'Saúde': ['Farmácia', 'Consultas / Exames', 'Plano de saúde'],
    'Educação': ['Mensalidade', 'Cursos', 'Material'],
    Lazer: ['Passeios', 'Assinaturas / Streaming', 'Viagens'],
    Compras: ['Roupas', 'Casa', 'Eletrônicos'],
    'Impostos e taxas': ['Impostos', 'Tarifas bancárias', 'Juros / IOF'],
    'Igreja e doações': ['Dízimo / Oferta', 'Doações'],
    Pessoal: ['Cuidados pessoais', 'Presentes', 'Mesada'],
    'Outros gastos': [],
  },
  entrada: {
    'Salário': ['Salário mensal', 'Adiantamento salarial', '13º / Férias / PLR'],
    'Viagens (empresa)': ['Adiantamento de viagem', 'Reembolso de despesas'],
    'PIX recebido': [],
    'Estornos e reembolsos': [],
    Rendimentos: [],
    'Renda extra': [],
    'Outras entradas': [],
  },
};

// Entradas sem regra: classificação automática pela categoria (raiz) de entrada com este nome.
// O salário é reconhecido pelo TIPO do lançamento no extrato ("SALÁRIO"), porque o depósito de
// viagem da empresa vem com a mesma descrição, mas como "PIX RECEBIDO".
export const ENTRADAS_AUTOMATICAS = [
  { campo: 'tipo', padrao: /\bSALARIO\b/, categoria: 'Salário' },
  { campo: 'texto', padrao: /\b(ESTORNO|DEVOLUCAO|REEMBOLSO)\b/, categoria: 'Estornos e reembolsos' },
  { campo: 'texto', padrao: /\bPIX\b/, categoria: 'PIX recebido' },
];

// Padrões (sobre "TIPO DESCRIÇÃO" normalizado) de movimentação entre contas próprias /
// pagamento de fatura: viram Transferência, para não contar o mesmo gasto duas vezes.
export const PADROES_TRANSFERENCIA = [
  /\bFATURA\b/, /\bPAGAMENTO RECEBIDO\b/, /\bPAGTO FATURA\b/, /\bITAU (VISA|MASTER|MC)\b/, /\bRESGATE\b/, /\bAPLICACAO\b/,
];

export const VERSAO_BANCO = 10; // v10: modelos_importacao (mapeamento manual salvo, importação universal)
// saldos: {conta_id, data, valor_centavos COM sinal, origem}; previstos: lançamentos futuros conhecidos.
const TABELAS = ['pessoas', 'categorias', 'contas', 'lancamentos', 'regras', 'lotes', 'importacoes', 'saldos', 'previstos', 'historico', 'documentos', 'modelos_importacao'];

export function novoBanco() {
  const db = { versao: VERSAO_BANCO, seq: {} };
  for (const t of TABELAS) db[t] = [];
  for (const nome of [...PESSOAS, ...EMPRESAS]) inserir(db, 'pessoas', { nome, ativo: true, tipo: tipoPessoaPadrao(nome) });
  for (const [tipo, grupos] of Object.entries(CATEGORIAS)) {
    for (const [nome, subs] of Object.entries(grupos)) {
      const pai = inserir(db, 'categorias', { nome, parent_id: null, tipo, ativo: true, ignorar_dashboard: false });
      for (const s of subs) inserir(db, 'categorias', { nome: s, parent_id: pai.id, tipo, ativo: true, ignorar_dashboard: false });
    }
  }
  inserir(db, 'categorias', { nome: TRANSFERENCIA, parent_id: null, tipo: 'ambos', ativo: true, ignorar_dashboard: true });
  inserir(db, 'contas', { apelido: 'Conta corrente', tipo: 'conta', ativo: true, csv_mapeamento: null });
  return db;
}

export function inserir(db, tabela, obj) {
  db.seq[tabela] = (db.seq[tabela] || 0) + 1;
  const novo = { id: db.seq[tabela], ...obj };
  db[tabela].push(novo);
  return novo;
}

export function obter(db, tabela, id) {
  if (id === null || id === undefined) return null;
  return db[tabela].find((x) => x.id === Number(id)) || null;
}

export function remover(db, tabela, id) {
  const i = db[tabela].findIndex((x) => x.id === Number(id));
  if (i >= 0) db[tabela].splice(i, 1);
  return i >= 0;
}

export function categoriaTransferencia(db) {
  return db.categorias.find((c) => c.ignorar_dashboard && c.ativo) || null;
}

/**
 * Pendente = sem categoria, ou sem pessoa (exceto transferência, que não tem dono).
 * Parcela criada pelo app não conta: ela recebe a classificação quando você classifica a compra.
 */
export function estaPendente(db, l) {
  if (l.origem === 'parcela') return false; // parcela criada pelo app: segue a classificação da compra
  if (!l.categoria_id) return true;
  const c = obter(db, 'categorias', l.categoria_id);
  return !l.pessoa_id && !(c && c.ignorar_dashboard);
}

export function nomeCategoria(db, id) {
  const c = obter(db, 'categorias', id);
  if (!c) return null;
  const pai = obter(db, 'categorias', c.parent_id);
  return pai ? `${pai.nome} › ${c.nome}` : c.nome;
}

export function lancamentoOut(db, l) {
  const pessoa = obter(db, 'pessoas', l.pessoa_id);
  const conta = obter(db, 'contas', l.conta_id);
  const f = faturaDe(db, l); // só cartão: data da compra e mês da fatura
  return {
    data_compra: f ? dataCompra(l) : null, fatura: f ? f.fatura : null, fatura_estimada: f ? f.estimada : null,
    id: l.id, data: l.data, valor_centavos: l.valor_centavos, tipo: l.tipo, descricao: l.descricao,
    tipo_transacao: l.tipo_transacao, categoria_id: l.categoria_id, categoria: nomeCategoria(db, l.categoria_id),
    pessoa_id: l.pessoa_id, pessoa: pessoa ? pessoa.nome : null, motivo: l.motivo,
    responsavel_id: l.responsavel_id ?? null, responsavel: (obter(db, 'pessoas', l.responsavel_id) || {}).nome || null,
    status: statusIdentificacao(db, l),
    conta_id: l.conta_id, conta: conta ? conta.apelido : null, origem: l.origem,
    classificado_por: l.classificado_por, pendente: estaPendente(db, l),
    // importação universal: campos próprios (null quando o arquivo não trazia)
    cidade: l.cidade || null, parcela_k: l.parcela_k || null, parcela_n: l.parcela_n || null,
    cartao_final: l.cartao_final || null, cartao_tipo: l.cartao_tipo || null, titular: l.titular || null,
  };
}

/** Raiz de entrada ativa com este nome (ou null). */
export function categoriaEntrada(db, nome) {
  return db.categorias.find((c) => c.nome === nome && c.tipo === 'entrada' && !c.parent_id && c.ativo) || null;
}

/**
 * Atualiza bancos antigos (já gravados no celular ou vindos de backup). Idempotente.
 * v5 (v4 = 1ª versão, só as próximas): parcelas que faltam (anteriores e próximas) das compras parceladas já importadas.
 * v3: tabelas saldos e previstos.
 * v2: novas categorias de entrada (Salário com subcategorias, Viagens (empresa), PIX recebido...),
 * "Reembolso" vira "Estornos e reembolsos", destino do salário separado do PIX e
 * classificação automática das entradas ainda sem categoria.
 */
export function migrar(db, opts = {}) {
  if ((db.versao || 1) < 2) migrarV2(db, opts);
  // v3: saldo da conta e previstos (Previsão)
  for (const t of TABELAS) if (!db[t]) db[t] = [];
  if ((db.versao || 1) < 5 && opts.gerarParcelas) opts.gerarParcelas(db);
  if ((db.versao || 1) < 6) migrarV6(db);
  if ((db.versao || 1) < 8) {
    const quando = new Date().toISOString().slice(0, 19);
    for (const a of igrejaParaTodos(db)) {
      inserir(db, 'historico', { lancamento_id: a.id, campo: 'pessoa_id', antes: a.antes, depois: db.lancamentos.find((l) => l.id === a.id).pessoa_id,
        quem: 'ajuste automático', quando, motivo: 'Igreja e doações passam para Todos (pedido em 12/12/2026)' });
    }
  }
  if ((db.versao || 1) < 9) {
    const quando = new Date().toISOString().slice(0, 19);
    for (const a of empresaVW(db)) {
      inserir(db, 'historico', { lancamento_id: a.id, campo: 'pessoa_id', antes: a.antes, depois: db.lancamentos.find((l) => l.id === a.id).pessoa_id,
        quem: 'ajuste automático', quando, motivo: 'Dinheiro da Volkswagen (reembolsável) fica com a VW' });
    }
  }
  db.versao = Math.max(db.versao, VERSAO_BANCO);
  return db;
}

export const NOMES_EMPRESA = ['VW', 'Volkswagen'];
export const CATEGORIA_EMPRESA = 'Viagens (empresa)';

/**
 * Dinheiro da empresa (Volkswagen, reembolsável): lançamento com a pessoa VW (tipo empresa) ou com categoria em
 * "Viagens (empresa)" (adiantamento de viagem, reembolso de despesas). Ele passa pela conta, mas não é da família:
 * fica fora do salário, das entradas, dos gastos e dos gráficos; o Início mostra à parte quanto entrou e saiu.
 */
export function ehEmpresa(db, l) {
  const p = obter(db, 'pessoas', l.pessoa_id);
  if (p && (p.tipo === 'empresa' || NOMES_EMPRESA.includes(p.nome))) return true;
  const c = obter(db, 'categorias', l.categoria_id);
  const pai = c && obter(db, 'categorias', c.parent_id);
  return !!c && (pai || c).nome === CATEGORIA_EMPRESA;
}

/**
 * v9: cria a "pessoa" VW (tipo empresa), se não existir, e põe nela os lançamentos/previstos/regras de
 * "Viagens (empresa)" que estão sem pessoa. Devolve os lançamentos alterados.
 */
export function empresaVW(db) {
  let vw = db.pessoas.find((p) => p.tipo === 'empresa' || NOMES_EMPRESA.includes(p.nome));
  if (!vw) vw = inserir(db, 'pessoas', { nome: 'VW', ativo: true, tipo: 'empresa' });
  else if (!vw.tipo || vw.tipo === 'pessoa') vw.tipo = 'empresa';
  const raiz = db.categorias.find((c) => !c.parent_id && c.nome === CATEGORIA_EMPRESA);
  if (!raiz) return [];
  const cats = new Set(db.categorias.filter((c) => c.id === raiz.id || c.parent_id === raiz.id).map((c) => c.id));
  const alterados = [];
  for (const l of db.lancamentos) if (cats.has(l.categoria_id) && l.pessoa_id == null) { alterados.push({ id: l.id, antes: null }); l.pessoa_id = vw.id; }
  for (const x of [...(db.previstos || []), ...db.regras]) if (cats.has(x.categoria_id) && x.pessoa_id == null) x.pessoa_id = vw.id;
  return alterados;
}

/**
 * Igreja e doações -> "Todos" (pedido do usuário em 12/12/2026): lançamentos, previstos e regras com categoria
 * dentro de "Igreja e doações" que estão no nome de Ronaldo (ou sem pessoa) passam para Todos. Categoria,
 * motivo, valores e o resto ficam iguais. Roda uma vez (versão do banco). Devolve os lançamentos alterados.
 */
export function igrejaParaTodos(db) {
  const raiz = db.categorias.find((c) => !c.parent_id && c.nome === 'Igreja e doações');
  const todos = db.pessoas.find((p) => p.nome === 'Todos');
  const ronaldo = db.pessoas.find((p) => p.nome === 'Ronaldo');
  if (!raiz || !todos) return [];
  const cats = new Set(db.categorias.filter((c) => c.id === raiz.id || c.parent_id === raiz.id).map((c) => c.id));
  const muda = (x) => cats.has(x.categoria_id) && (x.pessoa_id == null || (ronaldo && x.pessoa_id === ronaldo.id));
  const alterados = [];
  for (const l of db.lancamentos) if (muda(l)) { alterados.push({ id: l.id, antes: l.pessoa_id ?? null }); l.pessoa_id = todos.id; }
  for (const p of db.previstos || []) if (muda(p)) p.pessoa_id = todos.id;
  for (const r of db.regras) if (muda(r)) r.pessoa_id = todos.id;
  return alterados;
}

function migrarV2(db, { destinoDe, classificar }) {
  const raizes = () => db.categorias.filter((c) => c.tipo === 'entrada' && !c.parent_id);
  const antigo = raizes().find((c) => c.nome === 'Reembolso');
  if (antigo && !raizes().some((c) => c.nome === 'Estornos e reembolsos')) antigo.nome = 'Estornos e reembolsos';
  for (const [nome, subs] of Object.entries(CATEGORIAS.entrada)) {
    let pai = raizes().find((c) => c.nome === nome);
    if (!pai) pai = inserir(db, 'categorias', { nome, parent_id: null, tipo: 'entrada', ativo: true, ignorar_dashboard: false });
    for (const s of subs) {
      if (!db.categorias.some((c) => c.parent_id === pai.id && c.nome === s)) {
        inserir(db, 'categorias', { nome: s, parent_id: pai.id, tipo: 'entrada', ativo: true, ignorar_dashboard: false });
      }
    }
  }
  if (destinoDe) for (const l of db.lancamentos) l.destino = destinoDe(l.descricao, l.data, l.tipo_transacao);
  // Regra de entrada que aponta para Salário passa a valer só para o salário (não para o PIX do mesmo pagador).
  const ehSalario = (id) => { const c = obter(db, 'categorias', id); const r = c && (obter(db, 'categorias', c.parent_id) || c); return !!r && r.nome === 'Salário'; };
  for (const r of db.regras) {
    const novo = `SALARIO ${r.destino}`;
    if (r.tipo === 'entrada' && !r.destino.startsWith('SALARIO ') && ehSalario(r.categoria_id)
      && !db.regras.some((x) => x.destino === novo && x.tipo === 'entrada')) r.destino = novo;
  }
  if (classificar) {
    for (const l of db.lancamentos) if (l.tipo === 'entrada' && !l.categoria_id && !l.classificado_por) classificar(db, l);
  }
  db.versao = 2;
}

/**
 * v6 (app novo): tipo das pessoas e a empresa VW; responsável separado do beneficiário (a "pessoa" já escolhida
 * nos lançamentos e regras continua em `pessoa_id` e passa a significar BENEFICIÁRIO; o responsável começa vazio);
 * tabela `historico` de correções.
 */
function migrarV6(db) {
  for (const p of db.pessoas) if (!p.tipo) p.tipo = tipoPessoaPadrao(p.nome);
  for (const nome of EMPRESAS) {
    if (!db.pessoas.some((p) => p.nome === nome)) inserir(db, 'pessoas', { nome, ativo: true, tipo: 'empresa' });
  }
  for (const l of db.lancamentos) if (!('responsavel_id' in l)) l.responsavel_id = null;
  for (const r of db.regras) if (!('responsavel_id' in r)) r.responsavel_id = null;
  if (!db.historico) db.historico = [];
}

/**
 * Situação da identificação: pendente (falta categoria ou "para quem"), confirmado (você ou uma regra sua),
 * revisado (você corrigiu algo que já estava identificado). "Sugerido" é calculado à parte (sugestoes.js).
 */
export function statusIdentificacao(db, l) {
  if (estaPendente(db, l)) return 'pendente';
  return l.revisado ? 'revisado' : 'confirmado';
}
