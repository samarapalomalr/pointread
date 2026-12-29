// Modo "Ler em voz alta": a pessoa escolhe um trecho do PDF, lê, e recebe uma
// nota com cada palavra marcada como certa, quase, diferente ou pulada.

import { CONFIG } from './config.js';
import { paragraphBounds, sentenceBounds } from './sentences.js';
import { Recorder, canDictate, canRecord } from './recorder.js';
import { evaluate } from './score.js';

const LABEL = { ok: 'certa', almost: 'quase', wrong: 'diferente', missed: 'pulada' };
const MARKS = ['picked', 'read-ok', 'read-almost', 'read-wrong', 'read-missed'];

export class Practice {
  /** @param {{root:HTMLElement, speech:{speak:Function, stop:Function}}} deps */
  constructor({ root, speech }) {
    this.speech = speech;
    this.words = [];
    this.range = null; // [início, fim] do trecho
    this.state = 'idle'; // idle | opening | recording | checking | done | error
    this.best = new Map(); // melhor nota de cada trecho nesta visita
    this.server = null; // o servidor transcreve?
    this.on = false;
    const $ = (id) => root.querySelector(id);
    this.ui = {
      root, text: $('#pr-text'), hint: $('#pr-hint'), result: $('#pr-result'), score: $('#pr-score'), facts: $('#pr-facts'),
      review: $('#pr-review'), record: $('#pr-record'), level: $('#pr-level'), time: $('#pr-time'), model: $('#pr-model'),
      mine: $('#pr-mine'), whole: $('#pr-whole'), more: $('#pr-more'), next: $('#pr-next'), legend: $('#pr-legend'), retry: $('#pr-retry'),
    };
    this.player = new Audio();
    this.recorder = new Recorder({
      maxSeconds: CONFIG.practice.maxSeconds,
      onLevel: (level, seconds) => {
        this.ui.level.style.setProperty('--level', level.toFixed(2));
        this.ui.time.textContent = clock(seconds);
      },
    });
    this.recorder.onStart = () => this.#setState('recording');

    this.ui.record.addEventListener('click', () => (this.state === 'recording' ? this.recorder.stop() : this.#record()));
    this.ui.model.addEventListener('click', () => this.#say(this.#selected()));
    this.ui.mine.addEventListener('click', () => {
      this.speech.stop();
      this.player.currentTime = 0;
      this.player.play().catch(() => {});
    });
    this.ui.whole.addEventListener('click', () => this.#choose(this.#paragraph()));
    this.ui.more.addEventListener('click', () => this.#extend());
    this.ui.next.addEventListener('click', () => this.#next());
    this.ui.retry.addEventListener('click', () => this.#check());
  }

  get busy() {
    return ['opening', 'recording', 'checking'].includes(this.state);
  }

  async toggle(on) {
    this.on = on;
    this.ui.root.hidden = !on;
    document.body.classList.toggle('practicing', on);
    this.speech.stop();
    this.player.pause();
    if (!on) {
      this.recorder.cancel();
      this.#clearMarks();
      this.range = null;
      this.#setState('idle');
      return;
    }
    this.#setState('idle');
    if (this.server === null) {
      try {
        const res = await fetch('api/leitura', { signal: AbortSignal.timeout(20000) });
        this.server = (await res.json()).ia === true;
      } catch {
        this.server = false; // hospedagem só de arquivos
      }
      if (!this.busy) this.#render();
    }
  }

  setWords(words) {
    this.recorder.cancel();
    this.words = words;
    this.range = null;
    this.best.clear();
    this.#setState('idle');
  }

  /** Escolhe a frase que contém a palavra clicada. */
  pick(idx) {
    if (this.busy) return;
    this.#choose(sentenceBounds(this.words, idx));
  }

  /** Esc: cancela a gravação ou só para o som. */
  escape() {
    this.player.pause();
    if (this.state === 'opening' || this.state === 'recording') {
      this.recorder.cancel();
      this.#setState('idle');
    }
  }

  // ---------------------------------------------------------------------------

  #selected() {
    return this.range ? this.words.slice(this.range[0], this.range[1] + 1) : [];
  }

  #choose(range) {
    this.speech.stop();
    this.player.pause();
    this.#clearMarks();
    this.range = range;
    this.#setState('idle');
    for (const w of this.#selected()) w.el.classList.add('picked');
    // mantém o trecho visível acima do painel
    const box = this.words[range[0]].el.getBoundingClientRect();
    const limit = innerHeight - this.ui.root.offsetHeight - 40;
    if (box.top < 90 || box.bottom > limit) scrollBy({ top: box.top - Math.max(110, limit * 0.35), behavior: 'smooth' });
  }

  #paragraph() {
    return paragraphBounds(this.words, this.range, CONFIG.practice.maxWords);
  }

  #extend() {
    const [a, b] = this.range;
    const end = sentenceBounds(this.words, b + 1)[1];
    this.#choose([a, Math.min(end, a + CONFIG.practice.maxWords - 1)]);
  }

  #next() {
    this.#choose(sentenceBounds(this.words, this.range[1] + 1));
  }

  #clearMarks() {
    document.querySelectorAll('.word.picked').forEach((el) => el.classList.remove(...MARKS));
  }

  #say(words) {
    this.player.pause();
    this.speech.speak(words, { interrupt: true });
  }

  async #record() {
    if (this.busy || !this.range) return;
    this.speech.stop();
    this.player.pause();
    for (const w of this.#selected()) w.el.classList.remove(...MARKS.slice(1));
    this.ui.time.textContent = clock(0);
    this.#setState('opening');
    let take;
    try {
      take = await this.recorder.start({ dictate: !this.server });
    } catch (err) {
      return this.#fail(err.message);
    }
    if (!take) return; // cancelada
    if (this.player.src) URL.revokeObjectURL(this.player.src);
    this.player.src = URL.createObjectURL(take.blob);
    this.take = take;
    this.#check();
  }

  /** Transcreve a última gravação e compara. Se falhar, dá para tentar de novo sem reler. */
  async #check() {
    const { take, range } = this;
    if (!take.spoke) return this.#fail('Não ouvi nenhuma fala. Confira o microfone e leia de novo.');
    this.#setState('checking');
    let text = take.text;
    if (this.server) {
      try {
        const res = await fetch('api/leitura', {
          method: 'POST',
          headers: { 'Content-Type': take.blob.type || 'audio/webm' },
          body: take.blob,
          signal: AbortSignal.timeout(58000),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.erro);
        text = data.texto;
      } catch (err) {
        if (this.range !== range || this.state !== 'checking') return;
        const known = err instanceof Error && err.name === 'Error' && err.message;
        return this.#fail(known || 'Não consegui enviar a gravação. Confira a internet e tente de novo.', true);
      }
    }
    if (this.range !== range || this.state !== 'checking') return; // mudou de trecho ou saiu do modo
    const words = this.#selected();
    const r = evaluate(words, { text, seconds: take.seconds, pauses: take.pauses });
    if (!r.heard) return this.#fail('Não entendi nenhuma palavra em inglês. Fale mais perto do microfone e leia de novo.');
    if (!r.total) return this.#fail('Este trecho só tem números ou símbolos. Escolha outra frase.');
    const key = range.join('-');
    this.previous = this.best.get(key);
    this.best.set(key, Math.max(r.score, this.previous ?? 0));
    this.report = r;
    words.forEach((w, i) => r.byWord[i] !== 'free' && w.el.classList.add(`read-${r.byWord[i]}`));
    this.#setState('done');
  }

  #fail(message, canRetry = false) {
    this.message = message;
    this.canRetry = canRetry;
    this.#setState('error');
  }

