// Dashboard: resumo do mês, salário x gastos, entradas por tipo, gastos por pessoa e por categoria
// (donuts clicáveis) e barras por dia.
import { api } from '../api.js';
import { barrasPorDia, donut } from '../charts.js';
import { abrirSheet, carregando, dataBr, erroBox, h, mesAtual, mesNome, moeda, seletorMes } from '../ui.js';
import { abrirEditor } from './editor.js';

let mesSel = mesAtual();

export async function viewDashboard(main) {
  const corpo = h('div', {}, carregando());
  const desenhar = async () => {
    corpo.replaceChildren(carregando());
    let d;
    try { d = await api('/api/dashboard', { params: { mes: mesSel } }); } catch (e) { corpo.replaceChildren(erroBox(e)); return; }
    const hoje = mesSel === mesAtual() ? new Date().getDate() : null;
    corpo.replaceChildren(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('span', {}, 'Entradas'), h('b', { class: 'num' }, moeda(d.entradas))),
        h('div', { class: 'kpi' }, h('span', {}, 'Gastos'), h('b', { class: 'num' }, moeda(d.saidas))),
        h('button', { class: 'kpi', type: 'button', onclick: () => { location.hash = `#/lancamentos?pendentes=1&mes=${mesSel}`; } },
          h('span', {}, 'Pendentes'), h('b', {}, String(d.pendentes)))),
      salarioEGastos(d),
      h('section', { class: 'card' }, h('h2', {}, 'Entradas por tipo'),
        donut(d.por_categoria_entrada, { vazio: 'Nenhuma entrada neste mês.', aoClicar: (f) => detalhe(f, 'categoria', desenhar, 'entrada') }),
        d.transferencias_entrada ? h('p', { class: 'sec pequeno' },
          `Também entrou ${moeda(d.transferencias_entrada)} de transferências suas (outra conta, poupança, resgate). `,
          'Esse valor não é somado nas entradas.') : null),
      h('section', { class: 'card' }, h('h2', {}, 'Gastos por pessoa'),
        donut(d.por_pessoa, { aoClicar: (f) => detalhe(f, 'pessoa', desenhar) })),
      h('section', { class: 'card' }, h('h2', {}, 'Gastos por categoria'),
        donut(d.por_categoria, { aoClicar: (f) => detalhe(f, 'categoria', desenhar) })),
      h('section', { class: 'card' }, h('h2', {}, 'Gastos por dia do mês'),
        barrasPorDia(d.por_dia, { hoje, aoClicar: (dia) => detalhe({ nome: `Dia ${dia.dia}`, dia: dia.dia }, 'dia', desenhar) })),
      h('p', { class: 'sec pequeno centro' }, 'Transferências e pagamento de fatura não entram nos gráficos.'),
    );
  };
  main.append(seletorMes(mesSel, (m) => { mesSel = m; main.replaceChildren(); viewDashboard(main); }), corpo);
  await desenhar();
}

function salarioEGastos(d) {
  const sobra = d.entradas - d.saidas;
  const linha = (rotulo, valor, classe = '') => h('li', { class: `linha entre item ${classe}` },
    h('span', { class: 'cresce' }, rotulo), h('span', { class: 'num' }, valor));
  return h('section', { class: 'card' }, h('h2', {}, 'Salário e gastos do mês'),
    h('ul', { class: 'lista' },
      linha('Salário', moeda(d.salario)),
      linha('Outras entradas (viagens, PIX, estornos...)', moeda(d.entradas - d.salario)),
      linha('Gastos', moeda(d.saidas)),
      linha(sobra >= 0 ? 'Sobrou no mês' : 'Faltou no mês', moeda(Math.abs(sobra)), sobra >= 0 ? 'entrada-tx forte' : 'erro forte')));
}

async function detalhe(fatia, tipo, redesenhar, sentido = 'saida') {
  const ids = fatia.outros ? fatia.outros : [fatia];
  const params = { mes: mesSel, ...(sentido === 'entrada' ? { tipo: 'entrada' } : {}) };
  // "Outros" agrega várias fatias: busca cada uma e junta
  const respostas = await Promise.all(ids.map((f) => api('/api/dashboard/detalhe', {
    params: { ...params, [tipo === 'pessoa' ? 'pessoa_id' : tipo === 'categoria' ? 'categoria_id' : 'dia']: tipo === 'dia' ? f.dia : f.id },
  })));
  const quebra = respostas.flatMap((r) => r.quebra);
  const lancs = respostas.flatMap((r) => r.lancamentos).sort((a, b) => b.data.localeCompare(a.data));
  const total = respostas.reduce((a, r) => a + r.total, 0);

  const tituloQuebra = tipo === 'categoria' ? 'Subcategorias' : 'Categorias';
  const reabrir = () => { redesenhar(); };
  abrirSheet(`${fatia.nome} — ${mesNome(mesSel)}`, h('div', {},
    h('p', {}, h('strong', { class: 'num' }, moeda(total)), h('span', { class: 'sec' }, ` em ${lancs.length} lançamento(s)`)),
    quebra.length > 1 || tipo !== 'dia' ? h('div', {},
      h('h3', { class: 'sec' }, tituloQuebra),
      h('ul', { class: 'lista' }, quebra.map((q) => h('li', { class: 'linha entre item' },
        h('span', { class: 'cresce' }, q.nome),
        h('span', { class: 'num' }, moeda(q.total)),
        h('span', { class: 'sec pequeno num' }, `${total ? Math.round((q.total / total) * 100) : 0}%`))))) : null,
    h('h3', { class: 'sec' }, 'Lançamentos'),
    h('ul', { class: 'lista' }, lancs.map((l) => h('li', {}, h('button', {
      class: 'item', type: 'button', onclick: () => abrirEditor(l, reabrir),
    },
    h('div', { class: 'cresce' },
      h('div', { class: 'desc' }, l.descricao),
      h('div', { class: 'sec pequeno' }, [dataBr(l.data), l.categoria, l.pessoa].filter(Boolean).join(' · '))),
    h('span', { class: 'num' }, moeda(l.valor_centavos))))))));
}
