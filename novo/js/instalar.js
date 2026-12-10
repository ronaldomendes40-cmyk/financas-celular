// Botão "Instalar na tela inicial": o Chrome avisa (beforeinstallprompt) quando o app pode ser instalado.
// Assim o ícone verde vai para a tela do celular sem procurar no menu do navegador.
import { h, toast } from './ui.js';

let pedido = null;
const ouvintes = new Set();
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pedido = e; ouvintes.forEach((f) => f()); });
window.addEventListener('appinstalled', () => { pedido = null; ouvintes.forEach((f) => f()); toast('App instalado. Procure o ícone verde "Finanças Novo".'); });

const instalado = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Card com o botão (quando o Chrome permite) ou com o passo a passo pelo menu. Nada, se já está instalado. */
export function cardInstalar() {
  if (instalado()) return null;
  const card = h('section', { class: 'card instalar' });
  const desenhar = () => {
    card.replaceChildren(h('h2', {}, 'Pôr o app novo na tela do celular'),
      pedido
        ? h('button', { class: 'btn primario bloco', type: 'button', onclick: async () => {
          const p = pedido; pedido = null; p.prompt();
          await p.userChoice.catch(() => null); desenhar();
        } }, 'Instalar "Finanças Novo"')
        : h('p', { class: 'sec pequeno' }, 'No Chrome: toque nos 3 pontinhos (⋮) no canto de cima e escolha "Instalar app" ou "Adicionar à tela inicial".'),
      h('p', { class: 'sec pequeno' }, 'Depois, segure o ícone verde na tela e arraste para perto do app anterior (ícone azul).'));
  };
  desenhar();
  ouvintes.add(desenhar);
  return card;
}
