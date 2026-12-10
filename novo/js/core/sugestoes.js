// Sugestões de identificação (Etapa 2 do app novo).
// Uma sugestão NUNCA é gravada sozinha: aparece em "A identificar" e só vale quando você confirma.
// 1) Histórico: lançamentos parecidos (mesma 1ª palavra marcante do estabelecimento) que você já identificou.
// 2) Palavras típicas do estabelecimento (FARMACIA -> Saúde › Farmácia...): só a categoria; pessoa nunca é chutada.
import { estaPendente, nomeCategoria, obter } from './dados.js';
import { normalizar } from './util.js';

// Palavras que não identificam o estabelecimento.
const GENERICAS = new Set(['PIX', 'PAGAMENTO', 'PAGTO', 'COMPRA', 'DEBITO', 'CREDITO', 'ENVIADO', 'ENVIADA', 'RECEBIDO',
  'BOLETO', 'TRANSF', 'TRANSFERENCIA', 'SAIDA', 'ENTRADA', 'TED', 'DOC', 'AUTOMATICO', 'CARTAO', 'LTDA', 'EIRELI',
  'COMERCIO', 'SERVICOS', 'BRASIL', 'BRA', 'SAO', 'SANTO', 'PAULO', 'ANDRE', 'EXEMPLO']);

/** Palavras típicas -> [categoria, subcategoria] (nomes do cadastro padrão; se não existir, é ignorada). */
const PALAVRAS = [
  [/\b(FARMACIA|DROGA\w*|DROGARIA|PHARMA\w*|RD SAUDE|RAIA|PANVEL)\b/, ['Saúde', 'Farmácia']],
  [/\b(PADARIA|PANIFICADORA|CONFEITARIA)\b/, ['Alimentação', 'Padaria']],
  [/\b(SUPERMERC\w*|MERCADO|ATACAD\w*|ASSAI|CARREFOUR|HORTIFRUTI)\b/, ['Alimentação', 'Supermercado']],
  [/\b(IFOOD|99 ?FOOD|KEETA|RAPPI|DELIVERY)\b/, ['Alimentação', 'Delivery']],
  [/\b(RESTAURANTE|PIZZARIA|LANCHONETE|LANCHES|BURGER|CHURRASCARIA)\b/, ['Alimentação', 'Restaurante']],
  [/\b(UBER|99 ?TECNOLOGIA|99 ?APP|TAXI|CABIFY)\b/, ['Transporte', 'Aplicativo / Táxi']],
  [/\b(POSTO|COMBUSTIVEL|SHELL|IPIRANGA|PETROBRAS)\b/, ['Transporte', 'Combustível']],
  [/\b(ESTACIONAMENTO|ESTAPAR|PARKING)\b/, ['Transporte', 'Estacionamento']],
  [/\b(TELEFONICA|VIVO|CLARO|TIM|OI)\b/, ['Moradia', 'Internet / Telefone']],
  [/\b(ENEL|ELETROPAULO|ENERGIA|CPFL)\b/, ['Moradia', 'Energia']],
  [/\b(SABESP|SEMASA|SANEAMENTO)\b/, ['Moradia', 'Água']],
  [/\b(COMGAS|NATURGY)\b/, ['Moradia', 'Gás']],
  [/\b(ANHANGUERA|FACULDADE|UNIVERSIDADE|ESCOLA|COLEGIO)\b/, ['Educação', 'Mensalidade']],
  [/\b(NETFLIX|SPOTIFY|DISNEY|YOUTUBE|PRIME VIDEO|GLOBOPLAY|HBO)\b/, ['Lazer', 'Assinaturas / Streaming']],
  [/\b(SALAO|CABELEIREIR\w*|BARBEARIA|ESTETICA|MANICURE)\b/, ['Pessoal', 'Cuidados pessoais']],
  [/\b(JUROS|IOF|ENCARGO\w*|MULTA)\b/, ['Impostos e taxas', 'Juros / IOF']],
  [/\b(TARIFA|CESTA DE SERVICOS)\b/, ['Impostos e taxas', 'Tarifas bancárias']],
  [/\b(RECEITA FEDERAL|PREF MUN\w*|PREFEITURA|IPTU|IPVA|DETRAN)\b/, ['Impostos e taxas', 'Impostos']],
  [/\b(IGREJA|PAROQUIA|DIZIMO)\b/, ['Igreja e doações', 'Dízimo / Oferta']],
];