  #setState(state) {
    this.state = state;
    this.#render();
  }

  #render() {
    const { ui, state } = this;
    const words = this.#selected();
    const done = state === 'done';
    const able = canRecord && (this.server || canDictate);
    const last = this.words.length - 1;
    ui.root.dataset.state = state;

    ui.record.hidden = !words.length;
    ui.record.disabled = !able || state === 'opening' || state === 'checking';
    ui.record.textContent = { opening: 'Abrindo o microfone…', recording: '■ Terminar', checking: 'Avaliando…', done: '🎙️ Ler de novo' }[state] ?? '🎙️ Ler em voz alta';
    ui.level.hidden = state !== 'recording';
    ui.model.hidden = !words.length;
    ui.mine.hidden = !done;
    ui.model.disabled = ui.mine.disabled = this.busy;
    ui.more.hidden = !words.length || done || this.range[1] >= last || words.length >= CONFIG.practice.maxWords;
    const whole = words.length && !done ? this.#paragraph() : this.range;
    ui.whole.hidden = !words.length || done || (whole[0] === this.range[0] && whole[1] === this.range[1]);
    ui.next.hidden = !words.length || this.range[1] >= last;
    ui.whole.disabled = ui.more.disabled = ui.next.disabled = this.busy;
    ui.retry.hidden = !(state === 'error' && this.canRetry);

    this.#renderText(words, done ? this.report : null);
    ui.legend.hidden = ui.result.hidden = !done;
    if (done) this.#renderResult();

    ui.hint.classList.toggle('error', state === 'error');
    ui.hint.textContent =
      state === 'error' ? this.message
      : !this.words.length ? 'Abra um PDF em inglês ou clique em Exemplo.'
      : !canRecord ? 'Este navegador não grava áudio. Tente no Chrome ou no Firefox.'
      : this.server === false && !canDictate ? 'A transcrição não está ligada neste site, e este navegador não tem ditado. Tente no Chrome.'
      : !words.length ? 'Clique em uma frase do PDF para escolher o que ler.'
      : state === 'recording' ? 'Leia o trecho em inglês e clique em Terminar.'
      : state === 'idle' ? `${this.server === false ? 'O ditado do navegador' : 'O Gemini'} recebe a gravação para transcrever. O PointRead não guarda o áudio.`
      : '';
  }

  #renderText(words, report) {
    const { text } = this.ui;
    text.textContent = '';
    text.hidden = !words.length;
    words.forEach((w, i) => {
      const status = report?.byWord[i] ?? '';
      const cut = w.text.length > 1 && w.text.endsWith('-') && words[i + 1] && words[i + 1].line !== w.line;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `pr-word ${status}`;
      el.textContent = cut ? w.text.slice(0, -1) : w.text;
      el.disabled = this.busy;
      if (LABEL[status]) el.setAttribute('aria-label', `${w.text}: ${LABEL[status]}`);
      el.title = 'Ouvir esta palavra';
      el.addEventListener('click', () => this.#say(cut ? [w, words[i + 1]] : [w]));
      text.append(el, cut ? '' : ' ');
    });
  }

  #renderResult() {
    const { ui, report: r } = this;
    ui.score.textContent = r.score;
    ui.score.setAttribute('aria-label', `Nota ${r.score} de 100`);
    ui.facts.textContent = '';
    const fact = (t) => ui.facts.append(Object.assign(document.createElement('li'), { textContent: t }));
    fact(`${r.count.ok} de ${plural(r.total, 'palavra certa', 'palavras certas')}${r.count.almost ? `, ${r.count.almost} quase` : ''}`);
    if (r.wpm !== null) {
      const pace = r.wpm < 90 ? 'devagar' : r.wpm > 180 ? 'rápido demais' : 'bom ritmo';
      fact(`${r.wpm} palavras por minuto (${pace})${r.pauses ? `, com ${plural(r.pauses, 'pausa longa', 'pausas longas')}` : ''}`);
    }
    if (r.extras.length) fact(`${plural(r.extras.length, 'palavra a mais', 'palavras a mais')}: ${r.extras.slice(0, 5).join(', ')}`);
    if (this.previous !== undefined) {
      fact(r.score > this.previous ? `Sua melhor leitura deste trecho (antes: ${this.previous})` : `Sua melhor nota neste trecho: ${Math.max(this.previous, r.score)}`);
    }

    const seen = new Set();
    const list = r.tokens.filter((t) => LABEL[t.status] && t.status !== 'ok' && !seen.has(t.norm) && seen.add(t.norm));
    ui.review.textContent = '';
    ui.review.hidden = !list.length;
    const words = this.#selected();
    for (const t of list.slice(0, 12)) {
      const li = document.createElement('li');
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `🔊 ${t.text}`, title: 'Ouvir a pronúncia' });
      b.addEventListener('click', () => this.#say(t.words.map((i) => words[i])));
      li.append(b, t.status === 'missed' ? 'não ouvi' : `ouvi “${t.heard}”`);
      ui.review.append(li);
    }
    if (list.length > 12) ui.review.append(Object.assign(document.createElement('li'), { textContent: `e mais ${list.length - 12}` }));
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
