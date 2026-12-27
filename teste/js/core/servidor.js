// "API" local: as telas chamam os mesmos caminhos (/api/...) da versão com servidor, mas
// quem responde é este módulo, dentro do aparelho. Toda alteração é gravada criptografada.
import { categoriaTransferencia, estaPendente, inserir, lancamentoOut, nomeCategoria, obter, remover } from './dados.js';
import { destino, destinoLancamento } from './destino.js';
import { comparar, retrato } from './conferencia.js';
import { exportarCsv } from './exportar.js';
import { faturas } from './faturas.js';
import { MAX_MESES_FUTUROS } from './futuro.js';
import { importar } from './importar.js';
import { BASES, composicao, linhaDoTempo } from './linhadotempo.js';
import { mascarar } from './masking.js';
import { propagarClassificacao, somaMesesData } from './parcelas.js';
import { detalhe, intervaloMes, resumo } from './painel.js';
import { ehSalario, PADRAO_FATURA, previsao, previstosRealizados } from './previsao.js';
import { encerrar, mudarExcecao, mudarSeguintes, ocorrencia, realizados, sugestoesDeRecorrencia } from './recorrencias.js';
import * as regras from './regras.js';
import { indiceHistorico, motivosUsados, sugerir, sugestaoOut } from './sugestoes.js';
import { Cofre, CONFIG, ErroCofre } from './cofre.js';
import { agoraIso, ErroImportacao, normalizar, semH } from './util.js';

export const INATIVIDADE_MIN = 10;

export class ErroHttp extends Error {
  constructor(status, corpo) {
    super(corpo.detail);
    this.status = status;
    this.corpo = corpo;
  }
}
const erro = (status, detail, extra = {}) => new ErroHttp(status, { detail, ...extra });
const MAX_REPETIR = 36; // previsto que se repete todo mês: até 3 anos

// ---- validação simples -------------------------------------------------------------
function texto(v, nome, { min = 1, max = 300, opcional = false } = {}) {
  if (v === null || v === undefined || v === '') {
    if (opcional) return null;
    throw erro(422, `${nome}: obrigatório.`);
  }
  const s = String(v).trim();
  if (s.length < min || s.length > max) throw erro(422, `${nome}: tamanho inválido.`);
  return s;
}
function inteiroPositivo(v, nome) {
  if (!Number.isInteger(v) || v <= 0 || v >= 1e12) throw erro(422, `${nome}: valor inválido.`);
  return v;
}
function umDe(v, opcoes, nome) {
  if (!opcoes.includes(v)) throw erro(422, `${nome}: valor inválido.`);
  return v;
}
function dataIso(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || Number.isNaN(Date.parse(v))) throw erro(422, 'Data inválida.');
  return v;
}
function refId(db, tabela, id, nome) {
  if (id === null || id === undefined || id === '') return null;
  if (!obter(db, tabela, id)) throw erro(422, `${nome} inexistente.`);
  return Number(id);
}
function pegar(db, tabela, id) {
  const o = obter(db, tabela, id);
  if (!o) throw erro(404, 'Não encontrado.');
  return o;
}
function nomeUnico(db, tabela, campo, valor, excetoId = null) {
  if (db[tabela].some((x) => x[campo] === valor && x.id !== excetoId)) throw erro(409, 'Já existe um cadastro com esse nome.');
}

