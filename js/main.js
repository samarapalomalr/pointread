// Ponto de entrada: liga o PDF, o mouse, o leitor, a voz e a tradução.

import { CONFIG } from './config.js';
import { renderPdf } from './pdfView.js';
import { Speech } from './speech.js';
import { Reader } from './reader.js';
import { translate, warmUp } from './translator.js';

const $ = (sel) => document.querySelector(sel);

const ui = {
  file: $('#file-input'),
  openBtn: $('#open-btn'),
  sampleBtn: $('#sample-btn'),
  stopBtn: $('#stop-btn'),
  translateToggle: $('#translate-toggle'),
  voice: $('#voice-select'),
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
const speech = new Speech({ rate: CONFIG.speechRate });
const reader = new Reader({ speech, onRead: showCard });

if (!speech.supported) {
  setStatus('Este navegador não tem síntese de voz. Use Chrome ou Edge.');
}

speech.ready.then((voices) => {
  ui.voice.innerHTML = '';
  for (const v of voices) {
    const opt = new Option(`${v.name} (${v.lang})`, v.name);
    if (v === speech.voice) opt.selected = true;
    ui.voice.add(opt);
  }
  if (!voices.length) ui.voice.add(new Option('Nenhuma voz em inglês encontrada', ''));
});
ui.voice.addEventListener('change', () => speech.setVoice(ui.voice.value));

ui.rate.value = String(CONFIG.speechRate);
ui.rateValue.textContent = `${CONFIG.speechRate.toFixed(2)}×`;
ui.rate.addEventListener('input', () => {
  speech.rate = Number(ui.rate.value);
  ui.rateValue.textContent = `${speech.rate.toFixed(2)}×`;
});

ui.stopBtn.addEventListener('click', () => speech.stop());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    speech.stop();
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
  ui.empty.hidden = true;
  setStatus(`Abrindo ${name}…`);
  try {
    const { words, numPages } = await renderPdf(buffer, ui.viewer, {
      maxPageWidth: CONFIG.maxPageWidth,
      onProgress: (n, total) => setStatus(`Renderizando página ${n}/${total}…`),
    });
    reader.setWords(words);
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
ui.viewer.addEventListener('click', (e) => reader.readSentenceAt(e.clientX, e.clientY));

// --- laço principal -------------------------------------------------------------
function loop(now) {
  drawCursor();
  reader.update(mouse, now);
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
