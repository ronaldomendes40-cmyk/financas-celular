// Inicialização, rotas, bloqueio por inatividade (os dados são descartados da memória ao bloquear).
import { api, quandoSessaoExpirar, limparCache } from './api.js';
import { pedirArmazenamentoPersistente } from './armazenamento.js';
import './instalar.js';
import { fecharSheet, sheetAberto } from './ui.js';
import { telaLogin } from './views/login.js';
import { viewDashboard } from './views/dashboard.js';
import { viewLancamentos } from './views/lancamentos.js';
import { viewNovo } from './views/novo.js';
import { viewImportar } from './views/importar.js';
import { viewCadastros } from './views/cadastros.js';
import { viewPrevisao } from './views/previsao.js';
import { viewFaturas } from './views/faturas.js';
import { viewIdentificar } from './views/identificar.js';
import { viewFluxo } from './views/fluxo.js';
import { viewPessoa } from './views/pessoa.js';

const ROTAS = {
  '/': ['Início', viewDashboard],
  '/lancamentos': ['Lançamentos', viewLancamentos],
  '/novo': ['Novo lançamento', viewNovo],
  '/importar': ['Central de Importação', viewImportar],
  '/cadastros': ['Cadastros', viewCadastros],
  '/previsao': ['Previsão', viewPrevisao],
  '/faturas': ['Faturas dos cartões', viewFaturas],
  '/identificar': ['A identificar', viewIdentificar],
  '/fluxo': ['Fluxo do dinheiro', viewFluxo],
  '/pessoa': ['Por pessoa', viewPessoa],
};

const main = document.getElementById('conteudo');
let inatividadeMin = 10;
let ultimaAtividade = Date.now();
let autenticado = false;

function parseHash() {
  const [caminho, query = ''] = (location.hash.slice(1) || '/').split('?');
  return { caminho: ROTAS[caminho] ? caminho : '/', params: new URLSearchParams(query) };
}

export function irPara(caminho) { location.hash = `#${caminho}`; }

async function render() {
  if (!autenticado) return;
  fecharSheet();
  const { caminho, params } = parseHash();
  const [titulo, view] = ROTAS[caminho];
  document.getElementById('titulo').textContent = titulo;
  document.querySelectorAll('.abas a').forEach((a) => {
    const ativo = a.dataset.rota === caminho;
    a.classList.toggle('ativo', ativo);
    if (ativo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  main.replaceChildren();
  await view(main, params);
  main.focus({ preventScroll: true });
  atualizarBadge();
}

export async function atualizarBadge() {
  try {
    const { total } = await api('/api/lancamentos/pendentes/total');
    const b = document.getElementById('badge-pendentes');
    b.textContent = total > 99 ? '99+' : String(total);
    b.hidden = !total;
  } catch { /* ignora */ }
}

function mostrarApp(sim) {
  document.getElementById('topo').hidden = !sim;
  document.getElementById('abas').hidden = !sim;
  document.body.classList.toggle('sem-nav', !sim);
}

export async function bloquear(motivo) {
  autenticado = false;
  limparCache();
  fecharSheet();
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* já expirada */ }
  iniciarLogin(motivo);
}

async function iniciarLogin(motivo) {
  mostrarApp(false);
  const status = await api('/api/auth/status');
  inatividadeMin = status.inatividade_min;
  if (status.autenticado) return entrar();
  telaLogin(main, status, entrar, motivo);
}

function entrar() {
  autenticado = true;
  pedirArmazenamentoPersistente();
  ultimaAtividade = Date.now();
  mostrarApp(true);
  render();
}

// ---- Inatividade ---------------------------------------------------------
function registrarAtividade() { ultimaAtividade = Date.now(); }
['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) =>
  window.addEventListener(ev, registrarAtividade, { passive: true, capture: true }));

function checarInatividade() {
  if (autenticado && Date.now() - ultimaAtividade > inatividadeMin * 60 * 1000) {
    bloquear('Bloqueado por inatividade.');
  }
}
setInterval(checarInatividade, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checarInatividade(); });

quandoSessaoExpirar(() => { if (autenticado) bloquear('Sessão expirada. Digite o PIN novamente.'); });

// ---- Eventos globais -----------------------------------------------------
window.addEventListener('hashchange', render);
document.getElementById('btn-bloquear').addEventListener('click', () => bloquear());
document.getElementById('sheet-fechar').addEventListener('click', fecharSheet);
document.getElementById('sheet-fundo').addEventListener('click', fecharSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetAberto()) fecharSheet(); });

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

iniciarLogin();
