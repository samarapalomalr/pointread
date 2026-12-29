// Interpreta o movimento do mouse sobre o texto e decide o que ler:
//   • Parar sobre uma palavra       → lê a palavra
//   • Passar por uma linha (esq→dir) → lê o trecho percorrido
//   • Clicar                         → lê a frase inteira

import { CONFIG } from './config.js';
import { sentenceBounds } from './sentences.js';

export class Reader {
  /**
   * @param {{speech: import('./speech.js').Speech, onRead?: (text:string, kind:string)=>void}} deps
   */
  constructor({ speech, onRead }) {
    this.speech = speech;
    this.onRead = onRead;
    this.words = [];
    this.#reset();
  }

  #reset() {
    this.hover = null; // palavra sob o mouse
    this.hoverSince = 0;
    this.lastHitTime = 0;
    this.lastMoveTime = 0;
    this.lastPos = null;
    this.lock = null; // palavra já lida; só relê depois que o mouse sair dela
    this.prefetched = null; // última palavra adiantada
    this.sweep = null; // { line, start, end, lastTouch }
    this.dwellProgress = 0;
  }

  setWords(words) {
    this.words = words;
    this.#reset();
  }

  /**
   * Chamado a cada quadro.
   * @param {{x:number, y:number, active:boolean}} p  coordenadas de viewport
   * @param {number} now ms
   */
  update(p, now) {
    if (!this.words.length) return;

    if (!p.active) {
      this.#endSweep();
      this.#setHover(null);
      this.lastPos = null;
      this.dwellProgress = 0;
      return;
    }

    // --- movimento -----------------------------------------------------------
    const moved = this.lastPos ? Math.hypot(p.x - this.lastPos.x, p.y - this.lastPos.y) : Infinity;
    this.lastPos = { x: p.x, y: p.y };
    if (moved > CONFIG.stillPx) this.lastMoveTime = now;
    const stillFor = now - this.lastMoveTime;

    // --- palavra sob o mouse -------------------------------------------------
    const hit = this.#hitTest(p.x, p.y);
    if (hit) {
      this.lastHitTime = now;
      if (hit !== this.hover) {
        this.#setHover(hit);
        this.hoverSince = now;
        if (this.lock && this.lock !== hit) this.lock = null;
        this.#trackSweep(hit, now);
      }
    } else if (this.hover && now - this.lastHitTime > 150) {
      // mouse no vão entre palavras/linhas: tolera um pouco antes de soltar
      this.lock = null;
      this.#setHover(null);
    }

    // --- fim da varredura ----------------------------------------------------
    if (this.sweep) {
      const count = this.sweep.end - this.sweep.start + 1;
      const idle = now - this.sweep.lastTouch;
      if ((count > 1 && stillFor > CONFIG.sweepEndMs) || idle > CONFIG.sweepIdleMs) {
        this.#endSweep();
      }
    }

    // --- parada sobre uma palavra (dwell) ------------------------------------
    const sweepIsSingle = !this.sweep || this.sweep.start === this.sweep.end;
    if (this.hover && this.hover !== this.lock && sweepIsSingle) {
      this.dwellProgress = Math.min(1, (now - this.hoverSince) / CONFIG.dwellMs);
      // já vai gerando o áudio enquanto o anel completa
      if (this.dwellProgress >= CONFIG.tts.prefetchAt) this.#prefetch();
      if (this.dwellProgress >= 1) {
        this.#clearSweep();
        this.lock = this.hover;
        this.dwellProgress = 0;
        this.#speak([this.hover], 'palavra', true);
        this.prefetched = null; // ler a palavra cancelou o adiantamento da frase: refaz
      }
    } else if (this.hover && this.lock === this.hover) {
      this.dwellProgress = 0;
      this.#prefetch();
    } else {
      this.dwellProgress = 0;
    }
  }

  // tenta a cada quadro até o modelo ficar livre
  #prefetch() {
    if (this.prefetched === this.hover) return;
    const [a, b] = sentenceBounds(this.words, this.hover.idx);
    if (this.speech.prefetch?.(this.hover, this.words.slice(a, b + 1))) this.prefetched = this.hover;
  }

  /** Lê a frase que contém a palavra sob (x, y). */
  readSentenceAt(x, y) {
    const w = this.#hitTest(x, y);
    if (!w) return;
    this.#clearSweep();
    this.lock = w;
    const [a, b] = sentenceBounds(this.words, w.idx);
    this.#speak(this.words.slice(a, b + 1), 'frase', true);
  }

  // ---------------------------------------------------------------------------

  #hitTest(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !el.classList.contains('word')) return null;
    return this.words[Number(el.dataset.idx)] ?? null;
  }

  #setHover(w) {
    this.hover?.el.classList.remove('hover');
    this.hover = w;
    w?.el.classList.add('hover');
  }

  #trackSweep(w, now) {
    const s = this.sweep;
    if (!s || w.line !== s.line) {
      if (s) this.#endSweep();
      this.sweep = { line: w.line, start: w.idx, end: w.idx, lastTouch: now };
      w.el.classList.add('swept');
      return;
    }
    if (w.idx > s.end) {
      for (let i = s.end + 1; i <= w.idx; i++) this.words[i].el.classList.add('swept');
      s.end = w.idx;
    } else if (w.idx < s.start) {
      // voltou para trás: recomeça a varredura a partir daqui
      this.#clearSweep();
      this.sweep = { line: w.line, start: w.idx, end: w.idx, lastTouch: now };
      w.el.classList.add('swept');
      return;
    }
    s.lastTouch = now;
  }

  #endSweep() {
    const s = this.sweep;
    if (!s) return;
    this.#clearSweep();
    if (s.end - s.start + 1 >= CONFIG.minSweepWords) {
      this.lock = this.hover;
      // trechos entram na fila: ler linha após linha soa contínuo
      this.#speak(this.words.slice(s.start, s.end + 1), 'trecho', false);
    }
  }

  #clearSweep() {
    if (!this.sweep) return;
    for (let i = this.sweep.start; i <= this.sweep.end; i++) {
      this.words[i].el.classList.remove('swept');
    }
    this.sweep = null;
  }

  #speak(words, kind, interrupt) {
    const text = this.speech.speak(words, { interrupt });
    if (text) this.onRead?.(text, kind);
  }
}
