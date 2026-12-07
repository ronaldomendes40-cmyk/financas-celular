// Leitores de extrato em PDF (com texto; PDF escaneado não é suportado).
// Cada layout de banco é um objeto {nome, reconhece(paginas), ler(paginas)} em LEITORES.
// Só a tabela de lançamentos é lida; cabeçalho (nome, CPF, agência, conta), saldos e rodapé
// são descartados.
import { ErroImportacao, parseData, parseValor } from '../util.js';

const DATA = /^\d{2}\/\d{2}\/\d{4}$/;
const DINHEIRO = /^-?[\d.]+,\d{2}$/;
// valor grudado no fim da palavra; sem sinal, não pode vir colado em dígito
const DINHEIRO_NO_FIM = /(?:(-)|(?<![\d.,]))(\d{1,3}(?:\.\d{3})*,\d{2})$/;

/** Converte os itens de texto do pdf.js em "palavras" com posição (x0, x1, top). */
export function palavrasDaPagina(itens, alturaPagina) {
  const palavras = [];
  for (const it of itens) {
    const str = it.str || '';
    if (!str.trim()) continue;
    const x0 = it.transform[4];
    const top = alturaPagina - it.transform[5];
    const larg = it.width || 0;
    const n = str.length || 1;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(str))) {
      palavras.push({
        text: m[0], top,
        x0: x0 + (larg * m.index) / n,
        x1: x0 + (larg * (m.index + m[0].length)) / n,
      });
    }
  }
  return palavras;
}

export function agruparLinhas(palavras, tolerancia = 3) {
  const ord = [...palavras].sort((a, b) => a.top - b.top || a.x0 - b.x0);
  const linhas = [];
  for (const w of ord) {
    const ult = linhas[linhas.length - 1];
    if (ult && Math.abs(ult[0].top - w.top) <= tolerancia) ult.push(w);
    else linhas.push([w]);
  }
  return linhas.map((l) => l.sort((a, b) => a.x0 - b.x0));
}

const texto = (linha) => linha.map((w) => w.text).join(' ');

function separaValorGrudado(linha, cols) {
  if (linha.some((w) => DINHEIRO.test(w.text) && cols.desc < w.x0 && w.x1 < cols.saldo)) return linha;
  const nova = [];
  for (const w of linha) {
    const m = w.text.match(DINHEIRO_NO_FIM);
    if (m && m.index > 0 && cols.valor - 10 < w.x1 && w.x1 < cols.saldo) {
      const corte = w.x0 + (w.x1 - w.x0) * (m.index / w.text.length);
      nova.push({ ...w, text: w.text.slice(0, m.index), x1: corte });
      nova.push({ ...w, text: (m[1] || '') + m[2], x0: corte });
    } else nova.push(w);
  }
  return nova;
}

export const LeitorItauContaCorrente = {
  nome: 'Itaú - conta corrente',

  reconhece(paginas) {
    return paginas.slice(0, 2).some((p) => {
      const t = p.texto.replace(/\s+/g, ' ');
      return t.includes('Extrato conta corrente') && t.includes('Lançamentos Descrição Valor');
    });
  },

  ler(paginas) {
    const transacoes = [];
    let ignorados = 0, falhas = 0;
    let modo = 'inicio';
    let cols = null;

    for (const pagina of paginas) {
      let atual = null;
      let ultimoTop = 0;
      for (let linha of agruparLinhas(pagina.palavras)) {
        const txt = texto(linha);
        if (txt.startsWith('Lançamentos futuros')) { modo = 'futuro'; continue; }
        if (txt === 'Lançamentos') { modo = 'normal'; continue; }
        if (txt.startsWith('Posição consolidada')) { modo = 'fim'; break; }
        if (txt.startsWith('Data Lançamentos Descrição Valor')) {
          const x = Object.fromEntries(linha.map((w) => [w.text, w.x0]));
          cols = { lanc: x['Lançamentos'], desc: x['Descrição'], valor: x.Valor, saldo: x.Saldo };
          continue;
        }
        if (!cols || modo === 'inicio' || modo === 'fim') continue;

        const primeira = linha[0];
        if (DATA.test(primeira.text) && primeira.x0 < cols.lanc) {
          atual = null;
          linha = separaValorGrudado(linha, cols);
          const valorW = linha.find((w) => DINHEIRO.test(w.text) && cols.desc < w.x0 && w.x1 < cols.saldo);
          if (!valorW) {
            if (linha.slice(1).some((w) => cols.lanc - 2 <= w.x0 && w.x0 < cols.valor)) falhas++;
            continue; // senão: linha só de saldo do dia
          }
          if (modo === 'futuro') { ignorados++; atual = 'pular'; ultimoTop = primeira.top; continue; }
          atual = {
            data: parseData(primeira.text),
            valor: parseValor(valorW.text),
            lanc: linha.filter((w) => cols.lanc - 2 <= w.x0 && w.x0 < cols.desc - 2).map((w) => w.text),
            desc: linha.filter((w) => w !== valorW && cols.desc - 2 <= w.x0 && w.x0 < valorW.x0).map((w) => w.text),
          };
          transacoes.push(atual);
          ultimoTop = primeira.top;
          continue;
        }
        // linha sem data: continuação da descrição
        if (atual && primeira.x0 >= cols.lanc - 2 && primeira.top - ultimoTop < 25) {
          ultimoTop = primeira.top;
          if (atual === 'pular') continue;
          for (const w of linha) {
            if (w.x0 < cols.desc - 2) atual.lanc.push(w.text);
            else if (w.x1 < cols.valor) atual.desc.push(w.text);
          }
        } else atual = null;
      }
      if (modo === 'fim') break;
    }
    const avisos = [];
    if (ignorados) avisos.push(`${ignorados} lançamento(s) futuro(s) ignorado(s).`);
    if (falhas) avisos.push(`ATENÇÃO: ${falhas} linha(s) do PDF não puderam ser lidas. Confira o extrato.`);
    return {
      transacoes: transacoes.map((t) => ({
        data: t.data, valor: t.valor,
        descricao: t.desc.join(' ') || t.lanc.join(' '),
        tipoTransacao: t.lanc.join(' ') || null, fitid: null,
      })),
      formato: 'pdf', tipoConta: 'conta', ignorados: ignorados + falhas, avisos,
    };
  },
};

