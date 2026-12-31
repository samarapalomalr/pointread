// Grava a leitura (só o áudio, ou o áudio e a câmera), mede o som e conta pausas longas.
// Sem a transcrição do servidor, usa o ditado do navegador (Chrome e Edge).

import { withDuration } from './webm.js';

const Dictation = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canDictate = !!Dictation;
export const canRecord = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

const PAUSE_MS = 1500;
const AUDIO = { echoCancellation: true, noiseSuppression: true };
const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
// MP4 primeiro: é o formato que as redes sociais aceitam melhor
const VIDEO_TYPES = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
const supported = (types) => types.find((t) => MediaRecorder.isTypeSupported(t));

/** Pede o microfone (e a câmera) e explica em português o que deu errado. */
export async function openMedia(camera) {
  const video = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' };
  const what = camera ? 'a câmera ou o microfone' : 'o microfone';
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: AUDIO, ...(camera && { video }) });
  } catch (err) {
    throw new Error(
      err.name === 'NotFoundError' ? `Não encontrei ${what}. Conecte e tente de novo.`
      : err.name === 'NotReadableError' ? `Outro programa está usando ${what}. Feche-o e tente de novo.`
      : `O navegador bloqueou ${what}. Libere no cadeado ao lado do endereço e tente de novo.`
    );
  }
}

export const closeMedia = (stream) => stream?.getTracks().forEach((t) => t.stop());

export class Recorder {
  /** @param {{onLevel:(level:number, seconds:number)=>void}} opts */
  constructor({ onLevel }) {
    this.onLevel = onLevel;
    this.session = null;
  }

  /**
   * Grava o que vem de `stream`, que é fechado no fim. Resolve quando parar (null se cancelada).
   * O áudio vai em um arquivo leve, para transcrever; com câmera, o vídeo sai em outro, para salvar.
   */
  async start({ stream, dictate, maxSeconds }) {
    this.cancel();
    const s = (this.session = { stream, maxSeconds, pauses: 0, text: '', speech: [], quiet: [], clipped: 0 });
    const done = new Promise((resolve) => (s.resolve = resolve));
    const camera = stream.getVideoTracks().length > 0;
    s.tracks = [this.#track(new MediaStream(stream.getAudioTracks()), AUDIO_TYPES, { audioBitsPerSecond: 32000 })];
    if (camera) s.tracks.push(this.#track(stream, VIDEO_TYPES, { audioBitsPerSecond: 128000, videoBitsPerSecond: 2500000 }));
    if (dictate && Dictation) this.#dictate(s);
    this.#meter(s);
    s.t0 = performance.now();
    s.tracks.forEach((t) => t.rec.start(1000));
    // se o microfone ou a câmera for desligado no meio, vale o que já foi gravado
    stream.getTracks().forEach((t) => t.addEventListener('ended', () => this.session === s && this.stop()));

    Promise.all(s.tracks.map((t) => t.stopped)).then(async () => {
      s.end ??= performance.now();
      this.#close(s);
      if (this.session === s) this.session = null;
      if (s.cancelled) return;
      const length = s.end - s.t0;
      const [audio, video] = await Promise.all(s.tracks.map((t) => withDuration(new Blob(t.chunks, { type: t.rec.mimeType }), length)));
      s.resolve({
        blob: audio,
        video: video ?? null,
        // o silêncio antes e depois da leitura não conta no ritmo
        seconds: s.first ? Math.max(0.5, (Math.min(s.end, s.last + 300) - s.first) / 1000) : 0,
        pauses: s.pauses,
        text: s.text.trim(),
        spoke: !!s.first,
        sound: {
          speech: median(s.speech),
          noise: s.quiet.length >= 6 ? median(s.quiet) : null,
          clipped: s.speech.length ? s.clipped / s.speech.length : 0,
        },
      });
    });
    return done;
  }

  stop() {
    const s = this.session;
    if (!s || s.end) return;
    s.end = performance.now();
    clearInterval(s.timer);
    const finish = () => s.tracks.forEach((t) => t.rec.state !== 'inactive' && t.rec.stop());
    if (s.dictation) {
      s.dictation.stop(); // espera as últimas palavras do ditado
      setTimeout(finish, 900);
    } else {
      finish();
    }
  }

  cancel() {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.cancelled = true;
    s.resolve(null);
    s.tracks.forEach((t) => t.rec.state !== 'inactive' && t.rec.stop());
    this.#close(s);
  }

  #track(stream, types, options) {
    const type = supported(types);
    const rec = new MediaRecorder(stream, { ...(type && { mimeType: type }), ...options });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    return { rec, chunks, stopped: new Promise((resolve) => (rec.onstop = resolve)) };
  }

  #close(s) {
    clearInterval(s.timer);
    closeMedia(s.stream);
    if (s.ctx?.state !== 'closed') s.ctx?.close().catch(() => {});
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
    s.ctx.createMediaStreamSource(new MediaStream(s.stream.getAudioTracks())).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const t0 = performance.now();
    let noise = 0.01;
    let streak = 0;
    s.timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      let peak = 0;
      for (const v of buf) {
        sum += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      const level = Math.sqrt(sum / buf.length);
      const now = performance.now();
      if (level > Math.max(0.012, noise * 3)) {
        s.speech.push(level);
        if (peak > 0.985) s.clipped++;
        if (++streak >= 2) {
          if (s.first && now - s.last > PAUSE_MS) s.pauses++;
          s.first ??= now;
          s.last = now;
        }
      } else {
        streak = 0;
        noise = noise * 0.95 + level * 0.05;
        if (now - t0 > 300) s.quiet.push(level); // o começo vem mudo enquanto o áudio liga
      }
      this.onLevel(Math.min(1, level * 7), (now - t0) / 1000);
      if (now - t0 > s.maxSeconds * 1000) this.stop();
    }, 80);
  }
}

function median(list) {
  if (!list.length) return 0;
  return [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
}
