'use strict';

/*
 * Integração com EmulatorJS (self-hosted em /emulatorjs/data/, núcleo mGBA)
 * ---------------------------------------------------------------------
 * A ponte com o core usa `EJS_emulator.gameManager.simulateInput(player, id, value)`.
 * Não é uma API pública documentada oficialmente, mas está presente e estável no
 * código-fonte atual (data/src/emulator.js, método keyChange) — é o mesmo caminho
 * que o próprio EmulatorJS usa internamente para transformar teclado/gamepad em
 * input do core, então é o ponto de integração mais confiável disponível hoje.
 *
 * Índices de botão = enum RETRO_DEVICE_ID_JOYPAD_* do libretro (estável há mais de
 * uma década, usada por todos os cores baseados em libretro, incluindo o mGBA).
 */
const PLAYER_INDEX = 0;

const BUTTON_INDEX = {
  B: 0,
  SELECT: 2,
  START: 3,
  UP: 4,
  DOWN: 5,
  LEFT: 6,
  RIGHT: 7,
  A: 8,
  L: 10,
  R: 11,
};

const EmulatorAdapter = {
  loadRom(file) {
    startEmulatorJS(file);
  },
  pressButton(button) {
    simulateInput(button, 1);
  },
  releaseButton(button) {
    simulateInput(button, 0);
  },
};

function simulateInput(button, value) {
  const buttonId = BUTTON_INDEX[button];
  if (buttonId === undefined) return;

  const emulator = window.EJS_emulator;
  if (!emulator || !emulator.started || !emulator.gameManager) return;

  emulator.gameManager.simulateInput(PLAYER_INDEX, buttonId, value);
}

let emulatorBootstrapped = false;

function startEmulatorJS(file) {
  if (emulatorBootstrapped) {
    // EmulatorJS não foi feito para trocar de ROM numa instância já iniciada;
    // recarregar a página é a forma suportada de começar um novo jogo.
    location.reload();
    return;
  }
  emulatorBootstrapped = true;

  document.getElementById('rom-picker').setAttribute('hidden', '');

  window.EJS_player = '#game';
  window.EJS_core = 'gba';
  window.EJS_pathtodata = '/emulatorjs/data/';
  // Testado num Chromium real: passar o File direto em EJS_gameUrl quebra em
  // um caminho de código que assume string (`gameUrl.startsWith`, ver
  // getBaseFileName/saveInBrowserSupported em data/src/emulator.js). Blob URL
  // + EJS_gameName é o caminho que de fato funciona nesta versão.
  window.EJS_gameUrl = URL.createObjectURL(file);
  window.EJS_gameName = file.name;
  window.EJS_language = 'pt-BR';
  window.EJS_startOnLoaded = true;
  window.EJS_noAutoFocus = true;

  const script = document.createElement('script');
  script.src = '/emulatorjs/data/loader.js';
  document.body.appendChild(script);
}

// --- Pareamento via WebSocket -------------------------------------------
//
// O WebSocket cai e reconecta sozinho com frequência (o SO throttla/suspende
// abas em segundo plano, Wi-Fi oscila) — cada reconexão do socket.io gera um
// id novo. Por isso guardamos code+resumeToken em memória e, ao reconectar,
// pedimos pro servidor RETOMAR a mesma sala em vez de criar uma do zero
// (perderia o controller pareado sem nenhum aviso visível).

const socket = io({ transports: ['websocket'] });

const pairingOverlay = document.getElementById('pairing-overlay');
const pairingCodeEl = document.getElementById('pairing-code');
const pairingUrlEl = document.getElementById('pairing-url');
const pairingExpiryEl = document.getElementById('pairing-expiry');
const controllerStatusEl = document.getElementById('controller-status');
const networkStatusEl = document.getElementById('network-status');

pairingUrlEl.textContent = `${location.origin}/controller/`;

let expiryTimer = null;
let currentCode = null;
let currentResumeToken = null;

function showPairingUi() {
  pairingOverlay.hidden = false;
  controllerStatusEl.hidden = true;
}

function requestFreshCode() {
  clearInterval(expiryTimer);
  currentCode = null;
  currentResumeToken = null;
  pairingCodeEl.textContent = '------';
  pairingExpiryEl.textContent = '';
  showPairingUi();
  socket.emit('host:create');
}

socket.on('connect', () => {
  networkStatusEl.hidden = true;
  if (currentCode && currentResumeToken) {
    socket.emit('host:create', { resumeCode: currentCode, resumeToken: currentResumeToken });
  } else {
    socket.emit('host:create');
  }
});

socket.on('disconnect', () => {
  networkStatusEl.hidden = false;
});

socket.on('host:created', ({ code, expiresAt, resumeToken, controllerConnected }) => {
  currentCode = code;
  currentResumeToken = resumeToken;
  pairingCodeEl.textContent = code;

  if (controllerConnected) {
    // Sessão retomada com o controller ainda pareado: não precisa reexibir o código.
    clearInterval(expiryTimer);
    pairingOverlay.hidden = true;
    controllerStatusEl.hidden = false;
    return;
  }

  showPairingUi();
  expiryTimer = setInterval(() => {
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0) {
      pairingExpiryEl.textContent = 'Código expirado.';
      clearInterval(expiryTimer);
      return;
    }
    pairingExpiryEl.textContent = `Expira em ${Math.ceil(remainingMs / 1000)}s`;
  }, 1000);
});

socket.on('host:controller_connected', () => {
  clearInterval(expiryTimer);
  pairingOverlay.hidden = true;
  controllerStatusEl.hidden = false;
});

socket.on('controller:disconnected', () => {
  controllerStatusEl.hidden = true;
  requestFreshCode();
});

socket.on('input:event', ({ button, action }) => {
  if (action === 'down') {
    EmulatorAdapter.pressButton(button);
  } else {
    EmulatorAdapter.releaseButton(button);
  }
});

// --- Controles locais da página -----------------------------------------

document.getElementById('new-code-btn').addEventListener('click', requestFreshCode);

document.getElementById('fullscreen-btn').addEventListener('click', () => {
  const wrap = document.getElementById('screen-wrap');
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else {
    wrap.requestFullscreen?.().catch((err) => console.warn('Fullscreen indisponível:', err));
  }
});

document.getElementById('rom-input').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  EmulatorAdapter.loadRom(file);
});
