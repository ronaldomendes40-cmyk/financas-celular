// Cofre: guarda todos os dados criptografados no aparelho.
//
// - Uma chave de dados aleatória (AES-GCM 256) criptografa o banco inteiro.
// - Essa chave é guardada "embrulhada" duas vezes: com o PIN e com o código de recuperação
//   (PBKDF2-SHA256, 600 mil iterações, sal aleatório). Sem um dos dois, os dados são ilegíveis.
// - Bloqueio após tentativas erradas: 5 erros -> 15 min, dobrando, teto 24 h (contador próprio
//   para o código de recuperação).
// - `armazenamento` = {get, set, del} (IndexedDB no navegador, memória nos testes).
import { migrar, novoBanco } from './dados.js';
import { destinoLancamento } from './destino.js';
import { gerarParcelasExistentes } from './parcelas.js';
import { classificarNovo } from './regras.js';

export const CONFIG = {
  PIN_MIN: 6,
  MAX_TENTATIVAS: 5,
  BLOQUEIO_BASE_MIN: 15,
  BLOQUEIO_MAX_MIN: 24 * 60,
  ITERACOES: 600000,
  agora: () => Date.now(),
};

const ALFABETO_REC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const enc = new TextEncoder();
const b64 = (buf) => {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));

export class ErroCofre extends Error {
  constructor(msg, status = 401, bloqueadoAte = null) {
    super(msg);
    this.status = status;
    this.bloqueadoAte = bloqueadoAte;
  }
}

export function validarPin(pin) {
  if (!pin || pin.length < CONFIG.PIN_MIN) throw new ErroCofre(`O PIN/senha precisa ter pelo menos ${CONFIG.PIN_MIN} caracteres.`, 422);
  if (pin.length > 128) throw new ErroCofre('PIN/senha muito longo.', 422);
}

export function gerarCodigoRecuperacao() {
  const v = crypto.getRandomValues(new Uint32Array(16));
  const c = [...v].map((x) => ALFABETO_REC[x % ALFABETO_REC.length]).join('');
  return c.match(/.{4}/g).join('-');
}
const normCodigo = (c) => (c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function derivar(segredo, sal, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(segredo), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: iter, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function embrulhar(chaveBruta, segredo, iter) {
  const sal = aleatorio(16), iv = aleatorio(12);
  const kek = await derivar(segredo, sal, iter);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, chaveBruta);
  return { sal: b64(sal), iv: b64(iv), ct: b64(ct), iter };
}

async function desembrulhar(emb, segredo) {
  try {
    const kek = await derivar(segredo, deB64(emb.sal), emb.iter);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(emb.iv) }, kek, deB64(emb.ct)));
  } catch {
    return null; // segredo errado
  }
}

