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

export const LEITORES = [LeitorItauContaCorrente];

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
    if (!leitor) throw new ErroImportacao('Layout de PDF não reconhecido. Por enquanto: extrato de conta corrente Itaú.');
    return leitor.ler(paginas);
  } finally {
    await tarefa.destroy();
  }
}
