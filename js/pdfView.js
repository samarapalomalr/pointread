// Renderiza o PDF e cria uma camada de "palavras" posicionadas sobre cada
// página. Cada palavra vira um <span> com posição exata, o que permite
// descobrir qual palavra está sob o dedo com document.elementFromPoint.

import * as pdfjsLib from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs';

const TERMINATOR = /[.!?]["'”’)\]]*$/;

/**
 * @typedef {Object} Word
 * @property {string} text
 * @property {HTMLSpanElement} el
 * @property {number} idx   posição global na ordem de leitura
 * @property {number} line  id global da linha
 * @property {number} page  número da página (1..n)
 * @property {number} size  altura da fonte (px)
 */

/**
 * @param {ArrayBuffer} data
 * @param {HTMLElement} container
 * @param {{maxPageWidth:number, onProgress?:(p:number,total:number)=>void}} opts
 * @returns {Promise<{words: Word[], numPages: number}>}
 */
export async function renderPdf(data, container, { maxPageWidth, onProgress }) {
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  container.innerHTML = '';

  const words = [];
  let lineId = 0;
  const measureCtx = document.createElement('canvas').getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const targetWidth = Math.min(maxPageWidth, window.innerWidth - 32);

  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const scale = targetWidth / base.width;
    const viewport = page.getViewport({ scale });

    // --- página + canvas ---------------------------------------------------
    const pageEl = document.createElement('div');
    pageEl.className = 'page';
    pageEl.style.width = `${viewport.width}px`;
    pageEl.style.height = `${viewport.height}px`;
    pageEl.dataset.page = String(n);

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    pageEl.appendChild(canvas);

    const layer = document.createElement('div');
    layer.className = 'word-layer';
    pageEl.appendChild(layer);
    container.appendChild(pageEl);

    await page.render({
      canvasContext: canvas.getContext('2d'),
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    }).promise;

    // --- extração de palavras com coordenadas -------------------------------
    const textContent = await page.getTextContent();
    const raw = extractWords(textContent.items, viewport, scale, measureCtx);
    const lines = groupIntoLines(raw, viewport.width);

    for (const line of lines) {
      for (const w of line.words) {
        const el = document.createElement('span');
        el.className = 'word';
        el.textContent = w.text;
        // a caixa de clique é um pouco mais alta que a fonte: facilita mirar
        el.style.left = `${w.left}px`;
        el.style.top = `${w.top - w.fontH * 0.15}px`;
        el.style.width = `${Math.max(w.width, 4)}px`;
        el.style.height = `${w.fontH * 1.3}px`;
        el.style.fontSize = `${w.fontH}px`;
        el.dataset.idx = String(words.length);
        layer.appendChild(el);
        words.push({ text: w.text, el, idx: words.length, line: lineId, page: n, size: w.fontH });
      }
      lineId++;
    }

    onProgress?.(n, pdf.numPages);
  }

  return { words, numPages: pdf.numPages };
}

/** Quebra cada item de texto do PDF.js em palavras com caixa própria. */
function extractWords(items, viewport, scale, ctx) {
  const out = [];
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    // ignora texto rotacionado (marcas d'água, rótulos verticais)
    if (Math.abs(tx[1]) > 1e-3 || Math.abs(tx[2]) > 1e-3) continue;

    const fontH = Math.hypot(tx[2], tx[3]);
    const x = tx[4];
    const baseline = tx[5];
    const itemWidth = item.width * scale;
    if (fontH <= 0 || itemWidth <= 0) continue;

    // O PDF só informa a largura do trecho inteiro. Medimos com uma fonte
    // genérica e reescalamos para dividir a largura entre as palavras.
    ctx.font = `${fontH}px sans-serif`;
    const fullW = ctx.measureText(item.str).width || 1;
    const k = itemWidth / fullW;

    for (const m of item.str.matchAll(/\S+/g)) {
      const left = x + ctx.measureText(item.str.slice(0, m.index)).width * k;
      const width = ctx.measureText(m[0]).width * k;
      out.push({ text: m[0], left, width, top: baseline - fontH, baseline, fontH });
    }
  }
  return out;
}

/**
 * Agrupa palavras em linhas e define a ordem de leitura.
 * Detecta páginas em duas colunas (comum em artigos científicos) e, nesse
 * caso, lê a coluna da esquerda inteira antes da direita.
 */
function groupIntoLines(raw, pageWidth) {
  if (!raw.length) return [];
  raw.sort((a, b) => a.baseline - b.baseline || a.left - b.left);

  // 1) linhas "físicas": mesma altura de base, com tolerância
  const rows = [];
  for (const w of raw) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(w.baseline - row.baseline) < row.fontH * 0.5) {
      row.words.push(w);
    } else {
      rows.push({ baseline: w.baseline, fontH: w.fontH, words: [w] });
    }
  }

  // 2) cada linha física é cortada onde há um vão horizontal grande
  const segments = [];
  for (const row of rows) {
    row.words.sort((a, b) => a.left - b.left);
    let seg = null;
    for (const w of row.words) {
      const prev = seg?.words[seg.words.length - 1];
      if (prev && w.left - (prev.left + prev.width) > row.fontH * 2.5) seg = null;
      if (!seg) {
        seg = { words: [], top: row.baseline, rowIndex: segments.length, row };
        segments.push(seg);
      }
      seg.words.push(w);
    }
  }
  for (const s of segments) {
    s.left = s.words[0].left;
    const last = s.words[s.words.length - 1];
    s.right = last.left + last.width;
  }

  // 3) detecção simples de duas colunas
  const mid = pageWidth / 2;
  let splitRows = 0;
  for (const row of rows) {
    const segs = segments.filter((s) => s.row === row);
    if (segs.some((s) => s.right < mid * 1.1) && segs.some((s) => s.left > mid * 0.9)) {
      splitRows++;
    }
  }
  const twoColumns = splitRows / rows.length > 0.3;

  if (twoColumns) {
    for (const s of segments) s.col = s.left > mid * 0.9 ? 1 : 0;
    segments.sort((a, b) => a.col - b.col || a.top - b.top || a.left - b.left);
  }
  return segments;
}

/** Encontra os limites da frase que contém a palavra `idx`. */
export function sentenceBounds(words, idx, maxWords = 80) {
  let start = idx;
  while (start > 0 && idx - start < maxWords && !TERMINATOR.test(words[start - 1].text) && !newBlock(words[start - 1], words[start])) {
    start--;
  }
  let end = idx;
  while (end < words.length - 1 && end - idx < maxWords && !TERMINATOR.test(words[end].text) && !newBlock(words[end], words[end + 1])) {
    end++;
  }
  return [start, end];
}

/** Título, subtítulo e texto têm tamanhos diferentes: não são a mesma frase. */
function newBlock(a, b) {
  return a.line !== b.line && Math.abs(a.size - b.size) > 0.12 * Math.max(a.size, b.size);
}
