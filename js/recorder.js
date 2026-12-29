// Grava a leitura, mede o volume e conta pausas longas.
// Sem a transcrição do servidor, usa o ditado do navegador (Chrome e Edge).

const Dictation = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canDictate = !!Dictation;
export const canRecord = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

const PAUSE_MS = 1500;

export class Recorder {
  /** @param {{onLevel:(level:number, seconds:number)=>void, maxSeconds:number}} opts */
  constructor({ onLevel, maxSeconds }) {
    this.onLevel = onLevel;
    this.maxSeconds = maxSeconds;
    this.session = null;
  }

  /** Começa a gravar. `done` resolve quando parar (null se cancelada). */
  async start({ dictate }) {
    this.cancel();
    const s = (this.session = { chunks: [], pauses: 0, text: '' });
    s.done = new Promise((resolve) => (s.resolve = resolve));
    try {
      s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      this.session = null;
      throw new Error(
        err.name === 'NotFoundError'
          ? 'Nenhum microfone encontrado. Conecte um e tente de novo.'
          : 'O navegador bloqueou o microfone. Libere no cadeado ao lado do endereço e tente de novo.'
      );
    }
    if (s.cancelled) {
      this.#close(s);
      return s.done;
    }

    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    s.rec = new MediaRecorder(s.stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32000 });
    s.rec.ondataavailable = (e) => e.data.size && s.chunks.push(e.data);
    s.rec.onstop = () => {
      this.#close(s);
      if (this.session === s) this.session = null;
      if (s.cancelled) return;
      // o silêncio antes e depois da leitura não conta no ritmo
      const seconds = s.first ? Math.max(0.5, (Math.min(s.end, s.last + 300) - s.first) / 1000) : 0;
      s.resolve({ blob: new Blob(s.chunks, { type: s.rec.mimeType }), seconds, pauses: s.pauses, text: s.text.trim(), spoke: !!s.first });
    };
    if (dictate && Dictation) this.#dictate(s);
    this.#meter(s);
    s.rec.start(1000);
    this.onStart?.();
    return s.done;
  }

  stop() {
    const s = this.session;
    if (s?.rec?.state !== 'recording' || s.end) return;
    s.end = performance.now();
    clearInterval(s.timer);
    if (s.dictation) {
      s.dictation.stop(); // espera as últimas palavras do ditado
      setTimeout(() => s.rec.state === 'recording' && s.rec.stop(), 900);
    } else {
      s.rec.stop();
    }
  }

  cancel() {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.cancelled = true;
    s.resolve(null);
    if (s.rec?.state === 'recording') s.rec.stop();
    else this.#close(s);
  }

  #close(s) {
    clearInterval(s.timer);
    s.stream?.getTracks().forEach((t) => t.stop());
    s.ctx?.close().catch(() => {});
    try {
      s.dictation?.abort();
    } catch {
      /* já encerrado */
    }
  }

  #dictate(s) {
    const d = (s.dictation = new Dictation());
    d.lang = 'en-US';
    d.continuous = true;
    d.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) s.text += `${e.results[i][0].transcript} `;
    };
    d.onend = () => {
      if (s.end || s.cancelled) return;
      try {
        d.start(); // o Chrome encerra sozinho depois de um silêncio
      } catch {
        /* já reiniciou */
      }
    };
    try {
      d.start();
    } catch {
      /* sem ditado: a leitura volta sem texto */
    }
  }

  #meter(s) {
    s.ctx = new AudioContext();
    const analyser = s.ctx.createAnalyser();
    analyser.fftSize = 1024;
    s.ctx.createMediaStreamSource(s.stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const t0 = performance.now();
    let noise = 0.01;
    let streak = 0;
    s.timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      const level = Math.sqrt(buf.reduce((a, v) => a + v * v, 0) / buf.length);
      const now = performance.now();
      if (level > Math.max(0.012, noise * 3)) {
        if (++streak >= 2) {
          if (s.first && now - s.last > PAUSE_MS) s.pauses++;
          s.first ??= now;
          s.last = now;
        }
      } else {
        streak = 0;
        noise = noise * 0.95 + level * 0.05;
      }
      this.onLevel(Math.min(1, level * 7), (now - t0) / 1000);
      if (now - t0 > this.maxSeconds * 1000) this.stop();
    }, 80);
  }
}
