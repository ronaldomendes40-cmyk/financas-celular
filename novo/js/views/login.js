// Telas de primeiro acesso, login e recuperação de PIN.
import { api } from '../api.js';
import { h } from '../ui.js';
import { cardInstalar } from '../instalar.js';

function campoPin(rotulo, autocomplete = 'current-password') {
  const input = h('input', {
    type: 'password', inputmode: 'numeric', autocomplete, class: 'pin-input', required: true,
    maxlength: 128, enterkeyhint: 'go',
  });
  return [input, h('label', { class: 'campo' }, rotulo, input)];
}

function alternarTeclado(inputs) {
  return h('button', {
    class: 'btn link', type: 'button',
    onclick: (e) => {
      const numerico = inputs[0].inputMode === 'numeric';
      inputs.forEach((i) => { i.inputMode = numerico ? 'text' : 'numeric'; });
      e.target.textContent = numerico ? 'Usar teclado numérico' : 'Usar senha com letras';
      inputs[0].focus();
    },
  }, 'Usar senha com letras');
}

function tela(main, titulo, ...conteudo) {
  main.replaceChildren(h('div', { class: 'login' },
    h('div', { class: 'logo', 'aria-hidden': 'true' }, '💰'),
    h('h1', {}, titulo), ...conteudo, cardInstalar()));
}

function mostrarCodigo(main, codigo, continuar, titulo = 'Guarde seu código de recuperação') {
  tela(main, titulo,
    h('p', { class: 'sec centro' }, 'Se você esquecer o PIN, este código permite criar outro. Ele aparece só agora.'),
    h('div', { class: 'codigo' }, codigo),
    h('p', { class: 'aviso' }, 'Anote ou imprima e guarde fora do celular (ex.: papel na gaveta ou gerenciador de senhas). Os dados ficam criptografados: sem o PIN e sem este código, ninguém consegue abri-los — nem você.'),
    h('button', { class: 'btn primario bloco', type: 'button', onclick: continuar }, 'Já guardei, continuar'));
}

function contagem(el, ateIso, aoTerminar) {
  const ate = new Date(ateIso).getTime();
  const tick = () => {
    const resta = Math.max(0, Math.ceil((ate - Date.now()) / 1000));
    if (!el.isConnected) return;
    if (!resta) { el.textContent = ''; aoTerminar(); return; }
    const m = Math.floor(resta / 60), s = resta % 60;
    el.textContent = `Bloqueado por excesso de tentativas. Tente novamente em ${m}:${String(s).padStart(2, '0')}.`;
    setTimeout(tick, 1000);
  };
  tick();
}

export function telaLogin(main, status, entrar, motivo) {
  if (!status.configurado) return telaConfigurar(main, status, entrar);

  const [pin, rotulo] = campoPin('PIN ou senha');
  const msg = h('p', { class: 'erro centro', role: 'alert' }, motivo || '');
  const btn = h('button', { class: 'btn primario bloco', type: 'submit' }, 'Entrar');
  const bloquearForm = (ate) => {
    btn.disabled = true; pin.disabled = true;
    msg.classList.add('erro');
    contagem(msg, ate, () => { btn.disabled = false; pin.disabled = false; pin.focus(); });
  };
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        await api('/api/auth/login', { method: 'POST', json: { pin: pin.value } });
        entrar();
      } catch (err) {
        pin.value = '';
        if (err.corpo.bloqueado_ate) return bloquearForm(err.corpo.bloqueado_ate);
        msg.textContent = err.message;
        btn.disabled = false;
        pin.focus();
      }
    },
  }, rotulo, msg, btn);

  tela(main, 'Finanças da Família', h('p', { class: 'sec centro' }, 'Digite o PIN da família'),
    form,
    h('div', { class: 'linha entre' }, alternarTeclado([pin]),
      h('button', { class: 'btn link', type: 'button', onclick: () => telaRecuperar(main, status, entrar) }, 'Esqueci o PIN')));
  if (status.bloqueado_ate) bloquearForm(status.bloqueado_ate); else pin.focus();
}

function telaConfigurar(main, status, entrar) {
  const [pin, r1] = campoPin(`Crie um PIN ou senha (mín. ${status.pin_min} caracteres)`, 'new-password');
  const [pin2, r2] = campoPin('Repita', 'new-password');
  const msg = h('p', { class: 'erro', role: 'alert' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (pin.value !== pin2.value) { msg.textContent = 'Os dois valores não conferem.'; return; }
      try {
        const r = await api('/api/auth/configurar', { method: 'POST', json: { pin: pin.value } });
        mostrarCodigo(main, r.codigo_recuperacao, entrar);
      } catch (err) { msg.textContent = err.message; }
    },
  }, r1, r2, msg, h('button', { class: 'btn primario bloco', type: 'submit' }, 'Criar PIN'));
  tela(main, 'Bem-vindo!', h('p', { class: 'sec centro' }, 'Primeiro acesso: crie o PIN único da família.'), form, alternarTeclado([pin, pin2]),
    h('hr', {}),
    h('p', { class: 'sec centro' }, 'Já usava o app em outro celular?'),
    h('button', { class: 'btn bloco', type: 'button', onclick: () => telaRestaurar(main, status, entrar) }, 'Restaurar um backup'));
  pin.focus();
}

