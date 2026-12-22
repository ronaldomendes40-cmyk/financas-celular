// "API" local: as telas chamam os mesmos caminhos (/api/...) da versão com servidor, mas
// quem responde é este módulo, dentro do aparelho. Toda alteração é gravada criptografada.
import { categoriaTransferencia, estaPendente, inserir, lancamentoOut, nomeCategoria, obter, remover, tipoPessoaPadrao, TIPOS_PESSOA } from './dados.js';
import { destino, destinoLancamento } from './destino.js';
import { exportarCsv } from './exportar.js';
import { faturas } from './faturas.js';
import { analisar, conferencia, conferirTipo, gravar, importar, lerArquivo, tipoDocumento } from './importar.js';
import { mascarar } from './masking.js';
import { marcaParcela, propagarClassificacao, somaMesesData } from './parcelas.js';
import { apagarExemplo, carregarExemplo, temExemplo } from './exemplo.js';
import { fluxoDoMes } from './fluxo.js';
import { resumoPessoa } from './pessoa.js';
import { indiceHistorico, sugerir, sugestaoOut } from './sugestoes.js';
import { detalhe, intervaloMes, resumo } from './painel.js';
import { ehSalario, previsao, previstosRealizados } from './previsao.js';
import * as regras from './regras.js';
import { Cofre, CONFIG, ErroCofre } from './cofre.js';
import { agoraIso, ErroImportacao, normalizar, semH, sha256Hex } from './util.js';

export const INATIVIDADE_MIN = 10;

