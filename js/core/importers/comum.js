// Núcleo comum da importação universal (pedido do usuário em 21/12/2026): regras que valem para QUALQUER
// arquivo, sem layout fixo de banco. Usado pelas planilhas (CSV/TSV/TXT/XLSX/XLS), pelo PDF genérico, pelo OCR e
// pelo mapeamento manual (modelos).
// - Formato dos números: "1.234,56" (BR) x "1,234.56" (EUA), decidido pelo arquivo INTEIRO (não linha a linha).
// - Datas: dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd, sem ano ("21/08", "21 de ago", "21/ago"): o ano vem do período do
//   documento (vencimento, "FATURA JAN 27", período, emissão).
// - Crédito x débito: sinal, "D"/"C", parênteses e, na fatura do cartão, palavras de estorno/pagamento.
// - Parcela ("Parcela 2 de 4", "02/04") e cartão (final e físico/virtual) em campos próprios.
// - Estabelecimento e cidade grudados na fatura ("POSTO F1000SANTO ANDREBRA" -> "POSTO F1000" + "SANTO ANDRE").
// - Linhas descartadas sempre com o motivo (saldo, total, cabeçalho, rodapé...).
import { decodificar, isoDe, normalizar } from '../util.js';

export const MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const MESES_EN = { FEB: 2, APR: 4, MAY: 5, AUG: 8, SEP: 9, OCT: 10, DEC: 12 };
const mesDoNome = (txt) => {
  const t = normalizar(txt).slice(0, 3);
  const i = MESES.indexOf(t);
  return i >= 0 ? i + 1 : (MESES_EN[t] || 0);
};

// ------------------------------------------------------------------------------------------------ texto
/** Decodifica o arquivo: BOM UTF-8/UTF-16, UTF-8 estrito, senão Windows-1252 (arquivos antigos do Excel/bancos). */
export function decodificarTexto(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  // UTF-16 sem BOM: metade dos bytes é zero
  const amostra = bytes.subarray(0, 400);
  let zerosPar = 0, zerosImpar = 0;
  for (let i = 0; i < amostra.length; i++) if (!amostra[i]) (i % 2 ? zerosImpar++ : zerosPar++);
  if (amostra.length > 20 && zerosImpar > amostra.length / 4) return new TextDecoder('utf-16le').decode(bytes);
  if (amostra.length > 20 && zerosPar > amostra.length / 4) return new TextDecoder('utf-16be').decode(bytes);
  return decodificar(bytes);
}

// ---------------------------------------------------------------------------------------------- números
// Um valor em dinheiro: R$ opcional, sinal antes/depois, parênteses, separadores de milhar e 2 casas (ou inteiro).
const RE_DINHEIRO = /^\(?[-−+]?\s*(?:R\$|RS|US\$|\$)?\s*[-−+]?\s*\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{1,2})?\s*\)?\s*(?:[-−+]|[DC])?$/i;
const RE_DINHEIRO_SIMPLES = /^\(?[-−+]?\s*(?:R\$|RS|US\$|\$)?\s*[-−+]?\s*\d+(?:[.,]\d{1,2})?\s*\)?\s*(?:[-−+]|[DC])?$/i;

/** O texto parece um valor em dinheiro? (com centavos, ou com "R$") */
export function pareceDinheiro(txt) {
  const s = String(txt || '').trim();
  if (!s || s.length > 25) return false;
  if (!RE_DINHEIRO.test(s) && !RE_DINHEIRO_SIMPLES.test(s)) return false;
  return /[.,]\d{2}\s*\)?\s*(?:[-−+DC])?$/i.test(s) || /R\$/i.test(s);
}

/**
 * Formato dos números do arquivo inteiro: 'br' (1.234,56) ou 'us' (1,234.56). Cada valor "vota"; os que trazem os
 * dois separadores ou só um com 2 casas decidem. Empate ou nada decisivo: 'br'.
 */
export function detectarFormatoNumerico(textos) {
  let br = 0, us = 0;
  for (const t0 of textos) {
    const s = String(t0 || '').replace(/[^\d.,]/g, '');
    if (!/\d/.test(s)) continue;
    const temV = s.includes(','), temP = s.includes('.');
    if (temV && temP) (s.lastIndexOf(',') > s.lastIndexOf('.') ? br++ : us++);
    else if (temV) { if (/,\d{1,2}$/.test(s)) br++; else if (/^\d{1,3}(,\d{3})+$/.test(s)) us += 0.5; }
    else if (temP) { if (/\.\d{1,2}$/.test(s)) us++; else if (/^\d{1,3}(\.\d{3})+$/.test(s)) br += 0.5; }
  }
  return us > br ? 'us' : 'br';
}

