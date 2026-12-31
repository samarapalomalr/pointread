// Voz neural (Kokoro-82M) com a mesma interface de speech.js:
// speak(words, {interrupt}) → texto, stop(), rate, setVoice(id).
// O áudio é gerado num Web Worker, guardado em cache e tocado num <audio>.
// O destaque karaokê é estimado pela posição do áudio (proporcional ao texto).

import { CONFIG } from './config.js';
import { loadRecorded, recordedUrl } from './recorded.js';
import { SERVER, ServerVoice } from './serverVoice.js';
import { buildText } from './speech.js';
import { cleanForVoice, splitForVoice, trimSilence } from './ttsText.js';

const AHEAD = 3; // trechos gerados com antecedência

export class NeuralSpeech {
  /** @param {{rate?: number, onStatus?: (s: {state: string, progress?: number, message?: string}) => void}} opts */
  constructor({ rate = 1, dtype = CONFIG.tts.qualities[0].dtype, onStatus } = {}) {
    this.rate = rate;
    this.voices = CONFIG.voices;
    this.voice = this.voices[0].id;
    this.onStatus = onStatus;

    this.cache = new Map(); // "modelo|voz|texto" → URL do áudio
    this.inflight = new Map(); // "voz|texto" → Promise<URL>
    this.pending = new Map(); // id → { key, resolve, reject }
    this.nextId = 1;
    this.activeId = 0; // o que o worker está gerando agora

    this.queue = [];
    this.current = null;
    this.epoch = 0;

    this.audio = new Audio();
    this.audio.preservesPitch = true; // muda a velocidade sem afinar a voz
    this.audio.addEventListener('ended', () => this.#next());
    this.audio.addEventListener('error', () => {
      if (!this.current) return; // erro do áudio de desbloqueio: ignora
      const e = this.audio.error;
      console.error('[PointRead/voz] erro no <audio>:', e?.code, e?.message);
      this.onStatus?.({ state: 'playError', message: `erro ao tocar o áudio (código ${e?.code})` });
      this.#next();
    });

    loadRecorded();
    this.load(dtype);
  }

  /** Carrega o modelo na qualidade pedida, no lugar do atual. */
  load(dtype) {
    if (this.worker) {
      this.stop();
      this.worker.terminate();
      for (const p of this.pending.values()) p.reject(new Error('cancelado'));
      this.pending.clear();
      this.inflight.clear();
    }
    this.dtype = dtype;
    this.state = 'loading';
    this.where = null; // "nuvem" ou "local" quando a voz vem do servidor
    const worker = dtype === SERVER ? new ServerVoice() : new Worker(new URL('./tts.worker.js', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (e) => worker === this.worker && this.#onMessage(e.data);
    worker.onerror = (e) => worker === this.worker && this.#fail(e.message || 'não foi possível iniciar o worker');
    const { modelId, device } = CONFIG.tts;
    worker.postMessage({ type: 'load', modelId, device, dtype });
    this.onStatus?.({ state: 'loading', progress: 0 });
    this.#armWatchdog();
  }

  /** Libera o áudio (chame dentro de um clique: política de autoplay). */
  unlock() {
    const a = this.audio;
    a.src = URL.createObjectURL(wavBlob(new Float32Array(240), 24000)); // 10 ms de silêncio
    a.play().then(() => a.pause()).catch(() => {});
  }

  // se o carregamento ficar parado (sem progresso) por muito tempo, desiste
  #armWatchdog() {
    clearTimeout(this.watchdog);
    if (this.state !== 'loading') return;
    this.watchdog = setTimeout(
      () => this.#fail('o modelo de voz não respondeu (tempo esgotado). Veja o console (F12).'),
      CONFIG.tts.stallTimeoutMs ?? 45000,
    );
  }

  setVoice(id) {
    if (this.voices.some((v) => v.id === id)) this.voice = id;
  }

  /** Fala uma sequência de palavras. @returns {string} o texto enviado */
  speak(words, { interrupt = false } = {}) {
    if (!words.length || this.state === 'error') return '';
    // enquanto o modelo carrega, só o último pedido espera
    if (interrupt || this.state === 'loading') this.stop();

    for (const part of splitForVoice(words)) {
      const { text, offsets } = buildText(part);
      const spoken = cleanForVoice(text);
      if (!spoken) continue;
      const job = { words: part, text, offsets, epoch: this.epoch, spoken, url: null };
      part.forEach((w) => w.el.classList.add('pending'));
      this.queue.push(job);
    }
    this.#ahead();
    this.#play();
    return buildText(words).text;
  }

  /**
   * Adianta a palavra sob o mouse, se o modelo estiver livre. Com a voz do servidor, que é
   * rápida, adianta também a frase: inteira no computador, só o começo na nuvem.
   * @returns {boolean} false se ainda não deu para adiantar
   */
  prefetch(word, sentence) {
    if (this.state !== 'ready' || this.pending.size) return false;
    const parts = this.where ? splitForVoice(sentence) : [];
    const groups = [[word], ...(this.where === 'nuvem' ? parts.slice(0, 1) : parts)];
    for (const g of groups) {
      const spoken = cleanForVoice(buildText(g).text);
      if (spoken) this.#synthesize(spoken, true).catch(() => {});
    }
    return true;
  }

  stop() {
    this.epoch++;
    if (this.state !== 'error') this.worker.postMessage({ type: 'cancel' });
    // o que ainda estava na fila foi cancelado: um novo pedido igual precisa gerar de novo
    for (const [id, p] of this.pending) if (id !== this.activeId) this.inflight.delete(p.key);
    for (const job of this.queue) this.#clear(job);
    this.queue = [];
    if (this.current) this.#clear(this.current);
    this.current = null;
    this.audio.pause();
  }

  // ---------------------------------------------------------------------------

  #onMessage(msg) {
    switch (msg.type) {
      case 'progress':
        this.onStatus?.({ state: 'loading', progress: msg.progress });
        this.#armWatchdog();
        break;
      case 'log':
        console.info('[PointRead/voz]', msg.message);
        this.#armWatchdog();
        break;
      case 'ready':
        clearTimeout(this.watchdog);
        console.info('[PointRead/voz] modelo pronto');
        this.state = 'ready';
        this.where = msg.where ?? null;
        this.onStatus?.({ state: 'ready', where: this.where });
        break;
      case 'started':
        this.activeId = msg.id;
        break;
      case 'error':
        this.#fail(msg.message);
        break;
      case 'audio': {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        const url = URL.createObjectURL(wavBlob(trimSilence(msg.samples, msg.sr), msg.sr));
        this.cache.set(p.key, url);
        this.inflight.delete(p.key);
        p.resolve(url);
        break;
      }
      case 'genError':
      case 'cancelled': {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        // só limpa se ninguém refez o pedido depois do cancelamento
        if (this.inflight.get(p.key) === p.promise) this.inflight.delete(p.key);
        p.reject(new Error(msg.message ?? 'cancelado'));
        break;
      }
    }
  }

  #fail(message) {
    if (this.state === 'error') return;
    clearTimeout(this.watchdog);
    console.error('[PointRead/voz] falha:', message);
    this.state = 'error';
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
    this.inflight.clear();
    this.stop();
    this.onStatus?.({ state: 'error', message });
  }