/**
 * Fatura do cartão de crédito Itaú (layout "Lançamentos: compras e saques").
 * - Cabeçalho da tabela: DATA | ESTABELECIMENTO | VALOR EM R$ (pode haver duas tabelas lado a lado).
 * - Data sem ano (DD/MM): o ano vem do vencimento; mês depois do vencimento = ano anterior.
 * - Parcela k/n: data da compra + (k-1) meses (dataDaParcela).
 * - Valor positivo = gasto; com "-" = crédito/estorno.
 * - 2ª linha de cada compra (ramo/cidade) é ignorada; o quadro de limites ao lado também.
 * - "Compras parceladas - próximas faturas" é ignorado (ainda não foi cobrado).
 * - Confere a soma com "Lançamentos no cartão (final NNNN) TOTAL" e avisa se não bater.
 */
const DD_MM = /^(\d{2})\/(\d{2})$/;
const reais = (c) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const VALOR_CARTAO = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;

/**
 * Compra parcelada: a fatura mostra a data da COMPRA ("22/09 LOJA 03/04"). Para a parcela cair no mês
 * em que é cobrada, a parcela k fica k-1 meses depois da compra (dia limitado ao fim do mês).
 */
export function dataDaParcela(dataIso, descricao) {
  const m = /(?:^|\s)(\d{2})\/(\d{2})$/.exec(descricao.trim());
  if (!m) return dataIso;
  const [k, n] = [+m[1], +m[2]];
  if (k < 2 || n < 2 || k > n) return dataIso;
  let [a, me, di] = dataIso.split('-').map(Number);
  me += k - 1;
  a += Math.floor((me - 1) / 12);
  me = ((me - 1) % 12) + 1;
  di = Math.min(di, new Date(Date.UTC(a, me, 0)).getUTCDate());
  return `${a}-${String(me).padStart(2, '0')}-${String(di).padStart(2, '0')}`;
}

