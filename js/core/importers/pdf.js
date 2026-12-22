// Leitores de extrato em PDF (com texto; PDF escaneado não é suportado).
// Cada layout de banco é um objeto {nome, reconhece(paginas), ler(paginas)} em LEITORES.
// Só a tabela de lançamentos é lida (os "futuros" à parte, para a Previsão) e o saldo do topo;
// nome, CPF, agência, conta e rodapé são descartados.
import { ErroImportacao, normalizar, parseData, parseValor } from '../util.js';
import { lerCsvItauConsolidado } from './csv.js';
import { lerPdfGenerico } from './pdfgenerico.js';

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

/**
 * Saldo da conta no topo do extrato ("Saldo em conta R$ -4.292,65": ali o sinal vem impresso,
 * ao contrário da coluna Saldo da tabela) e a data dele ("Emitido em", senão o fim do período).
 */
export function saldoDoExtrato(paginas) {
  const t = (paginas[0] ? paginas[0].texto : '').replace(/\s+/g, ' ');
  const v = t.match(/Saldo em conta R\$ ?(-?[\d.]+,\d{2})/);
  const d = t.match(/Emitido em:? ?(\d{2}\/\d{2}\/\d{4})/) || t.match(/até (\d{2}\/\d{2}\/\d{4})/);
  if (!v || !d) return null;
  return { valor: parseValor(v[1]), data: parseData(d[1]) };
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
    const transacoes = [], futuros = [];
    let ignorados = 0, falhas = 0;
    let saldoDia = null; // último "saldo do dia" da tabela (impresso SEM sinal)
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
            else if (modo === 'normal') { // linha só de saldo do dia
              const sw = linha.find((w) => DINHEIRO.test(w.text) && w.x1 > cols.saldo);
              const data = parseData(primeira.text);
              if (sw && (!saldoDia || data > saldoDia.data)) saldoDia = { data, valor: Math.abs(parseValor(sw.text)) };
            }
            continue;
          }
          atual = {
            data: parseData(primeira.text),
            valor: parseValor(valorW.text),
            lanc: linha.filter((w) => cols.lanc - 2 <= w.x0 && w.x0 < cols.desc - 2).map((w) => w.text),
            desc: linha.filter((w) => w !== valorW && cols.desc - 2 <= w.x0 && w.x0 < valorW.x0).map((w) => w.text),
          };
          if (modo === 'futuro') { ignorados++; futuros.push(atual); } else transacoes.push(atual);
          ultimoTop = primeira.top;
          continue;
        }
        // linha sem data: continuação da descrição
        if (atual && primeira.x0 >= cols.lanc - 2 && primeira.top - ultimoTop < 25) {
          ultimoTop = primeira.top;
          for (const w of linha) {
            if (w.x0 < cols.desc - 2) atual.lanc.push(w.text);
            else if (w.x1 < cols.valor) atual.desc.push(w.text);
          }
        } else atual = null;
      }
      if (modo === 'fim') break;
    }
    const avisos = [];
    if (ignorados) avisos.push(`${ignorados} lançamento(s) futuro(s) não importado(s) (vão para a Previsão).`);
    if (falhas) avisos.push(`ATENÇÃO: ${falhas} linha(s) do PDF não puderam ser lidas. Confira o extrato.`);
    const saida = (t) => ({
      data: t.data, valor: t.valor,
      descricao: t.desc.join(' ') || t.lanc.join(' '),
      tipoTransacao: t.lanc.join(' ') || null, fitid: null,
    });
    return {
      transacoes: transacoes.map(saida), futuros: futuros.map(saida), saldo: saldoDoExtrato(paginas), saldoDia,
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
 * - Confere a soma com "Lançamentos atuais" do resumo e avisa se não bater.
 * - PDF "picado" (espaços no meio das palavras, ex. "VA LOR EM R$"): lê por células e tira os espaços.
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

const semEspaco = (t) => t.replace(/\s+/g, '');

/**
 * Células da página: o pdf.js entrega cada célula da tabela como um item de texto (separadas por itens
 * em branco). Itens colados (distância < 1,5) são unidos.
 */
export function celulasDaPagina(itens, alturaPagina) {
  const cel = [];
  for (const it of itens) {
    const t = (it.str || '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const c = { text: t, x0: it.transform[4], x1: it.transform[4] + (it.width || 0), top: alturaPagina - it.transform[5] };
    const ult = cel[cel.length - 1];
    if (ult && Math.abs(ult.top - c.top) <= 1 && c.x0 - ult.x1 >= -0.5 && c.x0 - ult.x1 < 1.5) {
      ult.text += c.text;
      ult.x1 = c.x1;
    } else cel.push(c);
  }
  return cel;
}

export const LeitorItauCartao = {
  nome: 'Itaú - fatura do cartão',

  reconhece(paginas) {
    const t = semEspaco(paginas.slice(0, 3).map((p) => p.texto).join(' ')).toUpperCase();
    return /DATAESTABELECIMENTOVALOREMR\$/.test(t) && /FATURA/.test(t);
  },

  vencimento(paginas) {
    const t = semEspaco(paginas.map((p) => p.texto).join(' '));
    const m = t.match(/Vencimento:?(\d{2})\/(\d{2})\/(\d{4})/i) || t.match(/(?:Postagem|Emiss[ãa]o):?(\d{2})\/(\d{2})\/(\d{4})/i);
    if (!m) throw new ErroImportacao('Não encontrei a data de vencimento da fatura.');
    return { mes: +m[2], ano: +m[3] };
  },

  /** Cabeçalhos DATA ... VALOR EM R$ de uma linha (sem ESTABELECIMENTO = tabela de pagamentos: ignorada). */
  cabecalhos(linha) {
    const out = [];
    linha.forEach((c, k) => {
      if (semEspaco(c.text).toUpperCase() !== 'DATA') return;
      const resto = linha.slice(k + 1);
      const fimK = resto.findIndex((x) => semEspaco(x.text).toUpperCase() === 'VALOREMR$');
      if (fimK < 0) return;
      const fimC = resto[fimK];
      const est = resto.slice(0, fimK).find((x) => semEspaco(x.text).toUpperCase() === 'ESTABELECIMENTO');
      out.push({ data: c.x0, fim: fimC.x1, pagamentos: !est, picado: fimC.text !== 'VALOR EM R$' || c.text !== 'DATA' });
    });
    return out;
  },

  ler(paginas) {
    const venc = this.vencimento(paginas);
    const transacoes = [];
    let ignorados = 0, falhas = 0;
    const avisos = [];
    for (const pagina of paginas) {
      const linhas = agruparLinhas(pagina.celulas || pagina.palavras);
      let colunas = []; // {data, fim, pagamentos, futuro, picado}
      linhas.forEach((linha, i) => {
        const cabs = this.cabecalhos(linha);
        if (cabs.length) {
          for (const c of cabs) {
            const acima = semEspaco(linhas.slice(Math.max(0, i - 3), i).flat()
              .filter((w) => w.x0 >= c.data - 5 && w.x0 < c.fim).map((w) => w.text).join('')).toLowerCase();
            // nova tabela substitui a que ocupava a mesma faixa horizontal
            colunas = colunas.filter((o) => o.fim < c.data - 5 || o.data > c.fim + 8);
            colunas.push({ ...c, futuro: /pr[óo]ximasfaturas/.test(acima) });
          }
          return;
        }
        for (const col of colunas) {
          const ws = linha.filter((w) => w.x0 >= col.data - 5 && w.x1 <= col.fim + 8);
          if (!ws.length || col.pagamentos) continue;
          const d = semEspaco(ws[0].text).match(DD_MM);
          if (!d || Math.abs(ws[0].x0 - col.data) > 6) continue; // 2ª linha (ramo/cidade) ou texto solto
          const vi = ws.findLastIndex((w) => VALOR_CARTAO.test(semEspaco(w.text)) && Math.abs(w.x1 - col.fim) <= 12);
          if (vi < 1) { falhas++; continue; }
          if (col.futuro) { ignorados++; continue; }
          const menosSolto = semEspaco(ws[vi - 1].text) === '-';
          const v = semEspaco(ws[vi].text);
          const negativo = menosSolto || v.startsWith('-');
          const centavos = parseValor(v.replace('-', ''));
          const partes = ws.slice(1, menosSolto ? vi - 1 : vi).map((w) => w.text);
          // PDF "picado" (espaços no meio das palavras): sem espaços fica legível e igual todo mês
          let desc = col.picado ? semEspaco(partes.join('')) : partes.join(' ');
          if (col.picado) desc = desc.replace(/(\d{2}\/\d{2})$/, ' $1'); // mantém "LOJA 07/10" (parcela)
          const ano = +d[2] > venc.mes ? venc.ano - 1 : venc.ano;
          let data;
          try { data = parseData(`${d[1]}/${d[2]}/${ano}`); } catch { falhas++; continue; }
          const compra = data;
          data = dataDaParcela(data, desc);
          // fatura: positivo é gasto (saída); "-" é crédito
          transacoes.push({ data, valor: negativo ? centavos : -centavos, descricao: desc, tipoTransacao: null, fitid: null,
            dataCompra: compra, fatura: `${venc.ano}-${String(venc.mes).padStart(2, '0')}` });
        }
      });
    }
    if (ignorados) avisos.unshift(`${ignorados} compra(s) parcelada(s) de próximas faturas ignorada(s).`);
    if (falhas) avisos.push(`ATENÇÃO: ${falhas} linha(s) do PDF não puderam ser lidas. Confira a fatura.`);
    if (!transacoes.length && !ignorados) throw new ErroImportacao('Não encontrei lançamentos nesta fatura.');
    // Conferência: soma de tudo que foi lido = "Lançamentos atuais" do resumo (todos os cartões da fatura)
    const atuais = semEspaco(paginas.map((p) => p.texto).join(' ')).match(/Lançamentosatuais(-?[\d.]+,\d{2})/i);
    if (atuais) {
      const esperado = parseValor(atuais[1]);
      const lido = -transacoes.reduce((a, t) => a + t.valor, 0);
      if (lido !== esperado) {
        avisos.push(`ATENÇÃO: a soma lida (R$ ${reais(lido)}) não confere com o total de lançamentos da fatura (R$ ${reais(esperado)}). Confira os lançamentos.`);
      }
    }
    return { transacoes, formato: 'pdf', tipoConta: 'cartao', ignorados: ignorados + falhas, avisos };
  },
};


// ---- PDF "Lançamentos Consolidados" (conta corrente + cartão numa tabela só) ------------------------
// Colunas: Data | Estabelecimento / Descrição | Tipo / Meio | Parcela | Categoria | Origem | Valor (R$).
// É o mesmo conteúdo do CSV consolidado do Itaú: as linhas viram linhas desse CSV e seguem pelo mesmo leitor
// (compras do cartão = lançamentos; pagamento da fatura e linhas da conta corrente não entram).
// Datas "—" (o arquivo diz que faltou a data no recorte da tela): recebem a data da próxima linha datada
// da lista (a lista vem da mais nova para a mais antiga) e o app avisa para conferir.
// O total da fatura NÃO vira previsto: o arquivo pode ter só parte das compras.
const CAB_CONSOLIDADO = ['DATA', 'ESTABELECIMENTO', 'TIPO', 'PARCELA', 'CATEGORIA', 'ORIGEM', 'VALOR'];
const SEM_DATA = /^[—–-]$/;
const MESES_ABREV = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

export const LeitorConsolidado = {
  nome: 'Lançamentos consolidados (conta + cartão)',

  reconhece(paginas) {
    const t = normalizar(paginas.slice(0, 2).map((p) => p.texto).join(' '));
    return /\bESTABELECIMENTO\b/.test(t) && /\bORIGEM\b/.test(t) && /\bCATEGORIA\b/.test(t) && /\bPARCELA\b/.test(t) && /\bVALOR\b/.test(t) && /\bDATA\b/.test(t);
  },

  /** Posição x de cada coluna, pelo cabeçalho (que ocupa até 3 linhas). */
  colunas(linhas) {
    for (let i = 0; i < linhas.length; i++) {
      const bloco = linhas.slice(i, i + 3).flat();
      const x = {};
      for (const nome of CAB_CONSOLIDADO) {
        const w = bloco.find((p) => normalizar(p.text) === nome);
        if (w) x[nome] = w.x0;
      }
      if (CAB_CONSOLIDADO.every((n) => x[n] !== undefined)) {
        const fim = Math.max(...linhas.slice(i, i + 3).map((l) => l[0].top));
        return { x, fim };
      }
    }
    return null;
  },

  ler(paginas) {
    const linhasCsv = [['Data', 'Origem', 'Estabelecimento / Descrição', 'Meio / Tipo', 'Parcela', 'Valor (R$)', 'Status']];
    const registros = [];
    for (const p of paginas) {
      const linhas = agruparLinhas(p.palavras);
      const cab = this.colunas(linhas);
      if (!cab) continue;
      const { x } = cab;
      const limValor = x.VALOR - 30;
      const coluna = (w) => {
        if (w.x0 >= limValor && DINHEIRO.test(w.text)) return 'valor';
        if (w.x0 >= x.ORIGEM - 3) return 'origem';
        if (w.x0 >= x.CATEGORIA - 3) return 'categoria';
        if (w.x0 >= x.PARCELA - 3) return 'parcela';
        if (w.x0 >= x.TIPO - 3) return 'tipo';
        if (w.x0 >= x.ESTABELECIMENTO - 3) return 'descricao';
        return 'data';
      };
      let atual = null;
      for (const l of linhas) {
        if (l[0].top <= cab.fim) continue;
        const txt = normalizar(texto(l));
        if (/^NOTAS SOBRE/.test(txt)) break;
        if (/\bPAGE \d+ OF \d+\b/.test(txt) || /^PAGINA \d+/.test(txt)) continue;
        const cels = { data: [], descricao: [], tipo: [], parcela: [], categoria: [], origem: [], valor: [] };
        for (const w of l) cels[coluna(w)].push(w.text);
        const inicio = cels.valor.length && cels.data.length;
        if (inicio) {
          atual = cels;
          registros.push(atual);
        } else if (atual) {
          for (const k of ['descricao', 'tipo', 'parcela', 'categoria', 'origem']) atual[k].push(...cels[k]);
        }
      }
    }
    if (!registros.length) throw new ErroImportacao('Não encontrei lançamentos na tabela "Lançamentos consolidados".');
    // datas que faltam: a da próxima linha datada (lista da mais nova para a mais antiga)
    const datas = registros.map((r) => r.data.join(' '));
    let semData = 0;
    for (let i = 0; i < registros.length; i++) {
      if (!SEM_DATA.test(datas[i]) && datas[i]) continue;
      const prox = datas.slice(i + 1).find((d) => DATA.test(d)) || datas.slice(0, i).reverse().find((d) => DATA.test(d));
      if (!prox) continue;
      registros[i].data = [prox];
      registros[i].semData = true;
    }
    const juntar = (a) => a.filter((w) => !SEM_DATA.test(w)).join(' ').replace(/\s+/g, ' ').trim();
    const mesesAbertos = new Set();
    for (const r of registros) {
      let origem = r.origem.join(' ').replace(/\s+/g, ' ').trim();
      // "Itau Uniclass Black 9999 (Fatura Jan 27)" -> "Cartão Itau Uniclass Black 9999 (Fatura Jan/27)"
      const f = origem.match(/^(.*?)\s*\(Fatura\s+([A-Za-zç]{3})\s*\/?\s*(\d{2,4})\)\s*$/i);
      if (f) {
        origem = `Cartão ${f[1].replace(/^Cart[ãa]o\s+/i, '')} (Fatura ${f[2]}/${f[3]})`;
        const n = MESES_ABREV.indexOf(normalizar(f[2]).slice(0, 3)) + 1;
        const ano = f[3].length === 2 ? 2000 + Number(f[3]) : Number(f[3]);
        if (n) mesesAbertos.add(`${ano}-${String(n).padStart(2, '0')}`);
      }
      const desc = juntar(r.descricao);
      if (r.semData && !/PAGAMENTO|PGTO/.test(normalizar(desc))) semData++;
      linhasCsv.push([r.data.join(' '), origem, desc, juntar(r.tipo), juntar(r.parcela), r.valor.join(''), '']);
    }
    const res = lerCsvItauConsolidado(linhasCsv);
    res.formato = 'pdf';
    res.fonte = 'pdf-consolidado';
    // tira o "total da fatura aberta" (soma das compras deste arquivo); "Próximas faturas", se houver, ficam
    res.previstos = (res.previstos || []).filter((pv) => !(pv.alvo === 'cartao' && mesesAbertos.has(pv.fatura)));
    if (semData) {
      res.avisos.push(`${semData} lançamento(s) estava(m) sem data no arquivo: usei a data da linha seguinte da lista. Confira as datas em Lançamentos.`);
    }
    res.avisos.push('O total da fatura não foi alterado na Previsão (este arquivo pode não ter todas as compras).');
    return res;
  },
};


// ---- PDF "Demonstrativo Consolidado de Lançamentos" (fatura do cartão montada a partir de telas do app) -------
// Cabeçalho "ITAU UNICLASS BLACK ••••9999 • FATURA JAN 27"; tabela Data | Estabelecimento / Descrição |
// Modalidade | Valor, com datas "21 de ago" (ano pela fatura: mês depois do mês da fatura = ano anterior).
// "Parcela k de n" (na Modalidade, às vezes em 2 linhas) vira o sufixo "kk/nn" e a data da cobrança, como nas
// outras faturas; o app cria as parcelas que faltam (anteriores e próximas). A tabela "Pagamentos e Créditos" não
// entra (o pagamento já aparece na conta corrente). Datas incertas do arquivo ("Ant. 21/nov", "09/10 dez",
// "*" = data recortada da tela) ficam com a data escrita e um intervalo (`dataAprox`: entre a linha datada
// anterior e a seguinte, porque a lista é cronológica; no real, "Ant. 21/nov" era 23/11), usado para não
// duplicar o que já veio por outro arquivo; o app avisa para conferir.
// Confere a soma com o "Subtotal — Compras e Parcelas".
const CAB_DEMONSTRATIVO = ['DATA', 'ESTABELECIMENTO', 'MODALIDADE', 'VALOR'];

function isoDe(ano, mes, dia) {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(Math.max(dia, 1), ultimo)).padStart(2, '0')}`;
}

function somaDias(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "21 de ago" | "Ant. 21/nov" | "09/10 dez*" | "03 de dez*" -> {data, aprox?: {de, ate}} (null se não for data). */
export function dataDoDemonstrativo(txt, fatura) {
  const t = normalizar(txt).replace(/\s+/g, ' ').trim();
  const mesDe = (abrev) => MESES_ABREV.indexOf(abrev.slice(0, 3)) + 1;
  const anoDe = (mes) => (mes > fatura.mes ? fatura.ano - 1 : fatura.ano);
  let m;
  if ((m = t.match(/^(\d{1,2}) DE ([A-Z]{3,})(\*?)$/)) && mesDe(m[2])) {
    const mes = mesDe(m[2]); const data = isoDe(anoDe(mes), mes, +m[1]);
    return m[3] ? { data, aprox: { de: somaDias(data, -2), ate: somaDias(data, 2) } } : { data };
  }
  if ((m = t.match(/^ANT\.? ?(\d{1,2})\/([A-Z]{3,})\*?$/)) && mesDe(m[2])) {
    const mes = mesDe(m[2]); const data = isoDe(anoDe(mes), mes, +m[1]);
    return { data, aprox: { de: somaDias(data, -10), ate: data } };
  }
  if ((m = t.match(/^(\d{1,2})\/(\d{1,2}) ([A-Z]{3,})\*?$/)) && mesDe(m[3])) {
    const mes = mesDe(m[3]); const ano = anoDe(mes);
    return { data: isoDe(ano, mes, +m[1]), aprox: { de: isoDe(ano, mes, +m[1]), ate: isoDe(ano, mes, +m[2]) } };
  }
  return null;
}

export const LeitorDemonstrativo = {
  nome: 'Demonstrativo consolidado de lançamentos (cartão)',

  reconhece(paginas) {
    const t = normalizar(paginas.slice(0, 2).map((p) => p.texto).join(' '));
    return /\bDEMONSTRATIVO\b/.test(t) && /\bMODALIDADE\b/.test(t) && /\bESTABELECIMENTO\b/.test(t) && /\bFATURA [A-Z]{3} ?\/? ?\d{2,4}\b/.test(t);
  },

  fatura(paginas) {
    const t = normalizar(paginas.map((p) => p.texto).join(' '));
    const m = t.match(/\bFATURA ([A-Z]{3}) ?\/? ?(\d{2,4})\b/);
    const mes = m ? MESES_ABREV.indexOf(m[1]) + 1 : 0;
    if (!mes) throw new ErroImportacao('Não encontrei o mês da fatura (ex.: "FATURA JAN 27") neste demonstrativo.');
    return { mes, ano: m[2].length === 2 ? 2000 + +m[2] : +m[2] };
  },

  ler(paginas) {
    const fatura = this.fatura(paginas);
    const registros = [];
    let subtotal = null, fim = false, falhas = 0;
    for (const p of paginas) {
      if (fim) break;
      const linhas = agruparLinhas(p.palavras);
      let x = null, atual = null;
      for (const l of linhas) {
        const txt = normalizar(texto(l));
        if (/^PAGAMENTOS E CREDITOS/.test(txt)) { fim = true; break; }
        if (!x) {
          const cab = {};
          for (const nome of CAB_DEMONSTRATIVO) { const w = l.find((q) => normalizar(q.text) === nome); if (w) cab[nome] = w.x0; }
          if (CAB_DEMONSTRATIVO.every((n) => cab[n] !== undefined)) x = cab;
          continue;
        }
        if (/^SUBTOTAL/.test(txt)) {
          const v = l.filter((w) => DINHEIRO.test(w.text.replace(/^-?R\$/, ''))).at(-1);
          if (v && /COMPRAS/.test(txt)) subtotal = parseValor(v.text.replace(/^-?R\$/, ''));
          atual = null;
          continue;
        }
        if (/\bPAGE \d+ OF \d+\b/.test(txt) || /^PAGINA \d+/.test(txt) || /^DEMONSTRATIVO DE LANCAMENTOS/.test(txt)) continue;
        const cels = { data: [], descricao: [], modalidade: [], valor: [] };
        for (const w of l) {
          if (w.x0 >= x.VALOR - 40) cels.valor.push(w.text);
          else if (w.x0 >= x.MODALIDADE - 3) cels.modalidade.push(w.text);
          else if (w.x0 >= x.ESTABELECIMENTO - 3) cels.descricao.push(w.text);
          else cels.data.push(w.text);
        }
        const valorTxt = cels.valor.join('');
        const temValor = /^-?(R\$)?-?[\d.]+,\d{2}$/.test(valorTxt);
        if (cels.data.length && temValor) {
          atual = { ...cels, valorTxt };
          registros.push(atual);
        } else if (atual && !cels.data.length && !temValor) {
          atual.descricao.push(...cels.descricao);
          atual.modalidade.push(...cels.modalidade);
        } else if (cels.data.length || temValor) falhas++;
      }
    }
    if (!registros.length) throw new ErroImportacao('Não encontrei compras na tabela do demonstrativo.');
    const transacoes = [];
    let aproximadas = 0;
    const datas = registros.map((r) => dataDoDemonstrativo(r.data.join(' '), fatura));
    // a lista é cronológica: a data incerta fica entre a linha datada anterior e a seguinte
    datas.forEach((d, i) => {
      if (!d || !d.aprox) return;
      const antes = datas.slice(0, i).reverse().find((x) => x && !x.aprox);
      const depois = datas.slice(i + 1).find((x) => x && !x.aprox);
      if (antes && depois && antes.data <= depois.data) d.aprox = { de: antes.data, ate: depois.data };
    });
    registros.forEach((r, i) => {
      const d = datas[i];
      if (!d) { falhas++; return; }
      const negativo = r.valorTxt.includes('-');
      const centavos = parseValor(r.valorTxt.replace(/[-R$]/g, ''));
      const desc = r.descricao.join(' ').replace(/\s+/g, ' ').trim();
      const k = normalizar(r.modalidade.join(' ')).match(/PARCELA (\d+) DE (\d+)/);
      const descricao = k ? `${desc} ${String(k[1]).padStart(2, '0')}/${String(k[2]).padStart(2, '0')}` : desc;
      const t = { data: dataDaParcela(d.data, descricao), valor: negativo ? centavos : -centavos, descricao, tipoTransacao: null, fitid: null,
        dataCompra: d.data, fatura: `${fatura.ano}-${String(fatura.mes).padStart(2, '0')}` };
      if (d.aprox) {
        aproximadas++;
        const desloca = (iso) => dataDaParcela(iso, descricao);
        t.dataAprox = { de: desloca(d.aprox.de), ate: desloca(d.aprox.ate) };
      }
      transacoes.push(t);
    });
    const avisos = [];
    if (aproximadas) avisos.push(`${aproximadas} compra(s) com data incerta no arquivo ("Ant.", "09/10" ou "*"): usei a data mais provável. Confira as datas em Lançamentos.`);
    if (falhas) avisos.push(`ATENÇÃO: ${falhas} linha(s) do PDF não puderam ser lidas. Confira o demonstrativo.`);
    if (subtotal !== null) {
      const lido = -transacoes.reduce((a, t) => a + t.valor, 0);
      if (lido !== subtotal) avisos.push(`ATENÇÃO: a soma lida (R$ ${reais(lido)}) não confere com o subtotal de compras do arquivo (R$ ${reais(subtotal)}). Confira os lançamentos.`);
    }
    avisos.push('Os pagamentos da fatura não foram importados: eles já aparecem na conta corrente.');
    return { transacoes, formato: 'pdf', fonte: 'pdf-demonstrativo', tipoConta: 'cartao', ignorados: falhas, avisos };
  },
};

export const LEITORES = [LeitorItauContaCorrente, LeitorItauCartao, LeitorDemonstrativo, LeitorConsolidado];

/** getDocument: função do pdf.js (injetada para funcionar no navegador e nos testes em Node). */
/**
 * PDF: 1º os leitores próprios (Itaú etc., reserva que já confere com os arquivos reais); senão o leitor genérico
 * (data + descrição + valor). PDF sem texto (escaneado): OCR, se o aparelho tiver (opts.ocr); senão explica.
 */
export async function lerPdf(bytes, getDocument, opts = {}) {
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
      paginas.push({
        palavras: palavrasDaPagina(tc.items, altura), celulas: celulasDaPagina(tc.items, altura),
        texto: tc.items.map((i) => i.str).join(' '),
      });
    }
    if (!paginas.slice(0, 2).some((p) => p.texto.trim())) {
      if (!opts.ocr) throw new ErroImportacao('PDF sem texto (escaneado ou foto). A leitura por OCR só funciona no celular, no app; aqui não há OCR. Se puder, use o PDF baixado do app/site do banco.');
      const lidas = await opts.ocr.pdf({ doc, n: doc.numPages });
      return lerPdfGenerico(lidas, { ...opts, origem: 'ocr' });
    }
    const leitor = opts.mapeamento ? null : LEITORES.find((l) => l.reconhece(paginas));
    if (leitor) { const r = leitor.ler(paginas); r.leitura = { como: 'leitor', leitor: leitor.nome }; return r; }
    return lerPdfGenerico(paginas, opts);
  } finally {
    await tarefa.destroy();
  }
}
