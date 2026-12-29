// Ponto de entrada: liga o PDF, o mouse, o leitor, a voz e a tradução.

import { CONFIG } from './config.js';
import { renderPdf } from './pdfView.js';
import { Speech } from './speech.js';
import { Reader } from './reader.js';
import { Practice } from './practice.js';
import { NeuralSpeech } from './neuralSpeech.js';
import { SERVER } from './serverVoice.js';
import { translate, warmUp } from './translator.js';

const $ = (sel) => document.querySelector(sel);

const ui = {
  file: $('#file-input'),
  openBtn: $('#open-btn'),
  sampleBtn: $('#sample-btn'),
  stopBtn: $('#stop-btn'),
  translateToggle: $('#translate-toggle'),
  practiceToggle: $('#practice-toggle'),
  voice: $('#voice-select'),
  quality: $('#quality-select'),
  voiceStatus: $('#voice-status'),
  rate: $('#rate'),
  rateValue: $('#rate-value'),
  viewer: $('#viewer'),
  empty: $('#empty-state'),
  status: $('#status'),
  cursor: $('#cursor'),
  card: $('#card'),
  cardKind: $('#card-kind'),
  cardOriginal: $('#card-original'),
  cardTranslation: $('#card-translation'),
  cardTranslateBtn: $('#card-translate'),
  cardClose: $('#card-close'),
};

// --- voz + leitor -------------------------------------------------------------
// Voz principal: neural (Kokoro). Enquanto ela carrega, o último pedido espera.
// A voz do navegador só é usada se a pessoa escolher ou se a neural falhar.
const SYSTEM = 'system';
const { qualities } = CONFIG.tts;
const system = new Speech({ rate: CONFIG.speechRate });
const LIGHT = qualities[0].dtype;
ui.quality.add(new Option('Rápida (servidor)', SERVER));
for (const q of qualities) ui.quality.add(new Option(q.label, q.dtype));
ui.quality.value = readSetting('pointread.engine') ?? SERVER;
if (!ui.quality.value) ui.quality.value = SERVER;

const neural = new NeuralSpeech({ rate: CONFIG.speechRate, dtype: ui.quality.value, onStatus: showVoiceStatus });
let engine = neural;

// o leitor fala por esta "fachada", que encaminha para o motor ativo
const speech = {
  speak: (words, opts) => engine.speak(words, opts),
  prefetch: (word, sentence) => engine !== neural || neural.prefetch(word, sentence),
  stop: () => {
    neural.stop();
    system.stop();
  },
};
const reader = new Reader({ speech, onRead: showCard });

// --- ler em voz alta e ser avaliado ---------------------------------------------
const practice = new Practice({ root: $('#practice'), speech });
ui.practiceToggle.checked = false; // o Firefox guarda a posição ao recarregar
ui.practiceToggle.addEventListener('change', () => {
  hideCard();
  practice.toggle(ui.practiceToggle.checked);
});

function listNeuralVoices() {
  ui.voice.innerHTML = '';
  for (const v of neural.voices) ui.voice.add(new Option(v.label, v.id));
  if (system.supported) ui.voice.add(new Option('Voz do navegador', SYSTEM));
  ui.voice.value = neural.voice;
  engine = neural;
}
listNeuralVoices();

async function listSystemVoices() {
  engine = system;
  const voices = await system.ready;
  if (engine !== system) return; // a voz neural voltou enquanto esperava
  ui.voice.innerHTML = '';
  for (const v of voices) {
    const opt = new Option(`${v.name} (${v.lang})`, v.name);
    if (v === system.voice) opt.selected = true;
    ui.voice.add(opt);
  }
  if (!voices.length) setStatus('⚠️ Nenhuma voz disponível. Veja o console (F12) e o README.');
}

ui.voice.addEventListener('change', () => {
  speech.stop();
  if (neural.state === 'error') return system.setVoice(ui.voice.value);
  engine = ui.voice.value === SYSTEM ? system : neural;
  neural.setVoice(ui.voice.value);
});

