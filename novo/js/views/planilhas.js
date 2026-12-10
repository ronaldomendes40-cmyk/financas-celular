// Exportar planilhas (CSV) com todos os dados, para abrir no Excel ou no Google Planilhas.
import { api } from '../api.js';
import { confirmar, h, toast } from '../ui.js';

async function exportarPlanilhas() {
  const { arquivos } = await api('/api/exportar/csv');
  const dia = new Date().toISOString().slice(0, 10);
  const files = arquivos.map((a) => new File([a.conteudo], `financas-${dia}-${a.nome}`, { type: 'text/csv' }));
  // No celular, "Compartilhar" permite salvar no Google Drive, mandar por e-mail etc.
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, title: 'Planilhas Finanças da Família' });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  for (const f of files) { // sem "Compartilhar": baixa um arquivo de cada vez
    const url = URL.createObjectURL(f);
    const a = h('a', { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    await new Promise((r) => setTimeout(r, 400));
  }
  return true;
}

export function secaoPlanilhas() {
  return h('section', { class: 'card' },
    h('h2', {}, 'Exportar planilhas (CSV)'),
    h('p', { class: 'sec' }, 'Gera arquivos que abrem no Excel ou no Google Planilhas: lançamentos, previstos, saldos, ',
      'categorias, pessoas, contas e regras. Valores com vírgula e saídas com sinal de menos (dá para somar).'),
    h('p', { class: 'sec pequeno' }, 'Atenção: as planilhas NÃO são protegidas pelo PIN. Para guardar uma cópia segura, use o Backup. ',
      'Não é possível restaurar os dados a partir das planilhas.'),
    h('div', { class: 'linha' },
      h('button', {
        class: 'btn cresce', type: 'button',
        onclick: async () => {
          if (!await confirmar('Exportar planilhas?', 'Os arquivos ficam sem proteção de PIN. Guarde em lugar seguro.', 'Exportar')) return;
          try { if (await exportarPlanilhas()) toast('Planilhas geradas.'); } catch (e) { toast(e.message); }
        },
      }, 'Exportar planilhas')));
}
