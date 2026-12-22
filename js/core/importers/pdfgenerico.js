// Leitor GENÉRICO de PDF (e do texto vindo do OCR): sem layout de banco.
// Entrada: páginas com "palavras" posicionadas {text, x0, x1, top} (pdf.js ou OCR).
// 1. Modo tabela: acha uma linha de cabeçalho com nomes conhecidos (Data, Lançamento, Valor, Parcelamento...);
//    as colunas são as posições x do cabeçalho; linha sem data e sem valor continua a de cima (descrição ou
//    "Parcela 2" / "de 4" em duas linhas). O cabeçalho repetido em cada página é ignorado.
// 2. Modo linha: reconhece "data + descrição + valor" em cada linha, mesmo sem cabeçalho; um 2º valor no fim é o
//    saldo; linha sem data com valor logo depois de um lançamento usa a data de cima (extrato que só mostra o dia
//    uma vez); linha só de texto continua a descrição.
// As linhas viram uma tabela e seguem pelo leitor universal (lerPlanilha): formato dos números, sinal, parcelas,
// cartão, cidade grudada, linhas de saldo/total/rodapé descartadas com motivo e conferência com o total impresso.
import { ErroImportacao } from '../util.js';
import { lerDataFlex, lerValorFmt, detectarFormatoNumerico, motivoDescarte, pareceDinheiro, referenciaDoDocumento, tipoDoDocumento } from './comum.js';
import { CAMPOS, lerPlanilha, SINONIMOS } from './planilha.js';
import { normalizar } from '../util.js';

const nc = (s) => normalizar(s).toLowerCase().replace(/[º°.:]/g, '').replace(/\s+/g, ' ').trim();

/** Agrupa palavras em linhas (mesma altura) e junta "R$" / "-" / "D" ao número vizinho. */
export function linhasDasPalavras(palavras, tolerancia = 3) {
  const ord = [...palavras].sort((a, b) => a.top - b.top || a.x0 - b.x0);
  const linhas = [];
  for (const w of ord) {
    const ult = linhas.at(-1);
    if (ult && Math.abs(ult.top - w.top) <= tolerancia) ult.ws.push(w);
    else linhas.push({ top: w.top, ws: [w] });
  }
  for (const l of linhas) {
    l.ws.sort((a, b) => a.x0 - b.x0);
    const j = [];
    for (const w of l.ws) {
      const ant = j.at(-1);
      const num = /^[-−+(]?\d[\d.,]*\)?-?$/.test(w.text);
      if (ant && num && /^[-−]?(R\$|US\$|\$)[-−]?$|^[-−]$/.test(ant.text) && w.x0 - ant.x1 < 12) { ant.text += w.text; ant.x1 = w.x1; continue; }
      if (ant && /^[DC-]$/i.test(w.text) && /\d$/.test(ant.text) && w.x0 - ant.x1 < 8) { ant.text += ` ${w.text}`; ant.x1 = w.x1; continue; }
      j.push({ ...w });
    }
    l.ws = j;
    l.texto = j.map((w) => w.text).join(' ');
  }
  return linhas;
}

/** Junta palavras próximas em "segmentos" (células): o espaço entre colunas é bem maior que entre palavras. */
function segmentos(ws) {
  const out = [];
  for (const w of ws) {
    const ult = out.at(-1);
    const alt = Math.max(4, (w.x1 - w.x0) / Math.max(1, w.text.length) * 1.6); // ~ largura de 1,5 letra
    if (ult && w.x0 - ult.x1 < alt) { ult.text += ` ${w.text}`; ult.x1 = w.x1; } else out.push({ text: w.text, x0: w.x0, x1: w.x1 });
  }
  return out;
}

// Títulos de seção: "Lançamentos futuros" (não entram: vão para a Previsão) x "Lançamentos"/"Movimentação"
const RE_SECAO_FUTURA = /\b(FUTUROS?|AGENDAD[OA]S?|PROGRAMAD[OA]S?|A VENCER|PROXIMOS LANCAMENTOS|PROXIMAS FATURAS|SAIDAS FUTURAS|ENTRADAS FUTURAS)\b/;
const RE_SECAO_NORMAL = /^(LANCAMENTOS|MOVIMENTACAO|MOVIMENTACOES|EXTRATO|HISTORICO|TRANSACOES|COMPRAS|DESPESAS)\b/;
function secaoDaLinha(texto, atual) {
  const t = normalizar(texto);
  if (RE_SECAO_FUTURA.test(t) && t.length < 60) return 'futura';
  if (RE_SECAO_NORMAL.test(t) && t.length < 60 && !/\d{2}\/\d{2}/.test(t)) return 'normal';
  return atual;
}

