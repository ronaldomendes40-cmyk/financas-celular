// Exportar os dados em planilhas CSV (espelha app/exportar.py).
//
// Um arquivo por assunto, no jeito do Excel em português: separador ";", vírgula nos centavos, datas
// dd/mm/aaaa, UTF-8 com BOM (acentos certos no Excel). Diferente do backup, NÃO é criptografado.
import { obter, statusIdentificacao, tipoPessoaPadrao } from './dados.js';
import { previstosRealizados } from './previsao.js';

const BOM = '﻿';
const dataBr = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
/** Centavos -> "1.234,56" sem separador de milhar (o Excel lê como número): "-1234,56". */
export function valorBr(c) {
  const neg = c < 0;
  const a = Math.abs(c);
  return `${neg ? '-' : ''}${Math.floor(a / 100)},${String(a % 100).padStart(2, '0')}`;
}
const simNao = (b) => (b ? 'Sim' : 'Não');
const SITUACAO = { pendente: 'Pendente', confirmado: 'Confirmado', revisado: 'Revisado' };
const TIPO_PESSOA = { pessoa: 'Pessoa', todos: 'Todos (compartilhado)', empresa: 'Empresa' };
const TIPO = { entrada: 'Entrada', saida: 'Saída', ambos: 'Ambos', conta: 'Conta corrente', cartao: 'Cartão de crédito' };
const ORIGEM = {
  manual: 'Digitado', ofx: 'OFX', csv: 'CSV', pdf: 'PDF', parcela: 'Parcela criada pelo app',
  extrato: 'Extrato', saldo_dia: 'Extrato (saldo do dia)',
};

/** Campo de texto: entre aspas quando precisa; texto que começa com = + - @ ganha ' (não vira fórmula). */
function campo(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const numero = (c) => valorBr(c); // números não levam a proteção acima (o sinal de menos é de verdade)

function tabela(cabecalho, linhas) {
  return BOM + [cabecalho.map(campo).join(';'), ...linhas.map((l) => l.join(';'))].join('\r\n') + '\r\n';
}

function catSub(db, id) {
  const c = obter(db, 'categorias', id);
  if (!c) return ['', ''];
  const pai = obter(db, 'categorias', c.parent_id);
  return pai ? [pai.nome, c.nome] : [c.nome, ''];
}
const nome = (db, t, id, k) => (obter(db, t, id) || {})[k] || '';
const porDataId = (a, b) => a.data.localeCompare(b.data) || a.id - b.id;

/** Lista de { nome, conteudo } com todos os dados. */
export function exportarCsv(db, { pendente }) {
  const cat = (id) => catSub(db, id).map(campo);
  const lanc = [...db.lancamentos].sort(porDataId).map((l) => [
    dataBr(l.data), campo(TIPO[l.tipo]), numero(l.tipo === 'saida' ? -l.valor_centavos : l.valor_centavos),
    campo(l.descricao), campo(l.tipo_transacao), ...cat(l.categoria_id), campo(nome(db, 'pessoas', l.pessoa_id, 'nome')),
    campo(nome(db, 'pessoas', l.responsavel_id, 'nome')), campo(l.motivo), campo(nome(db, 'contas', l.conta_id, 'apelido')),
    campo(ORIGEM[l.origem] || l.origem), simNao(pendente(l)), campo(SITUACAO[statusIdentificacao(db, l)]),
  ]);
  const realizados = previstosRealizados(db);
  const prev = [...db.previstos].sort(porDataId).map((p) => [
    dataBr(p.data), campo(TIPO[p.tipo]), numero(p.tipo === 'saida' ? -p.valor_centavos : p.valor_centavos),
    campo(p.descricao), ...cat(p.categoria_id), campo(nome(db, 'pessoas', p.pessoa_id, 'nome')), campo(p.motivo),
    campo(nome(db, 'contas', p.conta_id, 'apelido')), campo(ORIGEM[p.origem] || p.origem),
    simNao(realizados.has(p.id)),
  ]);
  const saldos = [...db.saldos].sort((a, b) => a.data.localeCompare(b.data) || a.conta_id - b.conta_id || a.id - b.id).map((s) => [
    dataBr(s.data), campo(nome(db, 'contas', s.conta_id, 'apelido')), numero(s.valor_centavos), campo(ORIGEM[s.origem] || s.origem),
  ]);
  const pais = db.categorias.filter((c) => !c.parent_id).sort((a, b) => a.id - b.id);
  const cats = pais.flatMap((p) => [p, ...db.categorias.filter((c) => c.parent_id === p.id).sort((a, b) => a.id - b.id)])
    .map((c) => [...cat(c.id), campo(TIPO[c.tipo] || c.tipo), simNao(c.ativo)]);
  const regras = [...db.regras].sort((a, b) => a.destino.localeCompare(b.destino) || a.id - b.id).map((r) => [
    campo(r.destino), campo(TIPO[r.tipo]), ...cat(r.categoria_id), campo(nome(db, 'pessoas', r.pessoa_id, 'nome')),
    campo(nome(db, 'pessoas', r.responsavel_id, 'nome')), campo(r.motivo),
  ]);
  return [
    { nome: 'lancamentos.csv', conteudo: tabela(['Data', 'Tipo', 'Valor (R$)', 'Descrição', 'Tipo de transação', 'Categoria',
      'Subcategoria', 'Para quem', 'Quem comprou', 'Motivo', 'Conta', 'Origem', 'Pendente', 'Situação'], lanc) },
    { nome: 'previstos.csv', conteudo: tabela(['Data', 'Tipo', 'Valor (R$)', 'Descrição', 'Categoria', 'Subcategoria',
      'Para quem', 'Motivo', 'Conta', 'Origem', 'Já aconteceu'], prev) },
    { nome: 'saldos.csv', conteudo: tabela(['Data', 'Conta', 'Saldo (R$)', 'Origem'], saldos) },
    { nome: 'categorias.csv', conteudo: tabela(['Categoria', 'Subcategoria', 'Tipo', 'Ativa'], cats) },
    { nome: 'pessoas.csv', conteudo: tabela(['Nome', 'Tipo', 'Ativa'], [...db.pessoas].sort((a, b) => a.id - b.id)
      .map((p) => [campo(p.nome), campo(TIPO_PESSOA[p.tipo || tipoPessoaPadrao(p.nome)]), simNao(p.ativo)])) },
    { nome: 'contas.csv', conteudo: tabela(['Conta', 'Tipo', 'Ativa'], [...db.contas].sort((a, b) => a.id - b.id).map((c) => [campo(c.apelido), campo(TIPO[c.tipo]), simNao(c.ativo)])) },
    { nome: 'regras.csv', conteudo: tabela(['Quando a descrição for', 'Tipo', 'Categoria', 'Subcategoria', 'Para quem', 'Quem comprou', 'Motivo'], regras) },
  ];
}