const textoDe = (l) => normalizar(`${l.tipo_transacao || ''} ${l.descricao}`);
/** 1ª palavra marcante (4+ letras, não genérica) do estabelecimento. */
export function palavraChave(l) {
  const palavras = normalizar(l.destino || l.descricao).split(/[^A-Z0-9]+/);
  return palavras.find((w) => w.length >= 4 && !GENERICAS.has(w) && !/^\d+$/.test(w)) || null;
}

function categoriaPorNome(db, raiz, sub) {
  const pai = db.categorias.find((c) => !c.parent_id && c.ativo && c.nome === raiz);
  if (!pai) return null;
  return db.categorias.find((c) => c.parent_id === pai.id && c.ativo && c.nome === sub) || pai;
}

/** Sugestão para um lançamento pendente, ou null. */
export function sugerir(db, l, indice = indiceHistorico(db)) {
  if (!estaPendente(db, l)) return null;
  const chave = palavraChave(l);
  const doHistorico = chave && indice.get(`${l.tipo}|${chave}`);
  if (doHistorico) {
    const [comb, n] = doHistorico;
    return {
      ...comb, origem: 'historico', vezes: n,
      porque: `${n === 1 ? '1 lançamento parecido' : `${n} lançamentos parecidos`} (${chave}) já ${n === 1 ? 'foi identificado' : 'foram identificados'} assim`,
    };
  }
  if (l.tipo !== 'saida') return null;
  const txt = textoDe(l);
  for (const [padrao, [raiz, sub]] of PALAVRAS) {
    const m = padrao.exec(txt);
    if (!m) continue;
    const c = categoriaPorNome(db, raiz, sub);
    if (c) return { categoria_id: c.id, pessoa_id: null, responsavel_id: null, motivo: null, origem: 'palavra', vezes: 0, porque: `a descrição tem "${m[0]}"` };
  }
  return null;
}

/** Para cada "tipo|palavra-chave", a identificação mais usada entre os lançamentos já identificados. */
export function indiceHistorico(db) {
  const contagem = new Map();
  for (const x of db.lancamentos) {
    if (estaPendente(db, x) || !x.categoria_id || x.origem === 'parcela') continue;
    const c = obter(db, 'categorias', x.categoria_id);
    if (c && c.ignorar_dashboard) continue; // transferências não ensinam nada sobre consumo
    const chave = palavraChave(x);
    if (!chave) continue;
    const k = `${x.tipo}|${chave}`;
    const comb = { categoria_id: x.categoria_id, pessoa_id: x.pessoa_id || null, responsavel_id: x.responsavel_id || null, motivo: x.motivo || null };
    const ck = JSON.stringify(comb);
    if (!contagem.has(k)) contagem.set(k, new Map());
    const m = contagem.get(k);
    m.set(ck, (m.get(ck) || 0) + 1);
  }
  const out = new Map();
  for (const [k, m] of contagem) {
    const [ck, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    out.set(k, [JSON.parse(ck), n]);
  }
  return out;
}

export function sugestaoOut(db, sug) {
  if (!sug) return null;
  const nome = (id) => (obter(db, 'pessoas', id) || {}).nome || null;
  return {
    categoria_id: sug.categoria_id, categoria: nomeCategoria(db, sug.categoria_id), pessoa_id: sug.pessoa_id, pessoa: nome(sug.pessoa_id),
    responsavel_id: sug.responsavel_id, responsavel: nome(sug.responsavel_id), motivo: sug.motivo, origem: sug.origem, porque: sug.porque,
  };
}
