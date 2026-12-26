// Voz gerada no servidor (api/voz.py), na Vercel ou pelo servidor.py. Usa as mesmas
// mensagens do tts.worker.js, então o resto do sistema não precisa saber qual está em uso.

export const SERVER = 'servidor';
const URL_VOZ = 'api/voz';

export class ServerVoice {
  #queue = [];
  #busy = false;
  #failures = 0;
  #ctx = new OfflineAudioContext(1, 1, 24000); // só para decodificar o WAV

  postMessage(data) {
    if (data.type === 'load') this.#load();
    else if (data.type === 'generate') {
      const at = data.prefetch ? -1 : this.#queue.findIndex((j) => j.prefetch);
      if (at < 0) this.#queue.push(data);
      else this.#queue.splice(at, 0, data);
      this.#pump();
    } else if (data.type === 'cancel') {
      for (const job of this.#queue.splice(0)) this.#emit({ type: 'cancelled', id: job.id });
    }
  }

  terminate() {
    this.#queue = [];
    this.onmessage = null;
  }

  #emit(data) {
    queueMicrotask(() => this.onmessage?.({ data }));
  }

  // na primeira visita do dia, o servidor pode levar alguns segundos para acordar
  async #load() {
    try {
      const res = await fetch(URL_VOZ, { signal: AbortSignal.timeout(40000) });
      const where = res.ok ? (await res.json()).servidor : null;
      if (!where) throw new Error('este endereço não gera voz');
      this.where = where;
      this.#emit({ type: 'log', message: `voz gerada no servidor (${where})` });
      this.#emit({ type: 'ready', where });
      this.#pump();
    } catch (err) {
      this.#emit({ type: 'error', message: String(err?.message ?? err) });
    }
  }

  async #pump() {
    if (this.#busy || !this.where) return;
    this.#busy = true;
    while (this.#queue.length) {
      const { id, text, voice } = this.#queue.shift();
      this.#emit({ type: 'started', id });
      try {
        const t0 = performance.now();
        const res = await this.#request(text, voice);
        if (!res.ok) throw new Error(`o servidor de voz respondeu ${res.status}`);
        const audio = await this.#ctx.decodeAudioData(await res.arrayBuffer());
        this.#failures = 0;
        this.#emit({ type: 'log', message: `gerado "${text.slice(0, 40)}": ${audio.duration.toFixed(2)} s em ${Math.round(performance.now() - t0)} ms` });
        this.#emit({ type: 'audio', id, samples: audio.getChannelData(0), sr: audio.sampleRate });
      } catch (err) {
        const message = String(err?.message ?? err);
        this.#emit({ type: 'genError', id, message });
        // duas falhas seguidas: quem usa troca para a voz do navegador
        if (++this.#failures >= 2) this.#emit({ type: 'error', message });
      }
    }
    this.#busy = false;
  }

  // palavras repetem muito, então vão por GET e ficam no cache;
  // trechos do PDF vão no corpo, para não aparecer no endereço
  #request(t, voz) {
    const signal = AbortSignal.timeout(40000);
    if (!t.includes(' ')) return fetch(`${URL_VOZ}?${new URLSearchParams({ voz, t })}`, { signal });
    return fetch(URL_VOZ, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voz, t }),
      signal,
    });
  }
}