export class ErroHttp extends Error {
  constructor(status, corpo) {
    super(corpo.detail);
    this.status = status;
    this.corpo = corpo;
  }
}
const erro = (status, detail, extra = {}) => new ErroHttp(status, { detail, ...extra });
const MAX_REPETIR = 36;
// juros, IOF, multas, tarifas e encargos (despesas financeiras)
const PADRAO_ENCARGO = /\b(JUROS|IOF|MULTA|TARIFA|ENCARGO\w*|MORA)\b/;
const CAMPOS_IDENTIFICACAO = ['categoria_id', 'pessoa_id', 'responsavel_id', 'motivo'];
const ROTULO_CAMPO = { categoria_id: 'Categoria', pessoa_id: 'Para quem', responsavel_id: 'Quem comprou', motivo: 'Motivo' }; // previsto que se repete todo mês: até 3 anos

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
  // Pública: quem perdeu PIN e código precisa poder recomeçar (limpar o navegador teria o mesmo efeito).
  rota('POST', '/api/apagar-tudo', async () => { await cofre.apagarTudo(); return { ok: true }; }, { publica: true, altera: false });

  // ---- pessoas ----
  const pessoaOut = (p) => ({ id: p.id, nome: p.nome, ativo: p.ativo, tipo: p.tipo || tipoPessoaPadrao(p.nome) });
  rota('GET', '/api/pessoas', ({ db }) => db.pessoas.map(pessoaOut));
  rota('POST', '/api/pessoas', ({ db, json }) => {
    const nome = texto(json.nome, 'Nome', { max: 60 });
    nomeUnico(db, 'pessoas', 'nome', nome);
    const tipo = json.tipo === undefined ? 'pessoa' : umDe(json.tipo, TIPOS_PESSOA, 'Tipo');
    return pessoaOut(inserir(db, 'pessoas', { nome, ativo: true, tipo }));
  });
  rota('PATCH', '/api/pessoas/:id', ({ db, json, p }) => {
    const pe = pegar(db, 'pessoas', p.id);
    if ('nome' in json) { const nome = texto(json.nome, 'Nome', { max: 60 }); nomeUnico(db, 'pessoas', 'nome', nome, pe.id); pe.nome = nome; }
    if ('ativo' in json) pe.ativo = !!json.ativo;
    if ('tipo' in json) pe.tipo = umDe(json.tipo, TIPOS_PESSOA, 'Tipo');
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
    return [...itens].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id).slice(0, 2000).map((l) => lancamentoOut(db, l));
  });
  rota('GET', '/api/lancamentos/pendentes/total', ({ db }) => ({ total: db.lancamentos.filter((l) => estaPendente(db, l)).length }));
  rota('POST', '/api/lancamentos', ({ db, json }) => {
    const desc = mascarar(texto(json.descricao, 'Descrição'));
    const data = dataIso(json.data);
    const categoria_id = refId(db, 'categorias', json.categoria_id, 'Categoria');
    const pessoa_id = refId(db, 'pessoas', json.pessoa_id, 'Pessoa');
    const responsavel_id = refId(db, 'pessoas', json.responsavel_id, 'Responsável');
    const l = inserir(db, 'lancamentos', {
      responsavel_id,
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
    if (CAMPOS_IDENTIFICACAO.some((k) => k in json)) {
      const antes = Object.fromEntries(CAMPOS_IDENTIFICACAO.map((k) => [k, l[k] ?? null]));
      const jaIdentificado = !estaPendente(db, l);
      if ('categoria_id' in json) l.categoria_id = refId(db, 'categorias', json.categoria_id, 'Categoria');
      if ('pessoa_id' in json) l.pessoa_id = refId(db, 'pessoas', json.pessoa_id, 'Pessoa');
      if ('responsavel_id' in json) l.responsavel_id = refId(db, 'pessoas', json.responsavel_id, 'Responsável');
      if ('motivo' in json) l.motivo = mascarar(texto(json.motivo, 'Motivo', { opcional: true }));
      l.classificado_por = l.categoria_id || l.pessoa_id ? 'manual' : null;
      // histórico de cada correção (nunca apagado): antes, depois, quem, quando e o motivo da correção
      const quem = texto(json.quem, 'Quem', { max: 60, opcional: true });
      const porque = texto(json.motivo_correcao, 'Motivo da correção', { opcional: true });
      let mudou = false;
      for (const k of CAMPOS_IDENTIFICACAO) {
        if ((l[k] ?? null) === antes[k]) continue;
        mudou = true;
        inserir(db, 'historico', { lancamento_id: l.id, campo: k, antes: antes[k], depois: l[k] ?? null, quem, quando: agoraIso(), motivo: porque });
      }
      if (mudou && jaIdentificado) l.revisado = true;
      regra = regras.salvarRegraDe(db, l);
      parcelas = propagarClassificacao(db, l);
    }
    return {
      lancamento: lancamentoOut(db, l), regra_id: regra ? regra.id : null, parcelas,
      similares: regra ? regras.candidatos(db, regra, l.id).length : 0,
    };
  });
  rota('GET', '/api/lancamentos/:id/historico', ({ db, p }) => {
    pegar(db, 'lancamentos', p.id);
    const nomeDe = (campo, v) => {
      if (v === null) return null;
      if (campo === 'categoria_id') return nomeCategoria(db, v);
      if (campo === 'pessoa_id' || campo === 'responsavel_id') return (obter(db, 'pessoas', v) || {}).nome || null;
      return v;
    };
    return db.historico.filter((x) => x.lancamento_id === Number(p.id)).sort((a, b) => b.id - a.id).map((x) => ({
      id: x.id, campo: ROTULO_CAMPO[x.campo] || x.campo, antes: nomeDe(x.campo, x.antes), depois: nomeDe(x.campo, x.depois),
      quem: x.quem, quando: x.quando, motivo: x.motivo,
    }));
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
    return importar(db, form.bytes, form.nome, Number(form.conta_id), mapa, gd);
  });
  // ---- Central de Importação: prévia (nada é gravado) -> revisão -> confirmar ----
  // A prévia guarda o arquivo só na memória, até confirmar ou descartar (some ao bloquear/fechar o app).
  const previas = new Map();
  let seqPrevia = 0;
  const palavras = (s) => normalizar(s || '').split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !['CARTAO', 'CONTA', 'ITAU', 'FATURA', 'PDF', 'CSV'].includes(w));
  const contaPara = (db, resultado, contaId, nomeArquivo) => {
    const escolhida = obter(db, 'contas', contaId);
    const doArquivo = new Set(palavras(nomeArquivo));
    const tipo = resultado.tipoConta || (escolhida && escolhida.tipo);
    // o nome do arquivo diz qual é (ex.: "gold_setembro.pdf" -> "Cartão Gold"): vale mais que a escolha padrão
    const peloNome = db.contas.filter((c) => c.ativo && (!tipo || c.tipo === tipo) && palavras(c.apelido).some((w) => doArquivo.has(w)));
    if (peloNome.length === 1) return peloNome[0];
    if (escolhida && (!resultado.tipoConta || resultado.tipoConta === escolhida.tipo)) return escolhida;
    // o arquivo diz que é de cartão (ou de conta) e a escolhida não é: usa a do tipo certo cujo nome aparece no
    // nome do arquivo (ex.: "black_setembro.pdf" -> "Cartão Black"); senão a primeira do tipo (a revisão mostra e
    // deixa trocar)
    const doTipo = db.contas.filter((c) => c.ativo && c.tipo === resultado.tipoConta);
    if (doTipo.length) {
      return doTipo.find((c) => palavras(c.apelido).some((w) => doArquivo.has(w))) || doTipo[0];
    }
    if (!escolhida) throw new ErroImportacao('Escolha a conta ou o cartão deste arquivo.');
    conferirTipo(resultado.tipoConta, escolhida);
    return escolhida;
  };
  const montarPrevia = async (db, pv) => {
    let conta = obter(db, 'contas', pv.conta_id);
    if (!conta) conta = db.contas.find((c) => c.ativo) || null;
    if (!conta) throw new ErroImportacao('Cadastre primeiro uma conta ou cartão.');
    let resultado = await lerArquivo(pv.bytes, pv.nome, conta, pv.mapeamento, getDocument ? await getDocument() : null, { modelos: db.modelos_importacao, ocr });
    const certa = contaPara(db, resultado, conta.id, pv.nome);
    if (certa.id !== conta.id) { conta = certa; resultado = await lerArquivo(pv.bytes, pv.nome, conta, pv.mapeamento, getDocument ? await getDocument() : null, { modelos: db.modelos_importacao, ocr }); }
    pv.conta_id = conta.id;
    pv.resultado = resultado;
    pv.itens = await analisar(db, resultado, conta);
    const repetido = db.documentos.filter((d) => d.hash && d.hash === pv.hash && d.status !== 'desfeito').at(-1);
    return {
      token: pv.token, nome_arquivo: pv.nome, formato: resultado.formato, tipo_documento: tipoDocumento(resultado),
      conta_id: conta.id, conta: conta.apelido, conta_trocada: pv.conta_pedida && pv.conta_pedida !== conta.id ? true : undefined,
      ja_importado_em: repetido ? repetido.importado_em : null,
      conferencia: conferencia(resultado, pv.itens),
      // prévia das linhas (planilha/PDF genérico) para "Corrigir colunas": só na tela, nunca gravada
      previa_linhas: resultado.leitura && resultado.leitura.previa ? resultado.leitura.previa : null,
      itens: pv.itens.map(({ chave, ...x }) => x),
    };
  };
  rota('POST', '/api/importar/previa', async ({ db, form }) => {
    if (!form.bytes || !form.bytes.length) throw erro(422, 'Arquivo vazio.');
    if (form.bytes.length > 10 * 1024 * 1024) throw erro(413, 'Arquivo muito grande (máx. 10 MB).');
    const token = ++seqPrevia;
    const pv = { token, bytes: form.bytes, nome: form.nome || 'arquivo', hash: await sha256Hex(form.bytes),
      conta_id: Number(form.conta_id) || null, conta_pedida: Number(form.conta_id) || null,
      mapeamento: form.mapeamento ? JSON.parse(form.mapeamento) : null };
    const out = await montarPrevia(db, pv);
    previas.set(token, pv);
    while (previas.size > 10) previas.delete(previas.keys().next().value);
    return out;
  }, { altera: false });
  const pegarPrevia = (id) => {
    const pv = previas.get(Number(id));
    if (!pv) throw erro(410, 'Esta revisão expirou (o app foi bloqueado ou fechado). Escolha o arquivo de novo.');
    return pv;
  };
  rota('PATCH', '/api/importar/previa/:token', async ({ db, p, json }) => {
    const pv = pegarPrevia(p.token);
    if (json.conta_id) { pv.conta_id = Number(json.conta_id); pv.conta_pedida = pv.conta_id; }
    if (json.mapeamento) pv.mapeamento = json.mapeamento;
    return montarPrevia(db, pv);
  }, { altera: false });
  rota('DELETE', '/api/importar/previa/:token', ({ p }) => { previas.delete(Number(p.token)); return { ok: true }; }, { altera: false });
  rota('POST', '/api/importar/previa/:token/confirmar', async ({ db, p, json }) => {
    const pv = pegarPrevia(p.token);
    const conta = obter(db, 'contas', pv.conta_id);
    // reanalisa: algo pode ter sido importado entre a prévia e a confirmação
    const itens = await analisar(db, pv.resultado, conta);
    const escolhas = new Map((json.itens || []).map((e) => [Number(e.i), {
      incluir: e.incluir, data: e.data, valor: e.valor_centavos === undefined ? undefined : Number(e.valor_centavos), descricao: e.descricao,
    }]));
    const r = gravar(db, pv.resultado, conta, itens, escolhas, { mapeamento: pv.mapeamento, nome_arquivo: pv.nome, hash: pv.hash, quem: json.quem || null });
    previas.delete(pv.token);
    return r;
  });
  rota('GET', '/api/documentos', ({ db }) => db.documentos.slice(-50).reverse().map((d) => ({
    id: d.id, nome_arquivo: d.nome_arquivo, formato: d.formato, tipo_documento: d.tipo_documento,
    conta: (obter(db, 'contas', d.conta_id) || {}).apelido || null, periodo_inicio: d.periodo_inicio, periodo_fim: d.periodo_fim,
    lidos: d.lidos, importados: d.importados, deixados_de_fora: (d.ignorados || []).length, status: d.status, avisos: d.avisos || [],
    quem_importou: d.quem_importou, importado_em: d.importado_em, importacao_id: d.importacao_id,
  })));

  // Desfazer uma importação: apaga os lançamentos que ela criou (os já existentes não foram tocados por ela).
  rota('DELETE', '/api/importacoes/:id', ({ db, p }) => {
    const imp = pegar(db, 'importacoes', p.id);
    const ids = new Set(db.lancamentos.filter((l) => l.importacao_id === imp.id).map((l) => l.id));
    db.lancamentos = db.lancamentos.filter((l) => !ids.has(l.id));
    db.saldos = db.saldos.filter((x) => x.importacao_id !== imp.id);
    db.previstos = db.previstos.filter((x) => x.importacao_id !== imp.id);
    remover(db, 'importacoes', imp.id);
    for (const d of db.documentos) if (d.importacao_id === imp.id) { d.status = 'desfeito'; d.desfeito_em = agoraIso(); }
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
      realizado: !!real, realizado_em: real ? real.data : null,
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
  // ---- app novo (Etapa 2): identificação, fluxo do mês, pessoa, indicadores, exemplos ----
  rota('GET', '/api/identificar', ({ db }) => {
    const indice = indiceHistorico(db);
    const itens = db.lancamentos.filter((l) => estaPendente(db, l))
      .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id)
      .map((l) => {
        const sug = sugestaoOut(db, sugerir(db, l, indice));
        return { ...lancamentoOut(db, l), status: sug ? 'sugerido' : 'pendente', sugestao: sug };
      });
    return { itens, total: itens.length, sugeridos: itens.filter((x) => x.sugestao).length };
  });
  rota('GET', '/api/fluxo', ({ db, params }) => { intervaloMes(params.mes); return fluxoDoMes(db, params.mes, hojeLocal()); });
  rota('GET', '/api/pessoas/:id/resumo', ({ db, p, params }) => {
    intervaloMes(params.mes);
    try { return resumoPessoa(db, Number(p.id), params.mes, hojeLocal()); } catch (e) { throw erro(e.status || 422, e.message); }
  });
  rota('GET', '/api/indicadores', ({ db, params }) => {
    intervaloMes(params.mes);
    const hoje = hojeLocal();
    const doMes = db.lancamentos.filter((l) => l.data.slice(0, 7) === params.mes);
    const encargos = doMes.filter((l) => l.tipo === 'saida' && PADRAO_ENCARGO.test(normalizar(`${l.tipo_transacao || ''} ${l.descricao}`)));
    const parcelasFuturas = db.lancamentos.filter((l) => l.tipo === 'saida' && l.data > hoje && marcaParcela(l.descricao)
      && (obter(db, 'contas', l.conta_id) || {}).tipo === 'cartao');
    const consumo = (l) => { const c = obter(db, 'categorias', l.categoria_id); return !(c && c.ignorar_dashboard); };
    return {
      mes: params.mes,
      encargos: encargos.reduce((a, l) => a + l.valor_centavos, 0), encargos_qtd: encargos.length,
      encargos_ids: encargos.map((l) => l.id),
      parcelas_futuras: parcelasFuturas.reduce((a, l) => a + l.valor_centavos, 0), parcelas_futuras_qtd: parcelasFuturas.length,
      a_identificar: db.lancamentos.filter((l) => estaPendente(db, l)).length,
      sem_quem_comprou: doMes.filter((l) => l.tipo === 'saida' && consumo(l) && !estaPendente(db, l) && !l.responsavel_id && l.origem !== 'parcela').length,
      pessoas: db.pessoas.filter((x) => x.ativo && (x.tipo || tipoPessoaPadrao(x.nome)) !== 'empresa').map(pessoaOut),
    };
  });
  rota('GET', '/api/exemplo', ({ db }) => ({ tem: temExemplo(db), pode_carregar: !db.lancamentos.some((l) => !l.exemplo) }), { altera: false });
  rota('POST', '/api/exemplo', ({ db }) => {
    try { return carregarExemplo(db, hojeLocal()); } catch (e) { throw erro(e.status || 422, e.message); }
  });
  rota('DELETE', '/api/exemplo', ({ db }) => apagarExemplo(db));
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
