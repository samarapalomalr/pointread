// Voz gerada pelo servidor.py, no próprio computador. Usa as mesmas mensagens
// do tts.worker.js, então o resto do sistema não precisa saber qual está em uso.

/** O site foi aberto pelo servidor.py com a voz local ligada? */
export async function hasLocalVoice() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return false;
  try {
    const res = await fetch('api/voz');
    return res.ok && (await res.json()).local === true;
  } catch {
    return false;
  }
}

export class LocalVoice {
  #queue = [];
  #busy = false;
  #ctx = new OfflineAudioContext(1, 1, 24000); // só para decodificar o WAV

  postMessage(data) {
    if (data.type === 'load') {
      this.#emit({ type: 'log', message: 'voz gerada neste computador (servidor.py)' });
      this.#emit({ type: 'ready' });
    } else if (data.type === 'generate') {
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

  async #pump() {
    if (this.#busy) return;
    this.#busy = true;
    while (this.#queue.length) {
      const { id, text, voice } = this.#queue.shift();
      this.#emit({ type: 'started', id });
      try {
        const t0 = performance.now();
        const res = await fetch('api/voz', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, voice }),
        });
        if (!res.ok) throw new Error(`o servidor local respondeu ${res.status}`);
        const audio = await this.#ctx.decodeAudioData(await res.arrayBuffer());
        const samples = audio.getChannelData(0);
        this.#emit({ type: 'log', message: `gerado "${text.slice(0, 40)}": ${audio.duration.toFixed(2)} s em ${Math.round(performance.now() - t0)} ms` });
        this.#emit({ type: 'audio', id, samples, sr: audio.sampleRate });
      } catch (err) {
        this.#emit({ type: 'genError', id, message: `${err?.message ?? err}. O servidor.py ainda está aberto?` });
      }
    }
    this.#busy = false;
  }
}
