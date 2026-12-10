// Gráficos em SVG puro: donut clicável com legenda (que também serve de tabela) e barras por dia.
import { h, moeda, moedaCurta, s } from './ui.js';

const MAX_FATIAS = 7;        // 7 cores + "Outros" (cinza) — nunca gera cor nova
const NEUTRO = 'var(--neutro)';
const corSerie = (i) => `var(--series-${i + 1})`;

/**
 * itens: [{id, nome, total}] já ordenados por total desc.
 * Cores: entidades "Sem ..." (id 0) ficam cinza; as demais recebem as cores na ordem
 * do seu id (não do ranking), para a cor acompanhar a entidade.
 */
export function donut(itens, { aoClicar, rotuloTotal = 'total', vazio = 'Sem gastos neste mês.' } = {}) {
  const total = itens.reduce((a, b) => a + b.total, 0);
  if (!total) return h('p', { class: 'vazio' }, vazio);

  let fatias = itens.slice();
  if (fatias.length > MAX_FATIAS + 1) {
    const resto = fatias.slice(MAX_FATIAS);
    fatias = fatias.slice(0, MAX_FATIAS);
    fatias.push({ id: null, nome: `Outros (${resto.length})`, total: resto.reduce((a, b) => a + b.total, 0), outros: resto });
  }
  const comCor = fatias.filter((f) => f.id).map((f) => f.id).sort((a, b) => a - b);
  for (const f of fatias) f.cor = f.id ? corSerie(comCor.indexOf(f.id)) : NEUTRO;

  const R = 80;
  const C = 2 * Math.PI * R;
  const GAP = fatias.length > 1 ? 2 : 0;
  let acumulado = 0;
  const svg = s('svg', { viewBox: '0 0 200 200', class: 'donut', role: 'img', 'aria-label': `Gráfico: ${moeda(total)} no total` });
  const g = s('g', { transform: 'rotate(-90 100 100)' });
  for (const f of fatias) {
    const len = (f.total / total) * C;
    const circ = s('circle', {
      class: 'fatia', cx: 100, cy: 100, r: R, fill: 'none', stroke: f.cor, 'stroke-width': 28,
      'stroke-dasharray': `${Math.max(len - GAP, 0.5)} ${C}`, 'stroke-dashoffset': -acumulado,
      tabindex: 0, role: 'button', 'aria-label': `${f.nome}: ${moeda(f.total)}`,
      onclick: () => aoClicar && aoClicar(f),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aoClicar && aoClicar(f); } },
    }, s('title', {}, `${f.nome}: ${moeda(f.total)}`));
    g.append(circ);
    acumulado += len;
  }
  svg.append(g,
    s('text', { x: 100, y: 98, 'text-anchor': 'middle', class: 'total' }, moedaCurta(total)),
    s('text', { x: 100, y: 116, 'text-anchor': 'middle', class: 'total-rot' }, rotuloTotal));

  const legenda = h('ul', { class: 'legenda' }, fatias.map((f) => {
    const cor = h('span', { class: 'cor', 'aria-hidden': 'true' });
    cor.style.background = f.cor;
    return h('li', {}, h('button', { type: 'button', onclick: () => aoClicar && aoClicar(f) },
      cor,
      h('span', { class: 'cresce' }, f.nome),
      h('span', { class: 'num' }, moeda(f.total)),
      h('span', { class: 'pct num' }, `${Math.round((f.total / total) * 100)}%`)));
  }));
  return h('div', { class: 'donut-wrap' }, svg, legenda);
}