ui.quality.addEventListener('change', () => {
  saveSetting('pointread.engine', ui.quality.value);
  speech.stop();
  neural.load(ui.quality.value);
  listNeuralVoices();
});

function readSetting(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage indisponível
  }
}
function saveSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage indisponível: vale só para esta visita */
  }
}

function showVoiceStatus({ state, progress, message, where }) {
  const el = ui.voiceStatus;
  el.className = `voice-status ${state}`;
  if (state === 'loading') {
    el.textContent = progress ? `🎙️ Baixando voz ${Math.round(progress)}%` : '🎙️ Carregando voz…';
    el.title =
      (ui.quality.value === SERVER ? 'O servidor de voz está acordando. ' : 'Na primeira vez a voz neural é baixada; depois fica no cache do navegador. ') +
      'O último trecho pedido é lido assim que ela ficar pronta.';
  } else if (state === 'ready') {
    el.textContent = '🎙️ Voz neural pronta';
    el.title = {
      nuvem: 'Kokoro-82M no servidor do site: o trecho lido é enviado para gerar a voz',
      local: 'Kokoro-82M gerado neste computador pelo servidor.py',
    }[where] ?? 'Kokoro-82M rodando no seu navegador';
  } else if (state === 'blocked' || state === 'playError') {
    setStatus(`🔇 ${message}`);
  } else if (state === 'error' && neural.dtype === SERVER) {
    // sem servidor de voz (ou fora do ar): gera no navegador, só nesta visita
    console.warn('[PointRead] Servidor de voz indisponível:', message);
    ui.quality.value = LIGHT;
    neural.load(LIGHT);
  } else if (state === 'error' && neural.dtype !== LIGHT) {
    // o modelo maior pode não caber na memória: volta para o leve
    console.warn('[PointRead] Qualidade melhor indisponível:', message);
    ui.quality.value = LIGHT;
    saveSetting('pointread.engine', LIGHT);
    setStatus('⚠️ A voz de melhor qualidade não carregou neste computador. Voltando para a leve.');
    neural.load(ui.quality.value);
  } else if (state === 'error') {
    listSystemVoices();
    el.textContent = '🎙️ Voz do sistema';
    el.title = `Voz neural indisponível: ${message}`;
    setStatus(`⚠️ Voz neural indisponível (${message}). Usando a voz do navegador.`);
  }
}

ui.rate.value = String(CONFIG.speechRate);
ui.rateValue.textContent = `${CONFIG.speechRate.toFixed(2)}×`;
ui.rate.addEventListener('input', () => {
  neural.rate = system.rate = Number(ui.rate.value);
  ui.rateValue.textContent = `${neural.rate.toFixed(2)}×`;
});

// o navegador só libera áudio depois de um clique ou tecla na página
window.addEventListener('pointerdown', () => neural.unlock(), { once: true, capture: true });

ui.stopBtn.addEventListener('click', () => speech.stop());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    speech.stop();
    practice.escape();
    hideCard();
  }
});

// --- tradução -------------------------------------------------------------------
try {
  ui.translateToggle.checked = localStorage.getItem('pointread.translate') === '1';
} catch {
  /* storage indisponível: começa desligado */
}
ui.translateToggle.addEventListener('change', () => {
  if (ui.translateToggle.checked) warmUp(); // o clique permite baixar o modelo nativo
  try {
    localStorage.setItem('pointread.translate', ui.translateToggle.checked ? '1' : '0');
  } catch {
    /* ignora */
  }
});

let lastText = '';
let requestId = 0;

ui.cardTranslateBtn.addEventListener('click', () => {
  warmUp();
  runTranslation(lastText);
});

async function runTranslation(text) {
  const id = ++requestId;
  ui.cardTranslateBtn.hidden = true;
  ui.cardTranslation.hidden = false;
  ui.cardTranslation.className = 'card-translation loading';
  ui.cardTranslation.textContent = 'Traduzindo…';
  scheduleHide(CONFIG.cardMsWithTranslation);
  try {
    const { text: out, engine } = await translate(text);
    if (id !== requestId) return; // chegou depois de uma leitura mais nova
    ui.cardTranslation.className = 'card-translation';
    ui.cardTranslation.textContent = out;
    ui.cardTranslation.title = `Tradução: ${engine}`;
  } catch (err) {
    if (id !== requestId) return;
    ui.cardTranslation.className = 'card-translation error';
    ui.cardTranslation.textContent = `Não foi possível traduzir: ${err.message}`;
  }
}

