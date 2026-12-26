// Utilitários de interface. Todo texto vindo de dados entra via textContent (sem innerHTML).

export function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat()) {
    if (f === null || f === undefined || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...filhos) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const f of filhos.flat()) if (f !== null && f !== undefined) el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return el;
}

/** Junta detalhes com " · ", pulando os vazios. */
export const juntar = (...partes) => partes.filter(Boolean).join(' · ');

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const moeda = (centavos) => BRL.format((centavos || 0) / 100);
export function moedaCurta(centavos) {
  const v = (centavos || 0) / 100;
  if (v >= 1000) return `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return `R$ ${Math.round(v)}`;
}

// "12,50" / "1.234,56" / "12.5" -> centavos
export function lerValor(txt) {
  let t = String(txt || '').replace(/[^\d,.-]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Math.round(parseFloat(t) * 100);
  return Number.isFinite(n) ? Math.abs(n) : NaN;
}

export function dataBr(iso) {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}
export function dataExtenso(iso) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
}
export function hojeIso() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function mesAtual() { return hojeIso().slice(0, 7); }
export function mesNome(mes) {
  const [a, m] = mes.split('-').map(Number);
  const t = new Date(a, m - 1, 15).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
export function somaMes(mes, delta) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function seletorMes(mes, aoMudar) {
  return h('div', { class: 'mes' },
    h('button', { class: 'icone', type: 'button', 'aria-label': 'Mês anterior', onclick: () => aoMudar(somaMes(mes, -1)) }, '‹'),
    h('strong', {}, mesNome(mes)),
    h('button', { class: 'icone', type: 'button', 'aria-label': 'Próximo mês', onclick: () => aoMudar(somaMes(mes, 1)) }, '›'));
}

// ---- Toast ---------------------------------------------------------------
let toastTimer;
export function toast(msg, { acao, rotulo = 'Desfazer', ms = 4000 } = {}) {
  const el = document.getElementById('toast');
  el.replaceChildren(h('span', {}, msg));
  if (acao) {
    el.append(h('button', { class: 'btn', type: 'button', onclick: () => { el.hidden = true; acao(); } }, rotulo));
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---- Bottom sheet --------------------------------------------------------
let aoFecharSheet = null;
let focoAnterior = null;
export function abrirSheet(titulo, conteudo, { aoFechar } = {}) {
  focoAnterior = document.activeElement;
  document.getElementById('sheet-titulo').textContent = titulo;
  document.getElementById('sheet-corpo').replaceChildren(conteudo);
  document.getElementById('sheet').hidden = false;
  document.getElementById('sheet-fundo').hidden = false;
  aoFecharSheet = aoFechar || null;
  document.getElementById('sheet-fechar').focus();
}
export function fecharSheet() {
  const sheet = document.getElementById('sheet');
  if (sheet.hidden) return;
  sheet.hidden = true;
  document.getElementById('sheet-fundo').hidden = true;
  document.getElementById('sheet-corpo').replaceChildren();
  const cb = aoFecharSheet;
  aoFecharSheet = null;
  if (focoAnterior && focoAnterior.isConnected) focoAnterior.focus();
  if (cb) cb();
}
export function sheetAberto() { return !document.getElementById('sheet').hidden; }

// Formulário simples num sheet. campos: [{nome, rotulo, valor, tipo, opcoes}] -> Promise<obj|null>
export function pedir(titulo, campos, textoOk = 'Salvar') {
  return new Promise((resolve) => {
    let resolvido = false;
    const inputs = {};
    const form = h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        resolvido = true;
        const out = {};
        for (const [k, el] of Object.entries(inputs)) out[k] = el.value.trim();
        fecharSheet();
        resolve(out);
      },
    });
    for (const c of campos) {
      let el;
      if (c.opcoes) {
        el = h('select', { name: c.nome }, c.opcoes.map(([v, t]) => h('option', { value: v, selected: v === c.valor }, t)));
      } else {
        el = h('input', { name: c.nome, value: c.valor || '', type: c.tipo || 'text', required: c.obrigatorio !== false, autocomplete: 'off' });
      }
      inputs[c.nome] = el;
      form.append(h('label', { class: 'campo' }, c.rotulo, el));
    }
    form.append(h('button', { class: 'btn primario bloco', type: 'submit' }, textoOk));
    abrirSheet(titulo, form, { aoFechar: () => { if (!resolvido) resolve(null); } });
    const primeiro = Object.values(inputs)[0];
    if (primeiro) primeiro.focus();
  });
}

export function confirmar(titulo, texto, textoOk = 'Confirmar') {
  return new Promise((resolve) => {
    let ok = false;
    const corpo = h('div', {},
      h('p', {}, texto),
      h('div', { class: 'linha' },
        h('button', { class: 'btn cresce', type: 'button', onclick: () => fecharSheet() }, 'Cancelar'),
        h('button', { class: 'btn primario cresce', type: 'button', onclick: () => { ok = true; fecharSheet(); } }, textoOk)));
    abrirSheet(titulo, corpo, { aoFechar: () => resolve(ok) });
  });
}

export function carregando() { return h('p', { class: 'vazio' }, 'Carregando…'); }
export function erroBox(e) { return h('p', { class: 'erro', role: 'alert' }, e.message || String(e)); }

/** "jan/2027" a partir de "2027-01". */
export function mesCurto(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][m - 1]}/${a}`;
}
/** Despesa no cartão: "Compra em dd/mm/aaaa · Fatura jan/2027" ("estimada" quando o arquivo não disse). Fora do cartão: null. */
export function textoCompraFatura(l) {
  if (!l.fatura) return null;
  return `Compra em ${dataBr(l.data_compra || l.data)} · Fatura ${mesCurto(l.fatura)}${l.fatura_estimada ? ' (estimada)' : ''}`;
}
