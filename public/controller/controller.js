'use strict';

// O WebSocket cai e reconecta sozinho com frequência em celular (tela apaga,
// app vai pra segundo plano, troca de rede) — cada reconexão do socket.io gera
// um id novo. Guardamos code+resumeToken em memória e, ao reconectar, tentamos
// retomar a mesma sala em vez de deixar os toques seguintes caírem no vazio
// silenciosamente (era exatamente esse o sintoma: "às vezes o input não vai").
const socket = io({ transports: ['websocket'] });

const joinScreen = document.getElementById('join-screen');
const joinForm = document.getElementById('join-form');
const codeInput = document.getElementById('code-input');
const joinError = document.getElementById('join-error');
const gamepadScreen = document.getElementById('gamepad-screen');
const connectionStatus = document.getElementById('connection-status');

const ERROR_MESSAGES = {
  invalid_code: 'Código inválido ou expirado.',
  rate_limited: 'Muitas tentativas. Aguarde alguns segundos e tente novamente.',
};

let currentCode = null;
let currentResumeToken = null;

function backToJoinScreen(message) {
  currentCode = null;
  currentResumeToken = null;
  gamepadScreen.hidden = true;
  joinScreen.hidden = false;
  joinError.textContent = message ?? '';
}

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const code = codeInput.value.trim().toUpperCase();
  if (code.length !== 6) {
    joinError.textContent = 'O código tem 6 caracteres.';
    return;
  }
  joinError.textContent = '';
  socket.emit('controller:join', { code });
});

socket.on('controller:joined', ({ code, resumeToken }) => {
  currentCode = code;
  currentResumeToken = resumeToken;
  joinError.textContent = '';
  joinScreen.hidden = true;
  gamepadScreen.hidden = false;
  attemptLandscapeLock();
});

socket.on('controller:join_error', ({ reason }) => {
  // Se a tela de login já está escondida, esse erro só pode ter vindo de uma
  // tentativa automática de retomada pós-reconexão, não de um submit manual.
  const wasSilentResume = joinScreen.hidden;
  if (wasSilentResume) {
    // Tentativa de retomada automática pós-reconexão falhou (carência expirou):
    // a sessão realmente acabou, volta pra tela de login com uma mensagem clara.
    backToJoinScreen('A conexão caiu e não deu tempo de retomar. Digite o código de novo.');
    return;
  }
  joinError.textContent = ERROR_MESSAGES[reason] ?? 'Não foi possível conectar.';
});

socket.on('host:disconnected', () => {
  backToJoinScreen('O emulador foi desconectado.');
});

socket.on('disconnect', () => {
  connectionStatus.textContent = 'Reconectando…';
});

socket.on('connect', () => {
  connectionStatus.textContent = 'Conectado';
  if (currentCode && currentResumeToken) {
    socket.emit('controller:join', { code: currentCode, resumeToken: currentResumeToken });
  }
});

function attemptLandscapeLock() {
  const el = document.documentElement;
  el.requestFullscreen?.()
    .then(() => screen.orientation?.lock?.('landscape'))
    .catch(() => {
      // Melhor esforço: alguns navegadores exigem tela cheia pra travar orientação,
      // outros nem suportam. O CSS já mostra a dica de girar o aparelho.
    });
}

// --- Botões: pointer events cobrem touch e mouse com a mesma lógica -----

function sendInput(button, action) {
  socket.emit('input:event', { button, action });
}

document.querySelectorAll('.pad-btn').forEach((btn) => {
  const button = btn.dataset.button;

  btn.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    btn.setPointerCapture(event.pointerId);
    btn.classList.add('active');
    sendInput(button, 'down');
  });

  const release = (event) => {
    if (!btn.classList.contains('active')) return;
    btn.classList.remove('active');
    sendInput(button, 'up');
  };

  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('pointerleave', release);
});

document.addEventListener('contextmenu', (event) => event.preventDefault());