// ---- rotas -------------------------------------------------------------------------
export function criarServidor(cofre, { getDocument, ocr = null } = {}) {
  const rotas = [];
  const rota = (metodo, padrao, fn, { publica = false, altera = metodo !== 'GET' } = {}) => {
    const re = new RegExp(`^${padrao.replace(/:(\w+)/g, '(?<$1>\\d+)')}$`);
    rotas.push({ metodo, re, fn, publica, altera });
  };

  // ---- autenticação (cofre) ----
  rota('GET', '/api/auth/status', async () => {
    const e = await cofre.estado();
    return { configurado: e.configurado, autenticado: e.desbloqueado, bloqueado_ate: e.bloqueado_ate,
      inatividade_min: INATIVIDADE_MIN, pin_min: CONFIG.PIN_MIN };
  }, { publica: true, altera: false });
  rota('POST', '/api/auth/configurar', async ({ json }) => ({ codigo_recuperacao: await cofre.configurar(json.pin) }), { publica: true, altera: false });
  rota('POST', '/api/auth/login', async ({ json }) => { await cofre.desbloquear(json.pin); return { ok: true }; }, { publica: true, altera: false });
  rota('POST', '/api/auth/logout', async () => { cofre.trancar(); return { ok: true }; }, { publica: true, altera: false });
  rota('POST', '/api/auth/recuperar', async ({ json }) => ({ codigo_recuperacao: await cofre.recuperar(json.codigo, json.novo_pin) }), { publica: true, altera: false });
  rota('POST', '/api/auth/alterar-pin', async ({ json }) => ({ codigo_recuperacao: await cofre.alterarPin(json.pin_atual, json.novo_pin) }), { altera: false });

  // ---- backup ----
  rota('GET', '/api/backup', async () => cofre.exportar(), { altera: false });
  // planilhas CSV (não criptografadas), para abrir no Excel/Google Planilhas
  rota('GET', '/api/exportar/csv', ({ db }) => ({ arquivos: exportarCsv(db, { pendente: (l) => estaPendente(db, l) }) }), { altera: false });
  rota('POST', '/api/backup/restaurar', async ({ json }) => { await cofre.restaurarDados(json.backup, json.segredo); return { ok: true }; }, { altera: false });
  rota('POST', '/api/backup/restaurar-novo', async ({ json }) => { await cofre.restaurarNoAparelhoNovo(json.backup, json.segredo); return { ok: true }; }, { publica: true, altera: false });
  // ---- conferência dos dados (só leitura; ver conferencia.js) ----
  rota('GET', '/api/conferencia', ({ db }) => retrato(db, hojeLocal()), { altera: false });
  rota('POST', '/api/conferencia/comparar', async ({ db, json }) => comparar(await Cofre.lerBackup(json.backup, json.segredo), db), { altera: false });

  // Pública: quem perdeu PIN e código precisa poder recomeçar (limpar o navegador teria o mesmo efeito).
  rota('POST', '/api/apagar-tudo', async () => { await cofre.apagarTudo(); return { ok: true }; }, { publica: true, altera: false });

  // ---- pessoas ----
  const pessoaOut = (p) => ({ id: p.id, nome: p.nome, ativo: p.ativo });
  rota('GET', '/api/pessoas', ({ db }) => db.pessoas.map(pessoaOut));
  rota('POST', '/api/pessoas', ({ db, json }) => {
    const nome = texto(json.nome, 'Nome', { max: 60 });
    nomeUnico(db, 'pessoas', 'nome', nome);
    return pessoaOut(inserir(db, 'pessoas', { nome, ativo: true }));
  });
  rota('PATCH', '/api/pessoas/:id', ({ db, json, p }) => {
    const pe = pegar(db, 'pessoas', p.id);
    if ('nome' in json) { const nome = texto(json.nome, 'Nome', { max: 60 }); nomeUnico(db, 'pessoas', 'nome', nome, pe.id); pe.nome = nome; }
    if ('ativo' in json) pe.ativo = !!json.ativo;
    return pessoaOut(pe);
  });

  // ---- categorias ----
  const catOut = (c) => ({ id: c.id, nome: c.nome, parent_id: c.parent_id, tipo: c.tipo, ativo: c.ativo, ignorar_dashboard: c.ignorar_dashboard });
  rota('GET', '/api/categorias', ({ db }) => [...db.categorias].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map(catOut));
  rota('POST', '/api/categorias', ({ db, json }) => {
    const nome = texto(json.nome, 'Nome', { max: 80 });
    let tipo = umDe(json.tipo || 'saida', ['saida', 'entrada', 'ambos'], 'Tipo');
    let parent = null;
    if (json.parent_id) {
      const pai = pegar(db, 'categorias', json.parent_id);
      if (pai.parent_id) throw erro(422, 'Só existem dois níveis: categoria e subcategoria.');
      parent = pai.id;
      tipo = pai.tipo;
    }
    return catOut(inserir(db, 'categorias', { nome, parent_id: parent, tipo, ativo: true, ignorar_dashboard: false }));
  });
  rota('PATCH', '/api/categorias/:id', ({ db, json, p }) => {
    const c = pegar(db, 'categorias', p.id);
    if ('nome' in json) c.nome = texto(json.nome, 'Nome', { max: 80 });
    if ('ativo' in json) c.ativo = !!json.ativo;
    return catOut(c);
  });

  // ---- contas ----
  const contaOut = (c) => ({ id: c.id, apelido: c.apelido, tipo: c.tipo, ativo: c.ativo, tem_mapeamento_csv: !!c.csv_mapeamento });
  rota('GET', '/api/contas', ({ db }) => [...db.contas].sort((a, b) => a.apelido.localeCompare(b.apelido, 'pt-BR')).map(contaOut));
  rota('POST', '/api/contas', ({ db, json }) => {
    const apelido = texto(json.apelido, 'Apelido', { max: 60 });
    nomeUnico(db, 'contas', 'apelido', apelido);
    return contaOut(inserir(db, 'contas', { apelido, tipo: umDe(json.tipo || 'conta', ['conta', 'cartao'], 'Tipo'), ativo: true, csv_mapeamento: null }));
  });
  rota('PATCH', '/api/contas/:id', ({ db, json, p }) => {
    const c = pegar(db, 'contas', p.id);
    if ('apelido' in json) { const a = texto(json.apelido, 'Apelido', { max: 60 }); nomeUnico(db, 'contas', 'apelido', a, c.id); c.apelido = a; }
    if ('ativo' in json) c.ativo = !!json.ativo;
    return contaOut(c);
  });

  // ---- lançamentos ----
  rota('GET', '/api/lancamentos', ({ db, params }) => {
    let itens = db.lancamentos;
    if (params.mes) { intervaloMes(params.mes); itens = itens.filter((l) => l.data.slice(0, 7) === params.mes); }
    if (params.pendentes === 'true') itens = itens.filter((l) => estaPendente(db, l));
    if (params.busca) {
      // sem ligar para acentos, maiúsculas nem a letra H (NATHALIA acha NATALIA)
      const termo = semH(params.busca);
      itens = itens.filter((l) => semH(l.destino).includes(termo) || semH(l.descricao).includes(termo));
    }
    if (params.categoria_id) {
      const cid = Number(params.categoria_id);
      itens = itens.filter((l) => l.categoria_id === cid || (obter(db, 'categorias', l.categoria_id) || {}).parent_id === cid);
    }
    if (params.pessoa_id) itens = itens.filter((l) => l.pessoa_id === Number(params.pessoa_id));
    // pendente que se repete: sugestão pelo histórico (só aparece; vale quando você confirma)
    let indice = null;
    return [...itens].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id).slice(0, 2000).map((l) => {
      const out = lancamentoOut(db, l);
      if (out.pendente) out.sugestao = sugestaoOut(db, sugerir(db, l, indice ||= indiceHistorico(db)));
      return out;
    });
  });
  // Confirma as sugestões do histórico dos lançamentos escolhidos (você conferiu na lista). Vira classificação sua
  // (e regra para as próximas importações), como se tivesse salvo um por um.
  rota('POST', '/api/lancamentos/confirmar-sugestoes', ({ db, json }) => {
    const ids = Array.isArray(json.ids) ? json.ids.map(Number) : [];
    const indice = indiceHistorico(db);
    let confirmados = 0, parcelas = 0;
    for (const id of ids) {
      const l = obter(db, 'lancamentos', id);
      const sug = l && sugerir(db, l, indice);
      if (!sug) continue;
      Object.assign(l, { categoria_id: sug.categoria_id, pessoa_id: sug.pessoa_id, classificado_por: 'manual' });
      regras.salvarRegraDe(db, l, { manterMotivo: true });
      parcelas += propagarClassificacao(db, l, { manterMotivo: true });
      confirmados++;
    }
    return { confirmados, parcelas };
  });
  // Campo Motivo: motivos já usados que contêm o texto digitado (só sugestão)
  rota('GET', '/api/motivos', ({ db, params }) => motivosUsados(db, params.texto || '', { descricao: params.descricao || '', tipo: params.tipo || null }));
  rota('GET', '/api/lancamentos/pendentes/total', ({ db }) => ({ total: db.lancamentos.filter((l) => estaPendente(db, l)).length }));
  rota('POST', '/api/lancamentos', ({ db, json }) => {
    const desc = mascarar(texto(json.descricao, 'Descrição'));
    const data = dataIso(json.data);
    const categoria_id = refId(db, 'categorias', json.categoria_id, 'Categoria');
    const pessoa_id = refId(db, 'pessoas', json.pessoa_id, 'Pessoa');
    const l = inserir(db, 'lancamentos', {
      data, valor_centavos: inteiroPositivo(json.valor_centavos, 'Valor'), tipo: umDe(json.tipo, ['entrada', 'saida'], 'Tipo'),
      descricao: desc, tipo_transacao: null, destino: destino(desc, data), categoria_id, pessoa_id,
      motivo: mascarar(texto(json.motivo, 'Motivo', { opcional: true })), conta_id: refId(db, 'contas', json.conta_id, 'Conta'),
      origem: 'manual', fitid: null, chave_dedup: null, importacao_id: null,
      classificado_por: categoria_id || pessoa_id ? 'manual' : null, criado_em: agoraIso(),
    });
    regras.salvarRegraDe(db, l);
    return lancamentoOut(db, l);
  });
  rota('PATCH', '/api/lancamentos/:id', ({ db, json, p }) => {
    const l = pegar(db, 'lancamentos', p.id);
    const conteudo = ['data', 'valor_centavos', 'tipo', 'descricao'].filter((k) => k in json && json[k] !== null && json[k] !== undefined);
    if (conteudo.length && l.origem !== 'manual') throw erro(422, 'Lançamentos importados não podem ter data/valor/descrição alterados.');
    if (conteudo.includes('data')) l.data = dataIso(json.data);
    if (conteudo.includes('valor_centavos')) l.valor_centavos = inteiroPositivo(json.valor_centavos, 'Valor');
    if (conteudo.includes('tipo')) l.tipo = umDe(json.tipo, ['entrada', 'saida'], 'Tipo');
    if (conteudo.includes('descricao')) l.descricao = mascarar(texto(json.descricao, 'Descrição'));
    if (conteudo.length) l.destino = destinoLancamento(l.descricao, l.data, l.tipo_transacao);
    let regra = null, parcelas = 0;
    const eraPendente = estaPendente(db, l);
    if (['categoria_id', 'pessoa_id', 'motivo'].some((k) => k in json)) {
      if ('categoria_id' in json) l.categoria_id = refId(db, 'categorias', json.categoria_id, 'Categoria');
      if ('pessoa_id' in json) l.pessoa_id = refId(db, 'pessoas', json.pessoa_id, 'Pessoa');
      if ('motivo' in json) l.motivo = mascarar(texto(json.motivo, 'Motivo', { opcional: true }));
      l.classificado_por = l.categoria_id || l.pessoa_id ? 'manual' : null;
      // pendente salvo sem motivo não apaga motivos que já existiam; num já classificado, apagar é escolha sua
      regra = regras.salvarRegraDe(db, l, { manterMotivo: eraPendente });
      parcelas = propagarClassificacao(db, l, { manterMotivo: eraPendente });
    }
    return {
      lancamento: lancamentoOut(db, l), regra_id: regra ? regra.id : null, parcelas,
      similares: regra ? regras.candidatos(db, regra, l.id).length : 0,
    };
  });
  rota('DELETE', '/api/lancamentos/:id', ({ db, p }) => {
    pegar(db, 'lancamentos', p.id);
    remover(db, 'lancamentos', p.id);
    return { ok: true };
  });

  // ---- regras ----
  rota('GET', '/api/regras', ({ db }) => [...db.regras].sort((a, b) => a.destino.localeCompare(b.destino)).map((r) => ({
    id: r.id, destino: r.destino, tipo: r.tipo, categoria: nomeCategoria(db, r.categoria_id),
    pessoa: (obter(db, 'pessoas', r.pessoa_id) || {}).nome || null, motivo: r.motivo,
  })));
  rota('DELETE', '/api/regras/:id', ({ db, p }) => { pegar(db, 'regras', p.id); remover(db, 'regras', p.id); return { ok: true }; });
  rota('GET', '/api/regras/previa', ({ db, params }) => {
    const [l, r] = regras.regraDoLancamento(db, Number(params.lancamento_id));
    const depois = { categoria: nomeCategoria(db, r.categoria_id), pessoa: (obter(db, 'pessoas', r.pessoa_id) || {}).nome || null, motivo: r.motivo };
    return {
      regra: { id: r.id, destino: r.destino, ...depois },
      itens: regras.candidatos(db, r, l.id).map((x) => ({ ...lancamentoOut(db, x), depois })),
    };
  });
  rota('POST', '/api/regras/aplicar', ({ db, json }) => {
    const lote = regras.aplicar(db, Number(json.lancamento_id), json.ids || null);
    return { lote_id: lote.id, alterados: lote.itens.length };
  });
  rota('GET', '/api/regras/lotes', ({ db }) => db.lotes.filter((l) => !l.desfeito).slice(-20).reverse()
    .map((l) => ({ id: l.id, criado_em: l.criado_em, destino: l.destino, alterados: l.itens.length })));
  rota('POST', '/api/regras/desfazer/:id', ({ db, p }) => regras.desfazer(db, Number(p.id)));

  // ---- importação ----
  rota('POST', '/api/importar', async ({ db, form }) => {
    if (!form.bytes || !form.bytes.length) throw erro(422, 'Arquivo vazio.');
    if (form.bytes.length > 10 * 1024 * 1024) throw erro(413, 'Arquivo muito grande (máx. 10 MB).');
    const mapa = form.mapeamento ? JSON.parse(form.mapeamento) : null;
    const gd = getDocument ? await getDocument() : null;
    return importar(db, form.bytes, form.nome, Number(form.conta_id), mapa, gd, { ocr });
  });
  // Desfazer uma importação: apaga os lançamentos que ela criou (os já existentes não foram tocados por ela).
  rota('DELETE', '/api/importacoes/:id', ({ db, p }) => {
    const imp = pegar(db, 'importacoes', p.id);
    const ids = new Set(db.lancamentos.filter((l) => l.importacao_id === imp.id).map((l) => l.id));
    db.lancamentos = db.lancamentos.filter((l) => !ids.has(l.id));
    db.saldos = db.saldos.filter((x) => x.importacao_id !== imp.id);
    db.previstos = db.previstos.filter((x) => x.importacao_id !== imp.id);
    remover(db, 'importacoes', imp.id);
    return { removidos: ids.size };
  });
  rota('GET', '/api/importacoes', ({ db }) => db.importacoes.slice(-50).reverse().map((i) => ({
    id: i.id, criado_em: i.criado_em, formato: i.formato, conta: (obter(db, 'contas', i.conta_id) || {}).apelido,
    lidos: i.lidos, existentes: i.existentes, novos: i.novos,
  })));

  // ---- dashboard ----
  rota('GET', '/api/dashboard', ({ db, params }) => resumo(db, params.mes));
  rota('GET', '/api/dashboard/detalhe', ({ db, params }) => detalhe(db, params.mes, {
    categoria_id: params.categoria_id ?? null, pessoa_id: params.pessoa_id ?? null, dia: params.dia ?? null, tipo: params.tipo ?? 'saida',
    empresa: params.empresa ?? false,
  }));

  // ---- previsão: saldo da conta, previstos e salário estimado ----
  const hojeLocal = () => {
    const d = new Date(CONFIG.agora());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const previstoOut = (db, x, hoje, realizados) => {
    const real = realizados.get(x.id);
    return {
      id: x.id, data: x.data, valor_centavos: x.valor_centavos, tipo: x.tipo, descricao: x.descricao, salario: !!x.salario,
      conta_id: x.conta_id, conta: (obter(db, 'contas', x.conta_id) || {}).apelido || null, origem: x.origem, passado: x.data < hoje,
      categoria_id: x.categoria_id ?? null, categoria: nomeCategoria(db, x.categoria_id),
      pessoa_id: x.pessoa_id ?? null, pessoa: (obter(db, 'pessoas', x.pessoa_id) || {}).nome || null,
      motivo: x.motivo ?? null, serie: x.serie ?? null,
      realizado: !!real, realizado_em: real ? real.data : null, vinculado: !!(real && x.lancamento_id === real.id),
    };
  };
  const dadosPrevisto = (db, json, x = {}) => {
    const descricao = mascarar(texto(json.descricao ?? x.descricao, 'Descrição'));
    const tipo = umDe(json.tipo ?? x.tipo, ['entrada', 'saida'], 'Tipo');
    const motivo = 'motivo' in json ? texto(json.motivo, 'Motivo', { opcional: true }) : (x.motivo ?? null);
    return {
      data: dataIso(json.data ?? x.data), valor_centavos: inteiroPositivo(json.valor_centavos ?? x.valor_centavos, 'Valor'),
      tipo, descricao, salario: tipo === 'entrada' && ehSalario(null, descricao),
      conta_id: refId(db, 'contas', 'conta_id' in json ? json.conta_id : x.conta_id, 'Conta'),
      categoria_id: refId(db, 'categorias', 'categoria_id' in json ? json.categoria_id : x.categoria_id, 'Categoria'),
      pessoa_id: refId(db, 'pessoas', 'pessoa_id' in json ? json.pessoa_id : x.pessoa_id, 'Pessoa'),
      motivo: motivo ? mascarar(motivo) : null,
    };
  };
  const umPrevisto = (db, x) => previstoOut(db, x, hojeLocal(), previstosRealizados(db));
  rota('GET', '/api/previsao', ({ db }) => previsao(db, hojeLocal()));
  // ---- contas que se repetem (Etapa 4B; ver recorrencias.js) ----
  const mesValido = (m) => { intervaloMes(m); return m; };
  const recorrenciaOut = (db, r) => ({
    ...r, categoria: nomeCategoria(db, r.categoria_id), pessoa: (obter(db, 'pessoas', r.pessoa_id) || {}).nome || null,
    conta: (obter(db, 'contas', r.conta_id) || {}).apelido || null, encerrada: !!r.fim && r.fim < hojeLocal().slice(0, 7),
  });
  const dadosRecorrencia = (db, json, r = {}) => {
    const substitui = !!(json.substitui_media ?? r.substitui_media);
    const de = (k) => (k in json ? json[k] : r[k]);
    const valor = de('valor_centavos');
    const dia = de('dia');
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) throw erro(422, 'Dia: use um número de 1 a 31.');
    const motivo = texto(de('motivo'), 'Motivo', { opcional: true });
    const x = {
      descricao: mascarar(texto(de('descricao'), 'Descrição')), tipo: umDe(de('tipo'), ['entrada', 'saida'], 'Tipo'),
      // no lugar da média pode ser zero ("não quero estimar este gasto")
      valor_centavos: substitui && valor === 0 ? 0 : inteiroPositivo(valor, 'Valor'), dia,
      conta_id: refId(db, 'contas', de('conta_id'), 'Conta'), categoria_id: refId(db, 'categorias', de('categoria_id'), 'Categoria'),
      pessoa_id: refId(db, 'pessoas', de('pessoa_id'), 'Pessoa'), motivo: motivo ? mascarar(motivo) : null, substitui_media: substitui,
    };
    if (substitui && (x.tipo !== 'saida' || !x.categoria_id)) throw erro(422, 'Para usar no lugar da média, escolha a categoria do gasto.');
    const c = obter(db, 'categorias', x.categoria_id);
    if ((!c || c.ignorar_dashboard) && PADRAO_FATURA.test(normalizar(x.descricao))) throw erro(422, 'O pagamento da fatura já é calculado pelas compras do cartão. Para informar o valor da fatura, use Previsão › Informar fatura.');
    return x;
  };
  rota('GET', '/api/recorrencias', ({ db }) => db.recorrencias.map((r) => recorrenciaOut(db, r)));
  rota('GET', '/api/recorrencias/sugestoes', ({ db }) => sugestoesDeRecorrencia(db, hojeLocal()).map((s) => ({
    ...s, categoria: nomeCategoria(db, s.categoria_id), pessoa: (obter(db, 'pessoas', s.pessoa_id) || {}).nome || null, conta: (obter(db, 'contas', s.conta_id) || {}).apelido || null,
  })));
  rota('POST', '/api/recorrencias', ({ db, json }) => {
    const x = dadosRecorrencia(db, json);
    const inicio = mesValido(json.inicio || hojeLocal().slice(0, 7));
    const fim = json.fim ? mesValido(json.fim) : null;
    if (fim && fim < inicio) throw erro(422, 'O último mês não pode ser antes do primeiro.');
    if (x.substitui_media && db.recorrencias.some((r) => r.substitui_media && r.categoria_id === x.categoria_id && r.pessoa_id === x.pessoa_id && (!r.fim || r.fim >= inicio) && (!fim || r.inicio <= fim))) {
      throw erro(409, 'Já existe um valor definido para este gasto. Altere o que já existe em Mais › Contas que se repetem.');
    }
    return recorrenciaOut(db, inserir(db, 'recorrencias', { ...x, inicio, fim, excecoes: {}, anterior_id: null, criado_em: agoraIso() }));
  });
  // alcance: "mes" (só valor e data daquele mês) ou "seguintes" (dele em diante; o passado fica como era)
  rota('PATCH', '/api/recorrencias/:id', ({ db, json, p }) => {
    const r = pegar(db, 'recorrencias', p.id);
    const mes = mesValido(json.mes);
    if (umDe(json.alcance, ['mes', 'seguintes'], 'Alcance') === 'mes') {
      if (!ocorrencia(r, mes)) throw erro(422, 'Esta conta não tem ocorrência nesse mês.');
      const data = json.data ? dataIso(json.data) : null;
      if (data && data.slice(0, 7) !== mes) throw erro(422, 'Para mudar só este mês, a data precisa ser do mesmo mês.');
      mudarExcecao(r, mes, { valor_centavos: json.valor_centavos === undefined ? undefined : r.substitui_media && json.valor_centavos === 0 ? 0 : inteiroPositivo(json.valor_centavos, 'Valor'), data });
      return recorrenciaOut(db, r);
    }
    const x = dadosRecorrencia(db, json, r);
    if ('fim' in json) { x.fim = json.fim ? mesValido(json.fim) : null; if (x.fim && x.fim < mes) throw erro(422, 'O último mês não pode ser antes deste.'); }
    if (mes < r.inicio || (r.fim && mes > r.fim)) throw erro(422, 'Esta conta não vale nesse mês.');
    return recorrenciaOut(db, mudarSeguintes(db, r, mes, x));
  });
  rota('POST', '/api/recorrencias/:id/pular', ({ db, json, p }) => {
    const r = pegar(db, 'recorrencias', p.id);
    mudarExcecao(r, mesValido(json.mes), { pular: json.pular !== false });
    return recorrenciaOut(db, r);
  });
  rota('POST', '/api/recorrencias/:id/encerrar', ({ db, json, p }) => { encerrar(db, pegar(db, 'recorrencias', p.id), mesValido(json.mes)); return { ok: true }; });

  // "Já aconteceu": liga o previsto a um lançamento que existe ou cria um (só para o que não vem no extrato)
  const ligado = (db, id) => db.previstos.some((x) => x.lancamento_id === id)
    || db.recorrencias.some((r) => Object.values(r.excecoes || {}).some((e) => e.lancamento_id === id));
  const lancamentoDoPrevisto = (db, x, json) => {
    if (json.lancamento_id === null) return null; // desfaz o vínculo
    if (json.lancamento_id) {
      const l = pegar(db, 'lancamentos', json.lancamento_id);
      if (l.tipo !== x.tipo) throw erro(422, 'Entrada não pode ser ligada a saída.');
      if (l.data > hojeLocal()) throw erro(422, 'Esse lançamento ainda não aconteceu.');
      if (ligado(db, l.id)) throw erro(409, 'Esse lançamento já está ligado a outro previsto.');
      return l.id;
    }
    const data = dataIso(json.data || x.data);
    if (data > hojeLocal()) throw erro(422, 'A data não pode ser no futuro.');
    return inserir(db, 'lancamentos', {
      data, valor_centavos: inteiroPositivo(json.valor_centavos ?? x.valor_centavos, 'Valor'), tipo: x.tipo, descricao: x.descricao, tipo_transacao: null,
      destino: destinoLancamento(x.descricao, data, null), categoria_id: x.categoria_id ?? null, pessoa_id: x.pessoa_id ?? null, motivo: x.motivo ?? null,
      conta_id: x.conta_id ?? null, origem: 'manual', fitid: null, chave_dedup: null, importacao_id: null,
      classificado_por: x.categoria_id || x.pessoa_id ? 'manual' : null, criado_em: agoraIso(),
    }).id;
  };
  rota('POST', '/api/previstos/:id/realizar', ({ db, json, p }) => {
    const x = pegar(db, 'previstos', p.id);
    const id = lancamentoDoPrevisto(db, x, json);
    if (id) x.lancamento_id = id; else delete x.lancamento_id;
    return { ok: true, lancamento_id: id };
  });
  rota('POST', '/api/recorrencias/:id/realizar', ({ db, json, p }) => {
    const r = pegar(db, 'recorrencias', p.id);
    const x = ocorrencia(r, mesValido(json.mes));
    if (!x || r.substitui_media) throw erro(422, 'Esta conta não tem ocorrência nesse mês.');
    const id = lancamentoDoPrevisto(db, x, json);
    mudarExcecao(r, json.mes, { lancamento_id: id });
    return { ok: true, lancamento_id: id };
  });
  // Lançamentos que podem ser o previsto: mesmo sentido, até 45 dias, ainda livres; os de valor mais parecido primeiro
  rota('GET', '/api/previstos/candidatos', ({ db, params }) => {
    const data = dataIso(params.data), valor = Number(params.valor) || 0;
    const { usados } = realizados(db, hojeLocal().slice(0, 7));
    return db.lancamentos.filter((l) => l.tipo === params.tipo && l.data <= hojeLocal() && !usados.has(l.id) && Math.abs(Date.parse(l.data) - Date.parse(data)) <= 45 * 864e5)
      .sort((a, b) => Math.abs(a.valor_centavos - valor) - Math.abs(b.valor_centavos - valor) || b.data.localeCompare(a.data)).slice(0, 12).map((l) => lancamentoOut(db, l));
  });

  // ---- linha do tempo (só leitura; ver linhadotempo.js) ----
  const ateOnde = (ate) => {
    const max = somaMesesData(`${hojeLocal().slice(0, 7)}-01`, MAX_MESES_FUTUROS).slice(0, 7);
    return mesValido(ate) > max ? max : ate;
  };
  rota('GET', '/api/linhadotempo', ({ db, params }) => linhaDoTempo(db, hojeLocal(), umDe(params.base || 'compra', BASES, 'Base'), params.ate ? ateOnde(params.ate) : null));
  rota('GET', '/api/linhadotempo/detalhe', ({ db, params }) => {
    ateOnde((params.mes || '').replace(/\+$/, '')); // "AAAA-MM+" = o que falta do mês de hoje
    const r = composicao(db, hojeLocal(), umDe(params.base || 'compra', BASES, 'Base'), params.mes, texto(params.chave, 'Linha', { max: 80 }));
    const indice = r.lancamentos.some((l) => estaPendente(db, l)) ? indiceHistorico(db) : null;
    return {
      ...r, lancamentos: r.lancamentos.map((l) => ({
        ...lancamentoOut(db, l), sugestao: indice && estaPendente(db, l) ? sugestaoOut(db, sugerir(db, l, indice)) : null,
      })),
      previsoes: r.previsoes.map(({ l, estado, fonte, data, fatura, ref, porque }) => ({
        estado, fonte, data, fatura, ref, porque, descricao: l.descricao, valor_centavos: l.valor_centavos, tipo: l.tipo, origem: l.origem,
        conta_id: l.conta_id ?? null, conta: (obter(db, 'contas', l.conta_id) || {}).apelido || null, categoria_id: l.categoria_id ?? null, categoria: nomeCategoria(db, l.categoria_id),
        pessoa_id: l.pessoa_id ?? null, pessoa: (obter(db, 'pessoas', l.pessoa_id) || {}).nome || null, motivo: l.motivo ?? null, serie: l.serie ?? null,
      })),
    };
  });
  // ---- faturas dos cartões mês a mês (data da compra x mês da fatura) ----
  rota('GET', '/api/faturas', ({ db, params }) => {
    const inicio = params.inicio || hojeLocal().slice(0, 7);
    intervaloMes(inicio);
    const meses = Math.min(Math.max(Number(params.meses) || 6, 1), 24);
    return faturas(db, inicio, meses).map((m) => ({
      ...m, cartoes: m.cartoes.map((c) => ({ ...c, itens: c.itens.map((l) => lancamentoOut(db, l)) })),
    }));
  });
  rota('GET', '/api/previstos', ({ db }) => {
    const hoje = hojeLocal();
    const realizados = previstosRealizados(db);
    return [...db.previstos].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id).map((x) => previstoOut(db, x, hoje, realizados));
  });
  // "repetir": quantos meses ao todo (1 = só este). Os repetidos ficam no mesmo dia de cada mês e formam uma série.
  rota('POST', '/api/previstos', ({ db, json }) => {
    const dados = dadosPrevisto(db, json);
    const vezes = json.repetir === undefined || json.repetir === null ? 1 : Number(json.repetir);
    if (!Number.isInteger(vezes) || vezes < 1 || vezes > MAX_REPETIR) throw erro(422, `Repetir: de 1 a ${MAX_REPETIR} meses.`);
    const primeiro = inserir(db, 'previstos', { ...dados, serie: null, origem: 'manual', importacao_id: null });
    if (vezes > 1) {
      primeiro.serie = primeiro.id;
      for (let i = 1; i < vezes; i++) {
        inserir(db, 'previstos', { ...dados, data: somaMesesData(dados.data, i), serie: primeiro.id, origem: 'manual', importacao_id: null });
      }
    }
    return umPrevisto(db, primeiro);
  });
  rota('PATCH', '/api/previstos/:id', ({ db, json, p }) => {
    const x = pegar(db, 'previstos', p.id);
    Object.assign(x, dadosPrevisto(db, json, x), { origem: 'manual' });
    return umPrevisto(db, x);
  });
  // ?seguintes=true apaga também os próximos da mesma série
  rota('DELETE', '/api/previstos/:id', ({ db, p, params }) => {
    const x = pegar(db, 'previstos', p.id);
    const apagar = params.seguintes === 'true' && x.serie
      ? db.previstos.filter((y) => y.serie === x.serie && (y.data > x.data || y.id === x.id)) : [x];
    for (const y of apagar) remover(db, 'previstos', y.id);
    return { ok: true, apagados: apagar.length };
  });
  rota('POST', '/api/saldos', ({ db, json }) => {
    const conta = obter(db, 'contas', json.conta_id);
    if (!conta || conta.tipo !== 'conta') throw erro(422, 'Escolha uma conta corrente.');
    const v = json.valor_centavos;
    if (!Number.isInteger(v) || Math.abs(v) >= 1e12) throw erro(422, 'Saldo: valor inválido.');
    const data = dataIso(json.data);
    db.saldos = db.saldos.filter((x) => !(x.conta_id === conta.id && x.data === data));
    const novo = inserir(db, 'saldos', { conta_id: conta.id, data, valor_centavos: v, origem: 'manual', importacao_id: null, criado_em: agoraIso() });
    return { id: novo.id, conta_id: conta.id, data, valor_centavos: v };
  });

  // ---- despacho ----
  let ultimoUso = CONFIG.agora();
  return async function tratar(metodo, caminho, { json = {}, form = {}, params = {} } = {}) {
    const alvo = rotas.find((r) => r.metodo === metodo && r.re.test(caminho));
    if (!alvo) throw erro(404, 'Rota não encontrada.');
    const p = alvo.re.exec(caminho).groups || {};
    // 10 min sem uso: os dados saem da memória (a tela também bloqueia por conta própria).
    const agora = CONFIG.agora();
    if (cofre.db && agora - ultimoUso > INATIVIDADE_MIN * 60000) cofre.trancar();
    ultimoUso = agora;
    if (!alvo.publica && !cofre.db) throw erro(401, 'Sessão expirada. Digite o PIN novamente.');
    const copia = alvo.altera ? structuredClone(cofre.db) : null;
    try {
      const r = await alvo.fn({ db: cofre.db, json: json || {}, form, params, p });
      if (alvo.altera) await cofre.salvar();
      return r;
    } catch (e) {
      if (copia) cofre.db = copia; // desfaz alteração parcial
      if (e instanceof ErroHttp) throw e;
      if (e instanceof ErroCofre) throw erro(e.status, e.message, e.bloqueadoAte ? { bloqueado_ate: new Date(e.bloqueadoAte).toISOString() } : {});
      if (e instanceof ErroImportacao) throw erro(422, e.message, e.detalhes);
      if (e instanceof regras.LookupError) throw erro(404, e.message);
      if (e.status) throw erro(e.status, e.message);
      throw e;
    }
  };
}

export { categoriaTransferencia, Cofre };