  #synthesize(text, prefetch = false) {
    const key = `${this.dtype}|${this.voice}|${text}`;
    if (this.cache.has(key)) return Promise.resolve(this.cache.get(key));
    const recorded = recordedUrl(text, this.voice);
    if (recorded) return Promise.resolve(recorded);
    if (this.inflight.has(key)) return this.inflight.get(key);

    const id = this.nextId++;
    const entry = { key };
    const promise = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
    entry.promise = promise;
    this.pending.set(id, entry);
    this.inflight.set(key, promise);
    this.worker.postMessage({ type: 'generate', id, text, voice: this.voice, prefetch });
    return promise;
  }

  /** Pede o áudio só dos próximos trechos da fila. */
  #ahead() {
    for (const job of this.queue.slice(0, AHEAD)) {
      if (job.url) continue;
      job.url = this.#synthesize(job.spoken);
      job.url.catch(() => {});
    }
  }

  async #play() {
    if (this.current || !this.queue.length) return;
    this.#ahead();
    const job = this.queue.shift();
    this.current = job;
    this.#ahead();

    let url;
    try {
      url = await job.url;
    } catch (err) {
      if (err?.message !== 'cancelado') {
        console.error('[PointRead/voz] falha ao gerar o áudio:', err);
        this.onStatus?.({ state: 'playError', message: `falha ao gerar a voz: ${err?.message ?? err}` });
      }
      if (job.epoch === this.epoch) {
        this.#clear(job);
        this.current = null;
        this.#play();
      }
      return;
    }
    if (job.epoch !== this.epoch) return; // foi interrompido enquanto gerava

    job.words.forEach((w) => {
      w.el.classList.remove('pending');
      w.el.classList.add('speaking');
    });
    this.audio.src = url;
    this.audio.playbackRate = this.rate;
    try {
      await this.audio.play();
    } catch (err) {
      if (job.epoch !== this.epoch) return; // parou de propósito antes de o som começar
      console.warn('[PointRead/voz] play() recusado:', err);
      this.onStatus?.({ state: 'blocked', message: 'O navegador bloqueou o som: clique uma vez na página e tente de novo.' });
      this.#next();
      return;
    }
    console.info(`[PointRead/voz] tocando ${this.audio.duration?.toFixed?.(2)} s, volume ${this.audio.volume}, mudo: ${this.audio.muted}`);
    requestAnimationFrame(this.#karaoke);
  }

  // destaca a palavra provável pela fração do áudio já tocada
  #karaoke = () => {
    const job = this.current;
    if (!job || this.audio.paused || !this.audio.duration) return;
    const pos = (this.audio.currentTime / this.audio.duration) * job.text.length;
    let i = job.offsets.length - 1;
    while (i > 0 && job.offsets[i].start > pos) i--;
    const word = job.offsets[i].word;
    if (word !== job.lit) {
      job.lit?.el.classList.remove('current');
      word.el.classList.add('current');
      job.lit = word;
    }
    requestAnimationFrame(this.#karaoke);
  };

  #next() {
    if (this.current) this.#clear(this.current);
    this.current = null;
    this.#play();
  }

  #clear(job) {
    job.words.forEach((w) => w.el.classList.remove('pending', 'speaking', 'current'));
  }
}

/** Converte amostras float (-1..1) num arquivo WAV PCM 16 bits mono. */
function wavBlob(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset, str) => [...str].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));

  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true); // tamanho do bloco fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // bytes por segundo
  view.setUint16(32, 2, true); // bytes por amostra
  view.setUint16(34, 16, true); // bits por amostra
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