function telaRecuperar(main, status, entrar) {
  const codigo = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', required: true, placeholder: 'XXXX-XXXX-XXXX-XXXX', spellcheck: false });
  const [pin, r1] = campoPin('Novo PIN ou senha', 'new-password');
  const [pin2, r2] = campoPin('Repita o novo PIN', 'new-password');
  const msg = h('p', { class: 'erro', role: 'alert' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (pin.value !== pin2.value) { msg.textContent = 'Os dois PINs não conferem.'; return; }
      try {
        const r = await api('/api/auth/recuperar', { method: 'POST', json: { codigo: codigo.value, novo_pin: pin.value } });
        mostrarCodigo(main, r.codigo_recuperacao, entrar, 'PIN alterado! Este é o NOVO código');
      } catch (err) {
        msg.textContent = err.corpo.bloqueado_ate
          ? `Muitas tentativas. Tente de novo após ${new Date(err.corpo.bloqueado_ate).toLocaleTimeString('pt-BR')}.`
          : err.message;
      }
    },
  }, h('label', { class: 'campo' }, 'Código de recuperação', codigo), r1, r2, msg,
  h('button', { class: 'btn primario bloco', type: 'submit' }, 'Criar novo PIN'));
  tela(main, 'Recuperar acesso',
    h('p', { class: 'sec' }, 'Use o código de recuperação que apareceu quando o PIN foi criado.'),
    form,
    h('p', { class: 'sec pequeno' }, 'Perdeu o PIN e o código? Os dados deste celular não podem ser abertos. Se você tiver um backup, apague os dados (abaixo) e restaure o backup com o PIN ou o código da época dele.'),
    h('button', { class: 'btn link perigo', type: 'button', onclick: () => telaApagar(main, entrar) }, 'Apagar os dados deste celular'),
    h('button', { class: 'btn link', type: 'button', onclick: () => telaLogin(main, status, entrar) }, '‹ Voltar'));
  codigo.focus();
}

async function lerBackup(input) {
  const f = input.files[0];
  if (!f) throw new Error('Escolha o arquivo de backup.');
  try { return JSON.parse(await f.text()); } catch { throw new Error('Este arquivo não é um backup do Finanças da Família.'); }
}

function telaRestaurar(main, status, entrar) {
  const arquivo = h('input', { type: 'file', accept: '.json,application/json', required: true });
  const [segredo, r1] = campoPin('PIN (ou código de recuperação) da época do backup');
  const msg = h('p', { class: 'erro', role: 'alert' });
  const btn = h('button', { class: 'btn primario bloco', type: 'submit' }, 'Restaurar');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true; msg.textContent = '';
      try {
        const backup = await lerBackup(arquivo);
        await api('/api/backup/restaurar-novo', { method: 'POST', json: { backup, segredo: segredo.value } });
        entrar();
      } catch (err) { msg.textContent = err.message; btn.disabled = false; }
    },
  }, h('label', { class: 'campo' }, 'Arquivo de backup (.json)', arquivo), r1, msg, btn);
  tela(main, 'Restaurar backup',
    h('p', { class: 'sec' }, 'Depois de restaurar, o PIN deste celular passa a ser o mesmo da época do backup.'),
    form, alternarTeclado([segredo]),
    h('button', { class: 'btn link', type: 'button', onclick: () => telaLogin(main, status, entrar) }, '‹ Voltar'));
}

function telaApagar(main, entrar) {
  const conf = h('input', { type: 'text', autocomplete: 'off', required: true, placeholder: 'APAGAR' });
  const msg = h('p', { class: 'erro', role: 'alert' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (conf.value.trim().toUpperCase() !== 'APAGAR') { msg.textContent = 'Digite APAGAR para confirmar.'; return; }
      try {
        await api('/api/apagar-tudo', { method: 'POST' });
      } catch (err) { msg.textContent = err.message; return; }
      telaLogin(main, await api('/api/auth/status'), entrar);
    },
  }, h('label', { class: 'campo' }, 'Para confirmar, digite APAGAR', conf), msg,
  h('button', { class: 'btn perigo bloco', type: 'submit' }, 'Apagar tudo deste celular'));
  tela(main, 'Apagar dados',
    h('p', { class: 'aviso' }, 'Todos os lançamentos, cadastros e regras DESTE celular serão apagados para sempre. Backups já salvos fora do celular não são afetados.'),
    form,
    h('button', { class: 'btn link', type: 'button', onclick: async () => telaLogin(main, await api('/api/auth/status'), entrar) }, '‹ Voltar'));
}