/** por_dia: [{dia, total}] — uma série só (sem legenda); toque numa barra abre o dia. */
export function barrasPorDia(porDia, { aoClicar, hoje } = {}) {
  const max = Math.max(...porDia.map((d) => d.total), 0);
  if (!max) return h('p', { class: 'vazio' }, 'Sem gastos neste mês.');
  const W = 340, H = 170, ESQ = 44, BASE = 146, TOPO = 10;
  const passo = (W - ESQ - 4) / porDia.length;
  const larg = Math.max(passo - 2, 2);  // 2px de respiro entre barras
  const escala = niceMax(max);
  const y = (v) => BASE - (v / escala) * (BASE - TOPO);

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'barras', role: 'img', 'aria-label': 'Gastos por dia do mês' });
  for (const frac of [0, 0.5, 1]) {
    const v = escala * frac;
    svg.append(
      s('line', { class: 'grade', x1: ESQ, x2: W, y1: y(v), y2: y(v) }),
      s('text', { x: ESQ - 6, y: y(v) + 3, 'text-anchor': 'end' }, moedaCurta(v * 1)));
  }
  porDia.forEach((d, i) => {
    const x = ESQ + i * passo + 1;
    const abrir = () => aoClicar && d.total && aoClicar(d);
    if (d.total) {
      const alt = Math.max(BASE - y(d.total), 2);
      // barra com topo arredondado e base reta
      const r = Math.min(4, larg / 2, alt);
      const path = `M${x},${BASE} V${BASE - alt + r} Q${x},${BASE - alt} ${x + r},${BASE - alt} H${x + larg - r} Q${x + larg},${BASE - alt} ${x + larg},${BASE - alt + r} V${BASE} Z`;
      svg.append(s('path', { d: path, fill: d.dia === hoje ? 'var(--acento)' : 'var(--series-1)' }));
    }
    // alvo de toque maior que a barra
    svg.append(s('rect', {
      class: 'alvo', x: ESQ + i * passo, y: TOPO, width: passo, height: BASE - TOPO + 14,
      tabindex: d.total ? 0 : -1, role: d.total ? 'button' : null,
      'aria-label': `Dia ${d.dia}: ${moeda(d.total)}`, onclick: abrir,
      onkeydown: (e) => { if (e.key === 'Enter') abrir(); },
    }, s('title', {}, `Dia ${d.dia}: ${moeda(d.total)}`)));
    if (d.dia === 1 || d.dia % 5 === 0) {
      svg.append(s('text', { x: x + larg / 2, y: BASE + 14, 'text-anchor': 'middle' }, d.dia));
    }
  });
  return svg;
}

function niceMax(v) {
  const reais = v / 100;
  const pot = 10 ** Math.floor(Math.log10(reais || 1));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pot >= reais) return m * pot * 100;
  return v;
}

/**
 * Ranking em barras horizontais (mais fácil de comparar que fatias): uma linha por item, com nome,
 * valor, % e a barra. Uma cor só (é uma série); "Sem ..." e "Outros" em cinza. Cada linha é um botão.
 */
export function barrasRanking(itens, { aoClicar, vazio = 'Nada neste mês.', max = 8 } = {}) {
  const total = itens.reduce((a, b) => a + b.total, 0);
  if (!total) return h('p', { class: 'vazio' }, vazio);
  let linhas = itens.slice();
  if (linhas.length > max + 1) {
    const resto = linhas.slice(max);
    linhas = linhas.slice(0, max);
    linhas.push({ id: null, nome: `Outros (${resto.length})`, total: resto.reduce((a, b) => a + b.total, 0), outros: resto });
  }
  const maior = Math.max(...linhas.map((l) => l.total));
  return h('ul', { class: 'ranking' }, linhas.map((l) => {
    const barra = h('span', { class: 'ranking-barra', 'aria-hidden': 'true' });
    barra.style.width = `${Math.max((l.total / maior) * 100, 1.5)}%`;
    barra.style.background = l.id ? 'var(--series-1)' : NEUTRO;
    return h('li', {}, h('button', { type: 'button', onclick: () => aoClicar && aoClicar(l) },
      h('span', { class: 'linha entre' },
        h('span', { class: 'cresce ranking-nome' }, l.nome),
        h('span', { class: 'num' }, moeda(l.total)),
        h('span', { class: 'pct num' }, `${Math.round((l.total / total) * 100)}%`)),
      h('span', { class: 'ranking-trilho' }, barra)));
  }));
}

const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const SERIE_ENTROU = 'var(--series-1)', SERIE_SAIU = 'var(--series-2)';