export const LeitorItauCartao = {
  nome: 'Itaú - fatura do cartão',

  reconhece(paginas) {
    const t = paginas.slice(0, 3).map((p) => p.texto).join(' ').replace(/\s+/g, ' ');
    return /DATA ESTABELECIMENTO VALOR EM R\$/.test(t) && /fatura/i.test(t);
  },

  vencimento(paginas) {
    const t = paginas.map((p) => p.texto).join(' ').replace(/\s+/g, ' ');
    const m = t.match(/Vencimento:? ?(\d{2})\/(\d{2})\/(\d{4})/) || t.match(/(?:Postagem|Emiss[ãa]o):? ?(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) throw new ErroImportacao('Não encontrei a data de vencimento da fatura.');
    return { mes: +m[2], ano: +m[3] };
  },

  ler(paginas) {
    const venc = this.vencimento(paginas);
    const transacoes = [];
    let ignorados = 0, falhas = 0;
    const avisos = [];
    for (const pagina of paginas) {
      const linhas = agruparLinhas(pagina.palavras);
      let colunas = []; // {data, estab, fim, futuro, soma}
      linhas.forEach((linha, i) => {
        // cabeçalhos da tabela (um ou dois na mesma linha)
        const cabs = [];
        linha.forEach((w, k) => {
          if (w.text === 'DATA' && linha[k + 1] && linha[k + 1].text === 'ESTABELECIMENTO') {
            const rs = linha.slice(k).find((x, j, arr) => x.text === 'R$' && arr[j - 1] && arr[j - 1].text === 'EM');
            if (rs) cabs.push({ data: w.x0, estab: linha[k + 1].x0, fim: rs.x1 });
          }
        });
        if (cabs.length) {
          colunas = cabs.map((c) => {
            const acima = linhas.slice(Math.max(0, i - 3), i).flat()
              .filter((w) => w.x0 >= c.data - 5 && w.x0 < c.fim).map((w) => w.text).join(' ');
            return { ...c, futuro: /pr[óo]ximas faturas/i.test(acima), soma: 0 };
          });
          return;
        }
        for (const col of colunas) {
          const ws = linha.filter((w) => w.x0 >= col.data - 5 && w.x1 <= col.fim + 8);
          if (!ws.length) continue;
          const txt = ws.map((w) => w.text).join(' ');
          const total = txt.match(/^Lançamentos no cartão .*?(-?\s?[\d.]+,\d{2})$/);
          if (total) {
            const esperado = parseValor(total[1].replace(/\s/g, ''));
            if (!col.futuro && esperado !== col.soma) {
              avisos.push(`ATENÇÃO: a soma lida (R$ ${reais(col.soma)}) não confere com o total impresso na fatura (R$ ${reais(esperado)}). Confira os lançamentos.`);
            }
            col.soma = 0;
            continue;
          }
          const d = ws[0].text.match(DD_MM);
          if (!d || Math.abs(ws[0].x0 - col.data) > 6) continue; // 2ª linha (ramo/cidade) ou texto solto
          const vi = ws.findLastIndex((w) => VALOR_CARTAO.test(w.text) && Math.abs(w.x1 - col.fim) <= 12);
          if (vi < 1) { falhas++; continue; }
          if (col.futuro) { ignorados++; continue; }
          const menosSolto = ws[vi - 1].text === '-';
          const negativo = menosSolto || ws[vi].text.startsWith('-');
          const centavos = parseValor(ws[vi].text.replace('-', ''));
          const desc = ws.slice(1, menosSolto ? vi - 1 : vi).map((w) => w.text).join(' ');
          const ano = +d[2] > venc.mes ? venc.ano - 1 : venc.ano;
          let data;
          try { data = parseData(`${d[1]}/${d[2]}/${ano}`); } catch { falhas++; continue; }
          data = dataDaParcela(data, desc);
          // fatura: positivo é gasto (saída); "-" é crédito
          const valor = negativo ? centavos : -centavos;
          col.soma += negativo ? -centavos : centavos;
          transacoes.push({ data, valor, descricao: desc, tipoTransacao: null, fitid: null });
        }
      });
    }
    if (ignorados) avisos.unshift(`${ignorados} compra(s) parcelada(s) de próximas faturas ignorada(s).`);
    if (falhas) avisos.push(`ATENÇÃO: ${falhas} linha(s) do PDF não puderam ser lidas. Confira a fatura.`);
    if (!transacoes.length && !ignorados) throw new ErroImportacao('Não encontrei lançamentos nesta fatura.');
    return { transacoes, formato: 'pdf', tipoConta: 'cartao', ignorados: ignorados + falhas, avisos };
  },
};

export const LEITORES = [LeitorItauContaCorrente, LeitorItauCartao];

/** getDocument: função do pdf.js (injetada para funcionar no navegador e nos testes em Node). */
export async function lerPdf(bytes, getDocument) {
  let doc;
  const tarefa = getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 });
  try {
    doc = await tarefa.promise;
  } catch (e) {
    throw new ErroImportacao('Não consegui abrir o PDF (arquivo corrompido ou protegido por senha).');
  }
  try {
    const paginas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const p = await doc.getPage(n);
      const altura = p.getViewport({ scale: 1 }).height;
      const tc = await p.getTextContent();
      paginas.push({ palavras: palavrasDaPagina(tc.items, altura), texto: tc.items.map((i) => i.str).join(' ') });
    }
    if (!paginas.slice(0, 2).some((p) => p.texto.trim())) {
      throw new ErroImportacao('PDF sem texto (provavelmente escaneado). Use o PDF baixado do app/site do banco.');
    }
    const leitor = LEITORES.find((l) => l.reconhece(paginas));
    if (!leitor) throw new ErroImportacao('Layout de PDF não reconhecido. Por enquanto: extrato de conta corrente Itaú e fatura do cartão Itaú.');
    return leitor.ler(paginas);
  } finally {
    await tarefa.destroy();
  }
}