// --- cartão "o que está sendo lido" ---------------------------------------------
let hideTimer;

function showCard(text, kind) {
  lastText = text;
  requestId++; // descarta traduções pendentes da leitura anterior
  ui.cardKind.textContent = `🔊 ${kind}`;
  ui.cardOriginal.textContent = text;
  ui.card.classList.add('show');

  if (ui.translateToggle.checked) {
    runTranslation(text);
  } else {
    ui.cardTranslation.hidden = true;
    ui.cardTranslateBtn.hidden = false;
    scheduleHide(CONFIG.cardMs);
  }
}

function scheduleHide(ms) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!ui.card.matches(':hover')) hideCard();
  }, ms);
}

function hideCard() {
  clearTimeout(hideTimer);
  ui.card.classList.remove('show');
}

ui.card.addEventListener('mouseleave', () => scheduleHide(2500));
ui.cardClose.addEventListener('click', hideCard);

// --- carregar PDF ---------------------------------------------------------------
ui.openBtn.addEventListener('click', () => ui.file.click());
ui.file.addEventListener('change', () => ui.file.files[0] && loadFile(ui.file.files[0]));

ui.sampleBtn.addEventListener('click', async () => {
  const res = await fetch('samples/sample.pdf');
  if (!res.ok) return setStatus('Não achei samples/sample.pdf.');
  loadPdf(await res.arrayBuffer(), 'sample.pdf');
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) document.body.classList.remove('dragging');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
});

async function loadFile(file) {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    return setStatus('Escolha um arquivo .pdf');
  }
  loadPdf(await file.arrayBuffer(), file.name);
}

async function loadPdf(buffer, name) {
  speech.stop();
  hideCard();
  reader.setWords([]);
  practice.setWords([]);
  ui.empty.hidden = true;
  setStatus(`Abrindo ${name}…`);
  try {
    const { words, numPages } = await renderPdf(buffer, ui.viewer, {
      maxPageWidth: CONFIG.maxPageWidth,
      onProgress: (n, total) => setStatus(`Renderizando página ${n}/${total}…`),
    });
    reader.setWords(words);
    practice.setWords(words);
    if (!words.length) {
      setStatus(`${name}: nenhum texto encontrado. O PDF pode ser escaneado (imagem) — veja o README sobre OCR.`);
    } else {
      setStatus(`${name} · ${numPages} página(s) · ${words.length} palavras`);
    }
  } catch (err) {
    console.error(err);
    ui.empty.hidden = false;
    setStatus(`Erro ao abrir o PDF: ${err.message}`);
  }
}

// --- mouse -------------------------------------------------------------------------
const mouse = { x: 0, y: 0, active: false };

window.addEventListener('mousemove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.active = !!e.target.closest?.('#viewer');
});
document.addEventListener('mouseleave', () => (mouse.active = false));
ui.viewer.addEventListener('click', (e) => {
  if (!practice.on) return reader.readSentenceAt(e.clientX, e.clientY);
  const word = e.target.closest('.word');
  if (word) practice.pick(Number(word.dataset.idx));
});

// --- laço principal -------------------------------------------------------------
function loop(now) {
  drawCursor();
  // no modo de leitura, passar o mouse não fala: atrapalharia a gravação
  reader.update(practice.on ? { ...mouse, active: false } : mouse, now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

function drawCursor() {
  const c = ui.cursor;
  const show = mouse.active && !!reader.hover;
  c.hidden = !show;
  if (!show) return;
  c.style.transform = `translate(${mouse.x}px, ${mouse.y}px)`;
  c.style.setProperty('--dwell', reader.dwellProgress.toFixed(3));
}

function setStatus(msg) {
  ui.status.textContent = msg;
}