/**
 * Valor -> centavos com sinal, no formato do arquivo. Negativo: "-" antes ou depois, "−", parênteses, "D" no fim.
 * "C" no fim = crédito (positivo). Lança erro se não for um valor.
 */
export function lerValorFmt(txt, fmt = 'br') {
  let s = String(txt ?? '').trim().replace(/\u2212/g, '-').replace(/\u00a0/g, ' ');
  if (!s) throw new Error('valor vazio');
  let neg = false;
  if (/\d\s*D$/i.test(s)) { neg = true; s = s.replace(/\s*D$/i, ''); } else if (/\d\s*C$/i.test(s)) s = s.replace(/\s*C$/i, '');
  s = s.trim();
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1).trim(); } else if (s.endsWith('+')) s = s.slice(0, -1).trim();
  // sinal antes ou depois do símbolo da moeda: "-R$ 2.500,00" e "R$ -2.500,00"
  for (let k = 0; k < 2; k++) {
    if (s.startsWith('-')) { neg = !neg; s = s.slice(1).trim(); } else if (s.startsWith('+')) s = s.slice(1).trim();
    s = s.replace(/^(R\$|US\$|RS|\$)\s*/i, '');
  }
  s = s.replace(/[\s']/g, '');
  if (!/^\d[\d.,]*$/.test(s)) throw new Error(`valor inválido: ${txt}`);
  // separador decimal: o do formato do arquivo, se tiver 1-2 casas depois; senão o outro (arquivo misturado);
  // com 3 casas depois, é milhar ("1.234" = mil duzentos e trinta e quatro)
  const dec = fmt === 'us' ? '.' : ',', outro = dec === ',' ? '.' : ',';
  const casas = (ch) => { const p = s.lastIndexOf(ch); return p < 0 ? -1 : s.length - p - 1; };
  let sep = null;
  if (casas(dec) === 1 || casas(dec) === 2) sep = dec;
  else if ((casas(outro) === 1 || casas(outro) === 2) && s.indexOf(outro) === s.lastIndexOf(outro)) sep = outro;
  let inteiro = s, frac = '';
  if (sep) { const p = s.lastIndexOf(sep); inteiro = s.slice(0, p); frac = s.slice(p + 1); }
  inteiro = inteiro.replace(/[.,]/g, '');
  if (!/^\d+$/.test(inteiro || '0') || !/^\d*$/.test(frac)) throw new Error(`valor inválido: ${txt}`);
  const c = Number(inteiro || 0) * 100 + Number((frac + '00').slice(0, 2));
  return neg ? -c : c;
}

/** O valor traz sinal de negativo explícito (para decidir crédito/débito)? */
export const temSinalNegativo = (txt) => {
  const s = String(txt || '').trim().replace(/\u2212/g, '-');
  return /^\(.*\)$/.test(s) || /^-|^R\$\s*-|-$|\d\s*D$/i.test(s);
};

// ------------------------------------------------------------------------------------------------- datas
/**
 * Referência de datas do documento: {ano, mes} da fatura/vencimento/período/emissão (para datas sem ano).
 * Procura no texto: "FATURA JAN 27", "Vencimento 10/01/2027", "até 06/12/2026", "Emitido em 06/12/2026" e, por fim,
 * a maior data completa do texto.
 */
export function referenciaDoDocumento(texto) {
  const t = normalizar(texto);
  let m = t.match(/FATURA\s*(?:DE\s*)?(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)[A-Z]*\.?\s*(?:\/|DE\s*)?\s*(\d{4}|\d{2})\b/);
  if (m) return { ano: ano4(m[2]), mes: MESES.indexOf(m[1]) + 1, fonte: 'fatura' };
  m = t.match(/VENCIMENTO[^0-9]{0,40}(\d{2})\/(\d{2})\/(\d{4}|\d{2})/);
  if (m) return { ano: ano4(m[3]), mes: +m[2], dia: +m[1], fonte: 'vencimento' };
  m = t.match(/(?:PERIODO|ATE|A)\s*:?\s*\d{2}\/\d{2}\/\d{2,4}\s*(?:A|ATE)\s*(\d{2})\/(\d{2})\/(\d{4}|\d{2})/) || t.match(/\bATE\s*(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return { ano: ano4(m[3]), mes: +m[2], dia: +m[1], fonte: 'periodo' };
  m = t.match(/EMITIDO EM:?\s*(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return { ano: +m[3], mes: +m[2], dia: +m[1], fonte: 'emissao' };
  let maior = null;
  for (const x of t.matchAll(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g)) {
    const iso = isoDe(+x[3], +x[2], +x[1]);
    if (iso && (!maior || iso > maior)) maior = iso;
  }
  for (const x of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const iso = isoDe(+x[1], +x[2], +x[3]);
    if (iso && (!maior || iso > maior)) maior = iso;
  }
  if (maior) return { ano: +maior.slice(0, 4), mes: +maior.slice(5, 7), dia: +maior.slice(8, 10), fonte: 'maior_data' };
  return null;
}
const ano4 = (a) => (String(a).length === 2 ? 2000 + Number(a) : Number(a));

/** Ano de uma data sem ano: o do documento; mês depois do mês de referência = ano anterior. */
const anoPelaReferencia = (mes, ref) => (mes > ref.mes ? ref.ano - 1 : ref.ano);

/**
 * Lê uma data em vários formatos. Devolve {data: 'AAAA-MM-DD', semAno: bool} ou null (não é data).
 * ref: {ano, mes} do documento (datas sem ano); sem ref, usa o mês de hoje.
 */
export function lerDataFlex(txt, ref = null) {
  // "Ant. 21/nov" (anterior), "03 de dez*" (data incerta), "09/10 dez" (entre dois dias): fica com a data escrita
  const s = normalizar(String(txt || '')).replace(/\s+/g, ' ').trim().replace(/^ANT\.?\s*/, '').replace(/\s*\*+$/, '')
    .replace(/^(\d{1,2})\/\d{1,2} ([A-Z]{3})/, '$1 $2');
  if (!s || s.length > 30) return null;
  const r = ref || { ano: new Date().getFullYear(), mes: new Date().getMonth() + 1 };
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/))) return ok(+m[1], +m[2], +m[3], false);
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?: .*)?$/))) return ok(ano4(m[3]), +m[2], +m[1], false);
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})$/))) return ok(anoPelaReferencia(+m[2], r), +m[2], +m[1], true);
  if ((m = s.match(/^(\d{1,2})(?: DE | |\/|-|)([A-Z]{3})[A-Z]*\.?(?:(?: DE | |\/|-)(\d{4}|\d{2}))?$/))) {
    const mes = mesDoNome(m[2]);
    if (!mes) return null;
    return m[3] ? ok(ano4(m[3]), mes, +m[1], false) : ok(anoPelaReferencia(mes, r), mes, +m[1], true);
  }
  return null;
}
function ok(a, m, d, semAno) {
  const iso = isoDe(a, m, d);
  return iso ? { data: iso, semAno } : null;
}