async function chaveDados(bruta) {
  return crypto.subtle.importKey('raw', bruta, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function cifrar(chave, obj) {
  const iv = aleatorio(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}

async function decifrarCru(chave, blob) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(blob.iv) }, chave, deB64(blob.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

async function decifrar(chave, blob) {
  // Bancos antigos são atualizados ao abrir (grava na próxima alteração).
  return migrar(await decifrarCru(chave, blob), { destinoDe: destinoLancamento, classificar: classificarNovo, gerarParcelas: gerarParcelasExistentes });
}

function duracaoBloqueio(n) {
  return Math.min(CONFIG.BLOQUEIO_BASE_MIN * 2 ** Math.max(0, n - 1), CONFIG.BLOQUEIO_MAX_MIN) * 60000;
}
export { duracaoBloqueio };

export class Cofre {
  constructor(armazenamento) {
    this.arm = armazenamento;
    this.chave = null;   // CryptoKey dos dados (só em memória enquanto desbloqueado)
    this.db = null;      // dados descriptografados (só em memória)
  }

  async meta() { return (await this.arm.get('meta')) || null; }

  async estado() {
    const m = await this.meta();
    const ate = m && m.bloqueado_ate && m.bloqueado_ate > CONFIG.agora() ? m.bloqueado_ate : null;
    return { configurado: !!m, desbloqueado: !!this.db, bloqueado_ate: ate ? new Date(ate).toISOString() : null };
  }

  async configurar(pin) {
    if (await this.meta()) throw new ErroCofre('O PIN já foi configurado.', 409);
    validarPin(pin);
    const bruta = aleatorio(32);
    const codigo = gerarCodigoRecuperacao();
    const meta = {
      v: 1, emb_pin: await embrulhar(bruta, pin, CONFIG.ITERACOES),
      emb_rec: await embrulhar(bruta, normCodigo(codigo), CONFIG.ITERACOES),
      tentativas: 0, bloqueios: 0, bloqueado_ate: null, rec_tentativas: 0, rec_bloqueios: 0, rec_bloqueado_ate: null,
    };
    this.chave = await chaveDados(bruta);
    this.db = novoBanco();
    await this.arm.set('meta', meta);
    await this.salvar();
    return codigo;
  }

  async #tentar(meta, ok, prefixo) {
    const k = (c) => `${prefixo}${c}`;
    if (ok) {
      meta[k('tentativas')] = 0; meta[k('bloqueios')] = 0; meta[k('bloqueado_ate')] = null;
      await this.arm.set('meta', meta);
      return;
    }
    const tent = meta[k('tentativas')] + 1;
    if (tent >= CONFIG.MAX_TENTATIVAS) {
      const n = meta[k('bloqueios')] + 1;
      const ate = CONFIG.agora() + duracaoBloqueio(n);
      Object.assign(meta, { [k('bloqueios')]: n, [k('bloqueado_ate')]: ate, [k('tentativas')]: 0 });
      await this.arm.set('meta', meta);
      throw new ErroCofre('Muitas tentativas erradas. Acesso bloqueado temporariamente.', 429, ate);
    }
    meta[k('tentativas')] = tent;
    await this.arm.set('meta', meta);
    const nome = prefixo ? 'Código de recuperação incorreto' : 'PIN incorreto';
    throw new ErroCofre(`${nome}. ${CONFIG.MAX_TENTATIVAS - tent} tentativa(s) antes do bloqueio.`, 401);
  }

  #checarBloqueio(meta, prefixo) {
    const ate = meta[`${prefixo}bloqueado_ate`];
    if (ate && ate > CONFIG.agora()) throw new ErroCofre('Bloqueado por excesso de tentativas.', 429, ate);
  }

  async #metaOuErro() {
    const m = await this.meta();
    if (!m) throw new ErroCofre('PIN ainda não configurado.', 409);
    return m;
  }

  async desbloquear(pin) {
    const meta = await this.#metaOuErro();
    this.#checarBloqueio(meta, '');
    const bruta = await desembrulhar(meta.emb_pin, pin || '');
    await this.#tentar(meta, !!bruta, '');
    this.chave = await chaveDados(bruta);
    this.db = await decifrar(this.chave, await this.arm.get('dados'));
  }

  async #trocarSegredos(bruta, meta, novoPin) {
    const codigo = gerarCodigoRecuperacao();
    meta.emb_pin = await embrulhar(bruta, novoPin, CONFIG.ITERACOES);
    meta.emb_rec = await embrulhar(bruta, normCodigo(codigo), CONFIG.ITERACOES);
    Object.assign(meta, { tentativas: 0, bloqueios: 0, bloqueado_ate: null, rec_tentativas: 0, rec_bloqueios: 0, rec_bloqueado_ate: null });
    await this.arm.set('meta', meta);
    return codigo;
  }

  async recuperar(codigo, novoPin) {
    const meta = await this.#metaOuErro();
    validarPin(novoPin);
    this.#checarBloqueio(meta, 'rec_');
    const bruta = await desembrulhar(meta.emb_rec, normCodigo(codigo));
    await this.#tentar(meta, !!bruta, 'rec_');
    const novo = await this.#trocarSegredos(bruta, meta, novoPin);
    this.chave = await chaveDados(bruta);
    this.db = await decifrar(this.chave, await this.arm.get('dados'));
    return novo;
  }

  async alterarPin(pinAtual, novoPin) {
    const meta = await this.#metaOuErro();
    validarPin(novoPin);
    this.#checarBloqueio(meta, '');
    const bruta = await desembrulhar(meta.emb_pin, pinAtual || '');
    await this.#tentar(meta, !!bruta, '');
    return this.#trocarSegredos(bruta, meta, novoPin);
  }

  async salvar() {
    if (!this.db || !this.chave) throw new ErroCofre('Bloqueado.', 401);
    await this.arm.set('dados', await cifrar(this.chave, this.db));
  }

  trancar() { this.chave = null; this.db = null; }

  /** Backup: o mesmo conteúdo criptografado do aparelho (abre com o PIN ou o código da época). */
  async exportar() {
    if (!this.db) throw new ErroCofre('Bloqueado.', 401);
    await this.salvar();
    const meta = await this.meta();
    return {
      tipo: 'financas-familia-backup', v: 1, criado_em: new Date(CONFIG.agora()).toISOString(),
      emb_pin: meta.emb_pin, emb_rec: meta.emb_rec, dados: await this.arm.get('dados'),
    };
  }

  static validarBackup(b) {
    if (!b || b.tipo !== 'financas-familia-backup' || !b.emb_pin || !b.dados) {
      throw new ErroCofre('Este arquivo não é um backup do Finanças da Família.', 422);
    }
  }

  static async #chaveDoBackup(b, segredo) {
    Cofre.validarBackup(b);
    const bruta = (await desembrulhar(b.emb_pin, segredo || '')) || (await desembrulhar(b.emb_rec, normCodigo(segredo)));
    if (!bruta) throw new ErroCofre('PIN (ou código de recuperação) do backup incorreto.', 401);
    return bruta;
  }

  static async abrirBackup(b, segredo) {
    const bruta = await Cofre.#chaveDoBackup(b, segredo);
    return { bruta, db: await decifrar(await chaveDados(bruta), b.dados) };
  }

  /** Só lê o conteúdo do backup, do jeito que foi gravado (sem atualizar a versão do banco): para comparar. */
  static async lerBackup(b, segredo) {
    return decifrarCru(await chaveDados(await Cofre.#chaveDoBackup(b, segredo)), b.dados);
  }

  /** Aparelho novo (sem PIN): o backup vira o cofre, com o PIN da época do backup. */
  async restaurarNoAparelhoNovo(b, segredo) {
    if (await this.meta()) throw new ErroCofre('Já existe um PIN neste aparelho.', 409);
    const { bruta, db } = await Cofre.abrirBackup(b, segredo);
    await this.arm.set('meta', {
      v: 1, emb_pin: b.emb_pin, emb_rec: b.emb_rec,
      tentativas: 0, bloqueios: 0, bloqueado_ate: null, rec_tentativas: 0, rec_bloqueios: 0, rec_bloqueado_ate: null,
    });
    await this.arm.set('dados', b.dados);
    this.chave = await chaveDados(bruta);
    this.db = db;
  }

  /** Com o app aberto: substitui os dados atuais pelos do backup (o PIN atual continua). */
  async restaurarDados(b, segredo) {
    if (!this.db) throw new ErroCofre('Bloqueado.', 401);
    const { db } = await Cofre.abrirBackup(b, segredo);
    this.db = db;
    await this.salvar();
  }

  async apagarTudo() {
    this.trancar();
    await this.arm.del('dados');
    await this.arm.del('meta');
  }
}

/** Armazenamento em memória (testes). */
export function armazenamentoMemoria() {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    set: async (k, v) => { m.set(k, structuredClone(v)); },
    del: async (k) => { m.delete(k); },
  };
}
