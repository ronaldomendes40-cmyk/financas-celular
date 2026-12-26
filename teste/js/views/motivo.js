// Campo Motivo com lista de motivos já usados. Só muda se você tocar numa sugestão; texto livre continua valendo.
import { api } from '../api.js';
import { h } from '../ui.js';

/**
 * contexto() -> { descricao, tipo } do lançamento (os motivos do mesmo estabelecimento vêm primeiro).
 * A lista fica no fluxo da página, entre o campo e o Salvar: empurra o botão, nunca o cobre.
 */
export function campoMotivo(rotulo, input, contexto) {
  input.setAttribute('autocomplete', 'off');
  const lista = h('div', { class: 'motivos', role: 'group', 'aria-label': 'Motivos já usados', hidden: true });
  const bloco = h('div', {}, h('label', { class: 'campo' }, rotulo, input), lista);
  let pedido = 0;
  let timer;

  const esconder = () => { clearTimeout(timer); pedido++; lista.hidden = true; lista.replaceChildren(); };
  const buscar = async () => {
    const meu = ++pedido;
    let motivos = [];
    try { motivos = await api('/api/motivos', { params: { texto: input.value, ...contexto() } }); } catch { /* sem lista */ }
    if (meu !== pedido || !input.isConnected) return; // já digitou outra coisa
    lista.replaceChildren(...motivos.map((m) => h('button', {
      type: 'button',
      onpointerdown: (e) => e.preventDefault(), // não tira o foco do campo (o teclado não pula)
      onclick: () => { input.value = m; esconder(); input.focus(); },
    }, m)));
    lista.hidden = !motivos.length;
    if (motivos.length) mostrarAcimaDoTeclado(input, lista);
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    if (!input.value.trim()) { esconder(); return; }
    timer = setTimeout(buscar, 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !lista.hidden) { e.stopPropagation(); esconder(); }
  });

  // O teclado abre/fecha: reposiciona (e devolve o espaço extra quando ele fecha).
  const vv = window.visualViewport;
  if (vv) {
    const aoMudar = () => {
      if (!input.isConnected) { vv.removeEventListener('resize', aoMudar); return; }
      if (!lista.hidden || !alturaTeclado()) mostrarAcimaDoTeclado(input, lista);
    };
    input.addEventListener('focus', () => vv.addEventListener('resize', aoMudar));
  }
  return bloco;
}

function alturaTeclado() {
  const vv = window.visualViewport;
  if (!vv || vv.scale > 1.01) return 0;
  return Math.max(0, Math.round(window.innerHeight - vv.height));
}

function mostrarAcimaDoTeclado(input, lista) {
  const folha = input.closest('.sheet');
  const teclado = alturaTeclado();
  // espaço para conseguir rolar até a lista passar do teclado
  const corpo = folha ? folha.querySelector('#sheet-corpo') : document.querySelector('main');
  if (corpo) corpo.style.paddingBottom = teclado ? `${teclado}px` : '';
  if (lista.hidden) return;
  const vv = window.visualViewport;
  let fundo = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const abas = document.getElementById('abas');
  if (!folha && abas && !abas.hidden) fundo = Math.min(fundo, abas.getBoundingClientRect().top);
  const topo = folha ? folha.querySelector('.sheet-topo') : document.querySelector('.topo');
  const limite = Math.max(vv ? vv.offsetTop : 0, topo ? topo.getBoundingClientRect().bottom : 0);
  const falta = lista.getBoundingClientRect().bottom + 8 - fundo;
  const folga = input.getBoundingClientRect().top - limite - 4; // o campo digitado também continua à vista
  if (falta > 0) (folha || window).scrollBy(0, Math.min(falta, Math.max(0, folga)));
}