/** Soma meses a uma data, com o dia limitado ao fim do mês (parcela k = compra + k-1 meses). */
export function somaMesesIso(iso, n) {
  const a = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + n, d = +iso.slice(8, 10);
  const ano = a + Math.floor(m / 12), mes = ((m % 12) + 12) % 12 + 1;
  const ult = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(d, ult)).padStart(2, '0')}`;
}

// ------------------------------------------------------------------------------------- crédito x débito
// Fatura do cartão: valores positivos são gastos; estes são créditos (mesmo sem sinal).
const PALAVRAS_CREDITO_CARTAO = /\b(ESTORNO|ESTORNADO|DEVOLUCAO|DEVOLVIDO|CREDITO (?:DE|POR|REF|EM)|CREDITO$|REEMBOLSO|CASHBACK|PAGAMENTO|PGTO|PAGTO|ANULACAO|CANCELAMENTO)\b/;
export const ehPagamentoDeFatura = (desc) => /\b(PAGAMENTO|PGTO|PAGTO)\b/.test(normalizar(desc))
  && !/\b(BOLETO|CONTA|TITULO|PIX|TRIBUTO|IMPOSTO|DARF|GPS)\b/.test(normalizar(desc));
export const pareceCreditoNoCartao = (desc) => PALAVRAS_CREDITO_CARTAO.test(normalizar(desc));

// ---------------------------------------------------------------------------------------------- parcela
/**
 * Parcela no texto: "Parcela 2 de 4", "PARC 02/04", "2/4", "02 de 04", "02/04" no fim (só em cartão). Devolve
 * {k, n, resto} (resto = texto sem o marcador) ou null.
 */
export function extrairParcela(txt, { noFim = true } = {}) {
  const s = String(txt || '');
  const n = normalizar(s);
  const valido = (k, t) => t >= 2 && t <= 99 && k >= 1 && k <= t;
  let m = n.match(/\bPARC(?:ELA|ELAS|\.)?\s*(\d{1,2})\s*(?:DE|\/|-)\s*(\d{1,2})\b/);
  if (m && valido(+m[1], +m[2])) return { k: +m[1], n: +m[2], resto: s.replace(/\s*\bparc(?:ela|elas|\.)?\s*\d{1,2}\s*(?:de|\/|-)\s*\d{1,2}\b/i, '').trim() };
  m = n.match(/^(\d{1,2})\s*(?:DE|\/)\s*(\d{1,2})$/);
  if (m && valido(+m[1], +m[2])) return { k: +m[1], n: +m[2], resto: '' };
  if (noFim) {
    m = s.trim().match(/\s(\d{2})\/(\d{2})$/);
    if (m && valido(+m[1], +m[2])) return { k: +m[1], n: +m[2], resto: s.trim().slice(0, -m[0].length).trim() };
  }
  return null;
}

/** Descrição com a parcela no padrão do app ("LOJA 02/04"): é o que as parcelas futuras usam. */
export const comParcela = (desc, p) => (p ? `${desc} ${String(p.k).padStart(2, '0')}/${String(p.n).padStart(2, '0')}` : desc);

// ----------------------------------------------------------------------------------------------- cartão
/** Final do cartão (só os 4 últimos dígitos, nunca o número inteiro) e tipo (físico/virtual). */
export function extrairCartao(...textos) {
  const t = normalizar(textos.filter(Boolean).join(' '));
  let final = null;
  const m = t.match(/(?:FINAL|TERMINADO EM|\*{2,}|•{2,}|X{4})\s*(\d{4})\b/) || (textos[0] ? normalizar(textos[0]).match(/^\D*(\d{4})\D*$/) : null);
  if (m) final = m[1];
  const tipo = /\bVIRTUAL\b/.test(t) ? 'virtual' : /\bFISICO\b|\bPLASTICO\b/.test(t) ? 'fisico' : /\bADICIONAL\b/.test(t) ? 'adicional' : null;
  return { final, tipo };
}

// ----------------------------------------------------------------------------------------------- cidade
// Cidades mais comuns nas faturas (capitais, Grande SP/ABC, interior de SP). Sem acento.
export const CIDADES = [
  'SAO PAULO', 'SANTO ANDRE', 'SAO BERNARDO DO CAMPO', 'SAO CAETANO DO SUL', 'DIADEMA', 'MAUA', 'RIBEIRAO PIRES',
  'RIO GRANDE DA SERRA', 'GUARULHOS', 'OSASCO', 'BARUERI', 'CARAPICUIBA', 'COTIA', 'TABOAO DA SERRA', 'EMBU DAS ARTES',
  'ITAPECERICA DA SERRA', 'MOGI DAS CRUZES', 'SUZANO', 'ITAQUAQUECETUBA', 'FERRAZ DE VASCONCELOS', 'POA', 'ARUJA',
  'SANTANA DE PARNAIBA', 'FRANCISCO MORATO', 'FRANCO DA ROCHA', 'CAIEIRAS', 'JUNDIAI', 'CAMPINAS', 'SANTOS',
  'SAO VICENTE', 'PRAIA GRANDE', 'GUARUJA', 'CUBATAO', 'MONGAGUA', 'ITANHAEM', 'PERUIBE', 'BERTIOGA', 'UBATUBA',
  'CARAGUATATUBA', 'SAO SEBASTIAO', 'ILHABELA', 'SOROCABA', 'SAO JOSE DOS CAMPOS', 'TAUBATE', 'JACAREI',
  'RIBEIRAO PRETO', 'PIRACICABA', 'BAURU', 'SAO JOSE DO RIO PRETO', 'ATIBAIA', 'BRAGANCA PAULISTA', 'INDAIATUBA',
  'AMERICANA', 'VALINHOS', 'VINHEDO', 'HORTOLANDIA', 'SUMARE', 'LIMEIRA', 'RIO CLARO', 'SAO CARLOS', 'ARARAQUARA',
  'APARECIDA', 'CAMPOS DO JORDAO', 'RIO DE JANEIRO', 'NITEROI', 'BELO HORIZONTE', 'CURITIBA', 'PORTO ALEGRE',
  'FLORIANOPOLIS', 'SALVADOR', 'RECIFE', 'FORTALEZA', 'BRASILIA', 'GOIANIA', 'MANAUS', 'BELEM', 'NATAL',
  'JOAO PESSOA', 'MACEIO', 'ARACAJU', 'TERESINA', 'SAO LUIS', 'CUIABA', 'CAMPO GRANDE', 'VITORIA', 'PALMAS',
  'PORTO VELHO', 'RIO BRANCO', 'BOA VISTA', 'MACAPA', 'UBERLANDIA', 'JOINVILLE', 'LONDRINA', 'MARINGA',
  'FOZ DO IGUACU', 'BALNEARIO CAMBORIU', 'GRAMADO', 'PORTO SEGURO', 'CABO FRIO', 'PETROPOLIS',
];
const semEspaco = (s) => s.replace(/[^A-Z0-9]/g, '');
const MIN_TRUNCADA = 8; // cidade cortada pela largura da coluna ("SAO CAETANO D")

/**
 * Separa estabelecimento e cidade grudados na fatura do cartão. Só separa com segurança: a cidade precisa vir
 * colada no nome (sem espaço) ou seguida do país ("BRA"/"BR"); cidade cortada no fim também vale (8+ letras).
 * Devolve {estabelecimento, cidade} (cidade null quando não separou). `extras`: cidades aprendidas.
 */
export function separarCidade(desc, extras = []) {
  const original = String(desc || '').trim();
  let n = normalizar(original);
  // mapa: índice em n sem espaços -> índice no original normalizado
  let pais = false;
  const mp = n.match(/(?:\s?)(BRA|BR)$/);
  if (mp && n.length > 6) { n = n.slice(0, -mp[1].length).trimEnd(); pais = true; }
  const ns = semEspaco(n);
  const cidades = [...new Set([...CIDADES, ...extras.map((c) => normalizar(c))])];
  let melhor = null;
  for (const c of cidades) {
    const cs = semEspaco(c);
    for (let L = cs.length; L >= Math.min(cs.length, MIN_TRUNCADA); L--) {
      const pedaco = cs.slice(0, L);
      if (ns.length > pedaco.length + 1 && ns.endsWith(pedaco)) {
        if (!melhor || L > melhor.L) melhor = { L, cidade: c, completa: L === cs.length };
        break;
      }
    }
  }
  if (!melhor) return { estabelecimento: original, cidade: null };
  // posição do corte no texto normalizado (contando só letras/dígitos)
  let restantes = ns.length - melhor.L, corte = 0;
  while (corte < n.length && restantes > 0) { if (/[A-Z0-9]/.test(n[corte])) restantes--; corte++; }
  while (corte < n.length && !/[A-Z0-9]/.test(n[corte])) corte++;
  const grudada = corte > 0 && /[A-Z0-9]/.test(n[corte - 1]);
  if (!grudada && !pais) return { estabelecimento: original, cidade: null };
  // mesmo corte no texto original (que pode ter acentos/minúsculas): normalizar() preserva o tamanho por caractere
  // nos casos comuns; quando não preserva, devolve a versão normalizada.
  const orig = original.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  const estab = (orig.length === normalizar(original).length ? orig.slice(0, corte) : n.slice(0, corte)).trim();
  if (estab.replace(/[^A-Za-z0-9]/g, '').length < 2) return { estabelecimento: original, cidade: null };
  return { estabelecimento: estab, cidade: melhor.cidade };
}

// --------------------------------------------------------------------------------- linhas que não entram
const RE_SALDO = /^(SALDO|SDO)\b|\bSALDO (ANTERIOR|DO DIA|FINAL|EM CONTA|DISPONIVEL|BLOQUEADO|TOTAL|INICIAL|ATUAL)\b|^S A L D O/;
const RE_TOTAL = /\b(SUB ?TOTAL|TOTAL|LANCAMENTOS ATUAIS|TOTAL DA FATURA|VALOR TOTAL|SOMA|LANCAMENTOS NO CARTAO)\b/;
const RE_RODAPE = /\b(PAGINA|PAG\.?)\s*\d+\s*(DE|\/)\s*\d+\b|\bOUVIDORIA\b|\bSAC\b|CENTRAL DE ATENDIMENTO|\bWWW\.|\bHTTPS?:|\bDEFICIENTES? AUDITIVOS?\b|\bCNPJ\b.*\bS\.?A\.?\b|EMITIDO EM|POSICAO CONSOLIDADA|\b0800\b|\b4004\b|\b3003\b/;

/** Motivo para uma linha com valor não ser lançamento (saldo, total...), ou null. */
export function motivoDescarte(texto) {
  const t = normalizar(texto);
  if (RE_SALDO.test(t)) return 'saldo';
  if (RE_TOTAL.test(t)) return 'total';
  if (RE_RODAPE.test(t)) return 'rodape';
  return null;
}
export const MOTIVOS = {
  saldo: 'linha de saldo', total: 'total/subtotal', rodape: 'rodapé ou dados do banco', cabecalho: 'cabeçalho',
  sem_valor: 'sem valor', sem_data: 'sem data', data_invalida: 'data inválida', valor_invalido: 'valor inválido',
  outro_cartao: 'de outro cartão', vazia: 'linha vazia', futuro: 'lançamento futuro (vai para a Previsão)',
};

/** Resumo das linhas descartadas por motivo: [{motivo, texto, quantas, exemplos}]. */
export function resumoDescartes(descartadas) {
  const por = new Map();
  for (const d of descartadas) {
    const x = por.get(d.motivo) || { motivo: d.motivo, texto: MOTIVOS[d.motivo] || d.motivo, quantas: 0, exemplos: [] };
    x.quantas++;
    if (x.exemplos.length < 3 && d.linha) x.exemplos.push(String(d.linha).slice(0, 120));
    por.set(d.motivo, x);
  }
  return [...por.values()].sort((a, b) => b.quantas - a.quantas);
}

/** Confere a soma dos lançamentos com o total/subtotal impresso. Devolve um aviso ou null. */
export function conferirTotais(totais, transacoes, tipoConta) {
  if (!totais.length) return null;
  const saidas = transacoes.filter((t) => t.valor < 0).reduce((a, t) => a - t.valor, 0);
  const entradas = transacoes.filter((t) => t.valor > 0).reduce((a, t) => a + t.valor, 0);
  // fatura: total = compras − estornos (o pagamento da fatura anterior não entra no total)
  const estornos = transacoes.filter((t) => t.valor > 0 && !ehPagamentoDeFatura(t.descricao)).reduce((a, t) => a + t.valor, 0);
  const candidatos = tipoConta === 'cartao' ? [saidas, saidas - entradas, saidas - estornos] : [saidas, entradas, entradas - saidas, saidas - entradas];
  const brl = (c) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const tot of totais) if (candidatos.some((c) => Math.abs(Math.abs(c) - Math.abs(tot.valor)) <= 1)) return null;
  const t = totais[totais.length - 1];
  return `ATENÇÃO: o documento diz ${t.rotulo || 'total'} R$ ${brl(Math.abs(t.valor))}, mas a soma dos lançamentos lidos dá R$ ${brl(tipoConta === 'cartao' ? saidas : saidas)} de saídas e R$ ${brl(entradas)} de entradas. Confira se falta alguma linha.`;
}

// --------------------------------------------------------------------------------- tipo do documento
/** O texto é de fatura de cartão, de extrato de conta, ou não dá para saber (null)? */
export function tipoDoDocumento(texto) {
  const t = normalizar(texto);
  const cartao = (t.match(/\bFATURA\b|\bCARTAO\b|\bVENCIMENTO\b|\bLIMITE (DE CREDITO|DISPONIVEL|TOTAL)\b|\bPAGAMENTO MINIMO\b|\bPARCELA\b|\bESTABELECIMENTO\b|\bTITULAR\b/g) || []).length;
  const conta = (t.match(/\bEXTRATO\b|\bSALDO (ANTERIOR|DO DIA|EM CONTA)\b|\bCONTA CORRENTE\b|\bAGENCIA\b|\bPIX (ENVIADO|RECEBIDO)\b|\bTED\b|\bDOC\b/g) || []).length;
  if (cartao >= 2 && cartao > conta) return 'cartao';
  if (conta >= 2 && conta > cartao) return 'conta';
  return null;
}