/**
 * historico: [{mes, entradas, saidas}] -> colunas lado a lado por mês (Entrou x Saiu), com legenda
 * e o resultado (sobrou/faltou) embaixo de cada mês. Toque num mês chama aoClicar(mes).
 */
export function colunasMeses(historico, { aoClicar, selecionado } = {}) {
  const max = Math.max(...historico.flatMap((m) => [m.entradas, m.saidas]), 0);
  if (!max) return h('p', { class: 'vazio' }, 'Ainda não há lançamentos nesses meses.');
  const W = 340, H = 196, ESQ = 54, BASE = 140, TOPO = 8;
  const escala = niceMax(max);
  const y = (v) => BASE - (v / escala) * (BASE - TOPO);
  const passo = (W - ESQ) / historico.length;
  const larg = Math.min(16, (passo - 12) / 2);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'barras', role: 'img', 'aria-label': 'Entrou e saiu por mês' });
  for (const frac of [0, 0.5, 1]) {
    svg.append(
      s('line', { class: 'grade', x1: ESQ, x2: W, y1: y(escala * frac), y2: y(escala * frac) }),
      s('text', { x: ESQ - 6, y: y(escala * frac) + 3, 'text-anchor': 'end' }, moedaCurta(escala * frac)));
  }
  const coluna = (x, v, cor) => {
    if (!v) return null;
    const alt = Math.max(BASE - y(v), 2);
    const r = Math.min(4, larg / 2, alt);
    return s('path', { d: `M${x},${BASE} V${BASE - alt + r} Q${x},${BASE - alt} ${x + r},${BASE - alt} H${x + larg - r} Q${x + larg},${BASE - alt} ${x + larg},${BASE - alt + r} V${BASE} Z`, fill: cor });
  };
  historico.forEach((m, i) => {
    const cx = ESQ + i * passo + passo / 2;
    const res = m.entradas - m.saidas;
    const rotulo = `${MES_CURTO[+m.mes.slice(5, 7) - 1]}: entrou ${moeda(m.entradas)}, saiu ${moeda(m.saidas)}, ${res >= 0 ? 'sobrou' : 'faltou'} ${moeda(Math.abs(res))}`;
    if (m.mes === selecionado) svg.append(s('rect', { class: 'mes-sel', x: cx - passo / 2 + 2, y: TOPO - 4, width: passo - 4, height: H - TOPO, rx: 8 }));
    for (const el of [coluna(cx - larg - 1, m.entradas, SERIE_ENTROU), coluna(cx + 1, m.saidas, SERIE_SAIU)]) if (el) svg.append(el);
    svg.append(
      s('text', { x: cx, y: BASE + 15, 'text-anchor': 'middle', class: m.mes === selecionado ? 'forte' : '' }, MES_CURTO[+m.mes.slice(5, 7) - 1]),
      s('text', { x: cx, y: BASE + 31, 'text-anchor': 'middle', class: res >= 0 ? 'res-pos' : 'res-neg' },
        m.entradas || m.saidas ? `${res >= 0 ? '+' : '−'}${moedaCurta(Math.abs(res)).replace('R$ ', '')}` : ''),
      s('rect', {
        class: 'alvo', x: cx - passo / 2, y: TOPO, width: passo, height: H - TOPO, tabindex: 0, role: 'button', 'aria-label': rotulo,
        onclick: () => aoClicar && aoClicar(m.mes), onkeydown: (e) => { if (e.key === 'Enter' && aoClicar) aoClicar(m.mes); },
      }, s('title', {}, rotulo)));
  });
  const item = (cor, nome) => { const c = h('span', { class: 'cor', 'aria-hidden': 'true' }); c.style.background = cor; return h('span', { class: 'linha' }, c, nome); };
  return h('div', {},
    h('div', { class: 'legenda-linha sec pequeno' }, item(SERIE_ENTROU, 'Entrou'), item(SERIE_SAIU, 'Saiu'),
      h('span', {}, 'embaixo: sobrou (+) ou faltou (−)')),
    svg);
}