const campoDoNome = (t) => {
  const n = nc(t);
  for (const c of CAMPOS) if (SINONIMOS[c].includes(n)) return c;
  return null;
};

/**
 * Células do cabeçalho: junta palavras vizinhas que formam um nome conhecido ("VALOR EM R$", "Tipo do cartão");
 * o resto vira célula pelo espaço entre as palavras.
 */
function celulasCabecalho(ws) {
  const out = [];
  for (let i = 0; i < ws.length;) {
    let achou = 0;
    for (let n = Math.min(5, ws.length - i); n >= 1 && !achou; n--) {
      const grupo = ws.slice(i, i + n);
      if (grupo.some((w, k) => k && w.x0 - grupo[k - 1].x1 > 25)) continue;
      if (campoDoNome(grupo.map((w) => w.text).join(' '))) achou = n;
    }
    if (achou) {
      const g = ws.slice(i, i + achou);
      out.push({ text: g.map((w) => w.text).join(' '), x0: g[0].x0, x1: g.at(-1).x1, conhecido: true });
      i += achou;
    } else {
      const w = ws[i], ult = out.at(-1);
      if (ult && !ult.conhecido && w.x0 - ult.x1 < 6) { ult.text += ` ${w.text}`; ult.x1 = w.x1; } else out.push({ text: w.text, x0: w.x0, x1: w.x1 });
      i++;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------- modo tabela
function acharCabecalho(linhas) {
  let melhor = null;
  linhas.forEach((l, i) => {
    const segs = celulasCabecalho(l.ws);
    const campos = segs.map((s) => campoDoNome(s.text));
    const tem = (c) => campos.includes(c);
    const n = campos.filter(Boolean).length;
    if (tem('data') && (tem('valor') || tem('debito') || tem('credito')) && n >= 3 && (!melhor || n > melhor.n)) melhor = { i, segs, n };
  });
  return melhor;
}

function modoTabela(paginas) {
  const todas = paginas.flatMap((p, pg) => linhasDasPalavras(p.palavras).map((l) => ({ ...l, pg })));
  const cab = acharCabecalho(todas);
  if (!cab) return null;
  // a última coluna vai só um pouco além do cabeçalho: o que está mais à direita é outro quadro (limites, resumo)
  const ultimo = cab.segs.at(-1);
  const cols = cab.segs.map((s, k) => ({ nome: s.text, x0: s.x0, fim: k + 1 < cab.segs.length ? cab.segs[k + 1].x0 : ultimo.x1 + Math.max(40, ultimo.x1 - ultimo.x0) }));
  const assinatura = cab.segs.map((s) => nc(s.text)).join('|');
  const iDesc = cab.segs.findIndex((s) => campoDoNome(s.text) === 'descricao');
  const colunaDe = (w) => {
    let melhor = 0, sobra = -Infinity;
    cols.forEach((c, k) => {
      const ini = k === 0 ? -Infinity : c.x0 - 3;
      const ov = Math.min(w.x1, c.fim - 3) - Math.max(w.x0, ini);
      if (ov > sobra) { sobra = ov; melhor = k; }
    });
    return melhor;
  };
  const linhas = [cab.segs.map((s) => s.text)];
  const iData = cab.segs.findIndex((s) => campoDoNome(s.text) === 'data');
  const iValores = cab.segs.map((s, k) => (['valor', 'debito', 'credito', 'saldo'].includes(campoDoNome(s.text)) ? k : -1)).filter((k) => k >= 0);
  // valor alinhado à direita: vai para a coluna de valor cujo cabeçalho está mais perto (pela borda esquerda ou direita)
  const colunaDoValor = (w) => iValores.reduce((a, k) => {
    const d = Math.min(Math.abs(w.x1 - cab.segs[k].x1), Math.abs(w.x0 - cab.segs[k].x0));
    return !a || d < a.d ? { k, d } : a;
  }, null);
  const futuras = [cab.segs.map((s) => s.text)];
  let ultima = null, pagina = null, depoisDoCabecalho = false, secao = 'normal';
  // seção da linha do cabeçalho (o 1º cabeçalho pode estar dentro de "Lançamentos futuros")
  for (const l of todas.slice(0, cab.i)) secao = secaoDaLinha(l.texto, secao);
  for (const l of todas.slice(cab.i + 1)) {
    if (l.pg !== pagina) { pagina = l.pg; ultima = null; depoisDoCabecalho = l.pg === todas[cab.i].pg; }
    const segs = celulasCabecalho(l.ws);
    if (segs.map((s) => nc(s.text)).join('|') === assinatura) { depoisDoCabecalho = true; ultima = null; continue; } // cabeçalho repetido
    if (!depoisDoCabecalho) continue; // topo da página seguinte (antes do cabeçalho repetido)
    const nova = secaoDaLinha(l.texto, secao);
    if (nova !== secao && !l.ws.some((w) => pareceDinheiro(w.text))) { secao = nova; ultima = null; continue; }
    // outro cabeçalho (outra tabela, ex. "Pagamentos e créditos"): não junta com a linha de cima
    if (segs.filter((s) => campoDoNome(s.text)).length >= 2 && segs.some((s) => campoDoNome(s.text) === 'data')) { ultima = null; linhas.push(segs.map(() => '')); continue; }
    const row = cols.map(() => '');
    for (const w of l.ws) {
      if (w.x0 > cols.at(-1).fim) continue; // fora da tabela
      const dinheiro = pareceDinheiro(w.text);
      const k = dinheiro && iValores.length ? colunaDoValor(w).k : colunaDe(w);
      if (!dinheiro && iValores.includes(k) && row[k] && pareceDinheiro(row[k])) continue; // texto depois do valor: outro quadro
      if (dinheiro && iValores.includes(k) && row[k] && pareceDinheiro(row[k])) continue; // 2º valor na mesma coluna
      row[k] = row[k] ? `${row[k]} ${w.text}` : w.text;
    }
    const temData = !!lerDataFlex(row[iData] || '');
    const temValor = iValores.some((k) => pareceDinheiro(row[k]));
    if (!temData && !temValor && ultima && !motivoDescarte(l.texto) && l.top - ultima.top < 30) {
      row.forEach((t, k) => {
        if (!t || iValores.includes(k)) return; // texto na coluna do valor: é de outro quadro ao lado
        if (k === iDesc && /^[A-ZÀ-Ú]+\s*\.\S/.test(t)) return; // 2ª linha da fatura: ramo e cidade
        ultima.row[k] = ultima.row[k] ? `${ultima.row[k]} ${t}` : t;
      });
      ultima.top = l.top;
      continue;
    }
    (secao === 'futura' && (temData || temValor) ? futuras : linhas).push(row);
    ultima = temData || temValor ? { row, top: l.top } : null;
  }
  return { linhas, futuras, modo: 'tabela' };
}

// ---------------------------------------------------------------------------------------- modo linha
const RE_DATA_INICIO = /^(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\s*(?:de\s+)?(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?(?:\s*(?:de\s+)?\d{4})?)\b/i;

function modoLinha(paginas, ref) {
  const todas = paginas.flatMap((p, pg) => linhasDasPalavras(p.palavras).map((l) => ({ ...l, pg })));
  // tabelas lado a lado (fatura em 2 colunas): uma linha com "data ... valor data ... valor" vira duas
  const partes = [];
  let secao = 'normal';
  for (const l of todas) {
    secao = l.ws.some((w) => pareceDinheiro(w.text)) ? secao : secaoDaLinha(l.texto, secao);
    let atual = [];
    const pedacos = [];
    l.ws.forEach((w, k) => {
      const ehData = RE_DATA_INICIO.test(w.text) && lerDataFlex(w.text, ref) && /\d{1,2}[/.-]\d{1,2}/.test(w.text);
      const antDinheiro = k > 0 && pareceDinheiro(l.ws[k - 1].text);
      if (ehData && atual.length && antDinheiro) { pedacos.push(atual); atual = []; }
      atual.push(w);
    });
    pedacos.push(atual);
    for (const ws of pedacos) partes.push({ ...l, ws, texto: ws.map((w) => w.text).join(' '), secao });
  }
  // 1ª passada: o que cada linha tem
  const info = partes.map((l) => {
    const ws = l.ws;
    // o 1º grupo de valores depois da descrição; o que vem depois é de outro quadro (ex.: "Limite total 2.000,00")
    let ini = ws.findIndex((w, i) => i > 0 && pareceDinheiro(w.text));
    if (ini < 0) ini = ws.length;
    const valores = [];
    for (let i = ini; i < ws.length && pareceDinheiro(ws[i].text) && valores.length < 3; i++) valores.push(ws[i]);
    const resto = ws.slice(0, ini).map((w) => w.text).join(' ');
    const md = resto.match(RE_DATA_INICIO);
    const data = md && lerDataFlex(md[1], ref) ? md[1] : null;
    let desc = data ? resto.slice(md[0].length).trim() : resto.trim();
    // 2ª data logo depois (data do lançamento + data do movimento): fica com a 1ª
    const md2 = desc.match(RE_DATA_INICIO);
    if (data && md2 && lerDataFlex(md2[1], ref)) desc = desc.slice(md2[0].length).trim();
    return { l, data, desc, valores };
  });
  // coluna do saldo: a maioria das linhas com data tem 2 valores no fim
  const comData = info.filter((x) => x.data && x.valores.length);
  const comDois = comData.filter((x) => x.valores.length >= 2);
  const temSaldo = comDois.length >= Math.max(2, comData.length * 0.5);
  const xSaldo = temSaldo ? mediana(comDois.map((x) => x.valores.at(-1).x1)) : null;
  const xValor = comData.length ? mediana(comData.map((x) => x.valores.at(temSaldo && x.valores.length >= 2 ? -2 : -1).x1)) : null;
  const futuras = [linhasCab()];
  function linhasCab() { return ['Data', 'Descrição', 'Valor', ...(temSaldo ? ['Saldo'] : [])]; }
  const linhas = [linhasCab()];
  let ultima = null, dataAnterior = null, herdadas = 0, pagina = null;
  for (const x of info) {
    if (x.l.pg !== pagina) { pagina = x.l.pg; ultima = null; }
    let valor = '', saldo = '';
    if (x.valores.length >= 2 && temSaldo) { valor = x.valores.at(-2).text; saldo = x.valores.at(-1).text; }
    else if (x.valores.length) {
      const v = x.valores.at(-1);
      if (temSaldo && Math.abs(v.x1 - xSaldo) < 15) saldo = v.text; else valor = v.text;
    }
    if (x.data && (valor || saldo || x.desc)) {
      if (!valor && !saldo) { ultima = { row: [x.data, x.desc, '', ...(temSaldo ? [''] : [])], top: x.l.top, pendente: true }; continue; }
      const row = [x.data, x.desc, valor, ...(temSaldo ? [saldo] : [])];
      if (ultima?.pendente) row[1] = [ultima.row[1], x.desc].filter(Boolean).join(' '); // data e descrição numa linha, valor na outra
      if (x.l.secao === 'futura') { futuras.push(row); ultima = null; continue; }
      linhas.push(row); ultima = { row, top: x.l.top }; dataAnterior = x.data;
      continue;
    }
    const alinhado = valor && xValor !== null && Math.abs(x.valores.at(temSaldo && x.valores.length >= 2 ? -2 : -1).x1 - xValor) < 12;
    if (!x.data && valor && alinhado && x.desc && !motivoDescarte(x.desc) && dataAnterior && ultima && x.l.top - ultima.top < 40) {
      // mesmo dia do lançamento de cima (o extrato mostra a data uma vez só)
      const row = [dataAnterior, x.desc, valor, ...(temSaldo ? [saldo] : [])];
      linhas.push(row); ultima = { row, top: x.l.top }; herdadas++;
      continue;
    }
    if (!x.data && !x.valores.length && x.desc && ultima && !ultima.pendente && x.l.top - ultima.top < 26 && !motivoDescarte(x.desc)) {
      // 2ª linha da fatura com ramo e cidade ("ALIMENTAÇÃO .SAO PAULO"): não entra na descrição
      if (!/^[A-ZÀ-Ú]+\s*\.\S/.test(x.desc)) ultima.row[1] = `${ultima.row[1]} ${x.desc}`.trim(); // descrição em 2 linhas
      ultima.top = x.l.top;
      continue;
    }
    if (x.valores.length) linhas.push([x.data || '', x.desc || x.l.texto, valor || saldo, ...(temSaldo ? [valor ? saldo : ''] : [])]);
    else if (ultima && !ultima.pendente) ultima = null;
  }
  return { linhas, futuras, modo: 'linha', herdadas, temSaldo };
}

const mediana = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** Extrato sem sinal nos valores, mas com saldo: o sinal sai da diferença entre os saldos. */
function sinalPeloSaldo(linhas, fmt) {
  const corpo = linhas.slice(1);
  const temNegativo = corpo.some((r) => /^-|^\(|-$|−|\bD$/i.test(String(r[2]).trim()) || /R\$\s*-/.test(r[2]));
  if (temNegativo) return 0;
  let ant = null, trocados = 0, conferidos = 0;
  for (const r of corpo) {
    let s = null, v = null;
    try { s = r[3] ? lerValorFmt(r[3], fmt) : null; } catch { s = null; }
    try { v = r[2] ? lerValorFmt(r[2], fmt) : null; } catch { v = null; }
    if (ant !== null && s !== null && v !== null && !motivoDescarte(r[1])) {
      if (Math.abs(ant - v - s) <= 1 && Math.abs(ant + v - s) > 1) { r[2] = `-${String(r[2]).trim()}`; trocados++; }
      conferidos++;
    }
    if (s !== null) ant = s;
  }
  return conferidos ? trocados : 0;
}

/**
 * Lê um PDF (ou OCR) sem layout conhecido. paginas: [{palavras, texto}]. opts: {tipoConta, mapeamento, modelos,
 * cidades, origem: 'pdf'|'ocr'}.
 */
export function lerPdfGenerico(paginas, opts = {}) {
  const texto = paginas.map((p) => p.texto || p.palavras.map((w) => w.text).join(' ')).join('\n');
  const ref = referenciaDoDocumento(texto);
  const tipoTexto = tipoDoDocumento(texto);
  let tab = opts.mapeamento?.pdf === 'linha' ? null : modoTabela(paginas);
  let res = null;
  const avisos = [];
  const comum = { ...opts, formato: 'pdf', textoDocumento: texto, tipoArquivo: tipoTexto, tipoConta: opts.tipoConta };
  if (tab && tab.linhas.length > 1) {
    try { res = lerPlanilha(tab.linhas, { ...comum, mapeamento: opts.mapeamento?.pdf === 'tabela' ? opts.mapeamento : null }); } catch (e) { if (!e.detalhes?.precisa_mapeamento) throw e; res = null; }
  }
  if (!res || !res.transacoes.length) {
    const ln = modoLinha(paginas, ref);
    const fmt = detectarFormatoNumerico(ln.linhas.slice(1).flatMap((r) => r.slice(2)));
    const trocados = ln.temSaldo ? sinalPeloSaldo(ln.linhas, fmt) : 0;
    if (trocados) avisos.push(`${trocados} valor(es) sem sinal: o sinal veio da diferença entre os saldos.`);
    if (ln.herdadas) avisos.push(`${ln.herdadas} lançamento(s) sem data na linha: usei a data da linha de cima.`);
    const mp = opts.mapeamento?.pdf === 'linha' ? opts.mapeamento : { colunas: { data: 0, descricao: 1, valor: 2, ...(ln.temSaldo ? { saldo: 3 } : {}) }, cabecalho: 0 };
    tab = ln;
    if (ln.linhas.length <= 1) {
      throw new ErroImportacao('Não achei nenhuma linha com data e valor neste PDF.', { precisa_mapeamento: true, colunas: [], previa: previaTexto(paginas), ncol: 1, pdf: true, sem_linhas: true });
    }
    res = lerPlanilha(ln.linhas, { ...comum, mapeamento: mp });
    res.leitura.modo_pdf = 'linha';
  } else res.leitura.modo_pdf = 'tabela';
  // "Lançamentos futuros": não entram como lançamento; vão para a Previsão (como no leitor do Itaú)
  if (tab && tab.futuras && tab.futuras.length > 1) {
    try {
      const mpF = res.leitura.modo_pdf === 'linha' ? { colunas: res.leitura.colunas, cabecalho: 0 } : null;
      const f = lerPlanilha(tab.futuras, { ...comum, mapeamento: mpF, formatoNumero: res.leitura.formato_numero });
      res.futuros = f.transacoes.map((t) => ({ data: t.data, valor: t.valor, descricao: t.descricao, tipoTransacao: null }));
      if (res.futuros.length) avisos.push(res.tipoConta === 'cartao' || tipoTexto === 'cartao'
        ? `${res.futuros.length} linha(s) de "próximas faturas" não importada(s) (o app cria as parcelas sozinho).`
        : `${res.futuros.length} lançamento(s) futuro(s) não importado(s): vão para a Previsão.`);
      if (res.tipoConta === 'cartao' || tipoTexto === 'cartao') delete res.futuros;
    } catch { /* sem futuros legíveis */ }
  }
  res.avisos = [...avisos, ...res.avisos];
  res.fonte = opts.origem === 'ocr' ? 'auto-ocr' : 'auto-pdf';
  // o PDF diz o tipo (fatura ou extrato) quando o texto deixa claro
  if (!res.tipoConta && tipoTexto) res.tipoConta = tipoTexto;
  return res;
}

/** Prévia das linhas de texto do PDF (para a tela, quando nada foi reconhecido). */
export function previaTexto(paginas, max = 40) {
  return paginas.flatMap((p) => linhasDasPalavras(p.palavras)).slice(0, max).map((l) => [l.texto.slice(0, 160)]);
}
