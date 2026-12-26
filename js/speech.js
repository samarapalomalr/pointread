// Síntese de voz com a Web Speech API (nativa do navegador, grátis).
// Destaca cada palavra no momento em que ela é falada (efeito karaokê).

const PREFERRED = [
  'Google US English',
  'Microsoft Aria',
  'Microsoft Jenny',
  'Samantha',
  'Alex',
  'Microsoft Zira',
];

export class Speech {
  constructor({ rate = 1 } = {}) {
    this.synth = window.speechSynthesis;
    this.rate = rate;
    this.voice = null;
    this.voices = [];
    this.supported = 'speechSynthesis' in window;
    this.ready = this.supported ? this.#loadVoices() : Promise.resolve([]);
  }

  #loadVoices() {
    return new Promise((resolve) => {
      const done = () => {
        this.voices = this.synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'));
        if (!this.voice) this.voice = this.#pickDefault();
        resolve(this.voices);
      };
      if (this.synth.getVoices().length) return done();
      this.synth.addEventListener('voiceschanged', done, { once: true });
      setTimeout(done, 1500); // alguns navegadores nunca disparam o evento
    });
  }

  #pickDefault() {
    for (const name of PREFERRED) {
      const v = this.voices.find((x) => x.name.includes(name));
      if (v) return v;
    }
    return this.voices.find((v) => v.lang === 'en-US') ?? this.voices[0] ?? null;
  }

  setVoice(name) {
    this.voice = this.voices.find((v) => v.name === name) ?? this.voice;
  }

  stop() {
    if (!this.supported) return;
    this.synth.cancel();
    document.querySelectorAll('.word.speaking').forEach((el) => el.classList.remove('speaking', 'current'));
  }

  /**
   * Fala uma sequência de palavras.
   * @param {import('./pdfView.js').Word[]} words
   * @param {{interrupt?: boolean, onStart?: (text:string)=>void, onEnd?: ()=>void}} opts
   *   interrupt=true corta o que está sendo falado; false entra na fila.
   * @returns {string} o texto enviado para a fala
   */
  speak(words, { interrupt = false, onStart, onEnd } = {}) {
    if (!this.supported || !words.length) return '';
    if (interrupt) this.stop();

    const { text, offsets } = buildText(words);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.voice?.lang ?? 'en-US';
    if (this.voice) u.voice = this.voice;
    u.rate = this.rate;

    let current = null;
    const clearCurrent = () => current?.el.classList.remove('current');

    u.onstart = () => {
      words.forEach((w) => w.el.classList.add('speaking'));
      onStart?.(text);
    };
    u.onboundary = (e) => {
      if (e.name && e.name !== 'word') return;
      // acha a palavra cujo deslocamento é o maior <= charIndex
      let i = offsets.length - 1;
      while (i > 0 && offsets[i].start > e.charIndex) i--;
      clearCurrent();
      current = offsets[i].word;
      current.el.classList.add('current');
    };
    const finish = () => {
      clearCurrent();
      words.forEach((w) => w.el.classList.remove('speaking'));
      onEnd?.();
    };
    u.onend = finish;
    u.onerror = finish;

    this.synth.speak(u);
    return text;
  }
}

/**
 * Junta as palavras num texto e guarda onde cada uma começa.
 * Também desfaz hifenização de fim de linha ("exam-" + "ple" → "example").
 */
export function buildText(words) {
  let text = '';
  const offsets = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    const hyphenated = next && w.text.endsWith('-') && next.line !== w.line && w.text.length > 1;
    offsets.push({ start: text.length, word: w });
    text += hyphenated ? w.text.slice(0, -1) : w.text + ' ';
  }
  return { text: text.trim(), offsets };
}
