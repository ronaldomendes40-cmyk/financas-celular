// Modelo de dados em memória (o cofre persiste tudo criptografado).
// Dinheiro sempre em centavos inteiros e positivos; o sentido fica em `tipo`.

export const PESSOAS = ['Sarah', 'Ronaldo', 'Lucas', 'Isabela', 'Todos'];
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
  entrada: { 'Salário': [], 'Renda extra': [], Reembolso: [], Rendimentos: [], 'Outras entradas': [] },
};

// Padrões (sobre "TIPO DESCRIÇÃO" normalizado) de movimentação entre contas próprias /
// pagamento de fatura: viram Transferência, para não contar o mesmo gasto duas vezes.
export const PADROES_TRANSFERENCIA = [
  /\bFATURA\b/, /\bPAGAMENTO RECEBIDO\b/, /\bPAGTO FATURA\b/, /\bITAU (VISA|MASTER|MC)\b/, /\bRESGATE\b/, /\bAPLICACAO\b/,
];

const TABELAS = ['pessoas', 'categorias', 'contas', 'lancamentos', 'regras', 'lotes', 'importacoes'];

export function novoBanco() {
  const db = { versao: 1, seq: {} };
  for (const t of TABELAS) db[t] = [];
  for (const nome of PESSOAS) inserir(db, 'pessoas', { nome, ativo: true });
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

/** Pendente = sem categoria, ou sem pessoa (exceto transferência, que não tem dono). */
export function estaPendente(db, l) {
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
  return {
    id: l.id, data: l.data, valor_centavos: l.valor_centavos, tipo: l.tipo, descricao: l.descricao,
    tipo_transacao: l.tipo_transacao, categoria_id: l.categoria_id, categoria: nomeCategoria(db, l.categoria_id),
    pessoa_id: l.pessoa_id, pessoa: pessoa ? pessoa.nome : null, motivo: l.motivo,
    conta_id: l.conta_id, conta: conta ? conta.apelido : null, origem: l.origem,
    classificado_por: l.classificado_por, pendente: estaPendente(db, l),
  };
}
