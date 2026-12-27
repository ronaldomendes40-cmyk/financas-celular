// Service worker: guarda o app inteiro (HTML/CSS/JS/ícones/leitor de PDF) para funcionar sem internet.
// Os dados financeiros NÃO passam por aqui: ficam criptografados no IndexedDB do aparelho.
// Ao adicionar/remover um arquivo, atualizar CASCA e subir VERSAO (um teste confere a lista).
const VERSAO = 'financas-teste-v4';
const CASCA = [
  'css/app.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  './',
  'js/api.js',
  'js/app.js',
  'js/armazenamento.js',
  'js/charts.js',
  'js/ocr.js',
  'js/core/cofre.js',
  'js/core/conferencia.js',
  'js/core/dados.js',
  'js/core/destino.js',
  'js/core/exportar.js',
  'js/core/faturas.js',
  'js/core/futuro.js',
  'js/core/importar.js',
  'js/core/importers/comum.js',
  'js/core/importers/csv.js',
  'js/core/importers/ofx.js',
  'js/core/importers/pdf.js',
  'js/core/importers/pdfgenerico.js',
  'js/core/importers/planilha.js',
  'js/core/importers/xls.js',
  'js/core/importers/xlsx.js',
  'js/core/linhadotempo.js',
  'js/core/masking.js',
  'js/core/painel.js',
  'js/core/parcelas.js',
  'js/core/previsao.js',
  'js/core/recorrencias.js',
  'js/core/regras.js',
  'js/core/sugestoes.js',
  'js/core/servidor.js',
  'js/core/util.js',
  'js/ui.js',
  'js/views/cadastros.js',
  'js/views/conferencia.js',
  'js/views/dashboard.js',
  'js/views/editor.js',
  'js/views/faturas.js',
  'js/views/importar.js',
  'js/views/lancamentos.js',
  'js/views/linhadotempo.js',
  'js/views/login.js',
  'js/views/mais.js',
  'js/views/motivo.js',
  'js/views/novo.js',
  'js/views/planejamento.js',
  'js/views/previsao.js',
  'js/views/planilhas.js',
  'manifest.webmanifest',
  'vendor/pdfjs/pdf.min.mjs',
  'vendor/pdfjs/pdf.worker.min.mjs',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});

// Só apaga caches da versão de teste: os outros apps ficam no mesmo site e têm os seus.
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('financas-teste-') && k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Rede primeiro (pega atualizações); sem internet, usa a cópia guardada.
  e.respondWith(
    // no-cache: sempre confere com o site se há versão nova (sem isso o navegador reaproveita cópias antigas)
    fetch(e.request, { cache: 'no-cache' })
      .then((resp) => {
        if (resp.ok) { const copia = resp.clone(); caches.open(VERSAO).then((c) => c.put(e.request, copia)); }
        return resp;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then((r) => r || (e.request.mode === 'navigate' ? caches.match('./') : undefined))),
  );
});
