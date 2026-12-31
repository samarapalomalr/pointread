// Modo "Ler em voz alta": a pessoa escolhe um trecho do PDF, lê, e recebe uma
// nota com cada palavra marcada como certa, quase, diferente ou pulada. Pode gravar com a
// câmera, e no fim a tela diz se a gravação está pronta para compartilhar.

import { CONFIG } from './config.js';
import { endsParagraph, paragraphBounds, sentenceBounds, textBounds } from './sentences.js';
import { Recorder, canDictate, canRecord, closeMedia, openMedia } from './recorder.js';
import { evaluate } from './score.js';
import { brightness, readiness } from './share.js';

const LABEL = { ok: 'certa', almost: 'quase', wrong: 'diferente', missed: 'pulada' };
const MARKS = ['picked', 'read-ok', 'read-almost', 'read-wrong', 'read-missed'];

export class Practice {
  /** @param {{root:HTMLElement, speech:{speak:Function, stop:Function}}} deps */
  constructor({ root, speech }) {
    this.speech = speech;
    this.words = [];
    this.range = null; // [início, fim] do trecho
    this.state = 'idle'; // idle | opening | counting | recording | checking | done | error
    this.best = new Map(); // melhor nota de cada trecho nesta visita
    this.server = null; // o servidor transcreve?
    this.on = false;
    this.turn = 0; // muda a cada gravação ou cancelamento
    this.film = null; // último vídeo gravado, guardado até ser salvo ou trocado
    const $ = (id) => root.querySelector(id);
    this.ui = {
      root, text: $('#pr-text'), hint: $('#pr-hint'), result: $('#pr-result'), score: $('#pr-score'), facts: $('#pr-facts'),
      review: $('#pr-review'), record: $('#pr-record'), level: $('#pr-level'), time: $('#pr-time'), model: $('#pr-model'),
      mine: $('#pr-mine'), whole: $('#pr-whole'), more: $('#pr-more'), next: $('#pr-next'), legend: $('#pr-legend'), retry: $('#pr-retry'),
      all: $('#pr-all'), save: $('#pr-save'), share: $('#pr-share'), cameraOn: $('#pr-camera-on'), cameraSwitch: $('#pr-camera-switch'),
      camera: $('#pr-camera'), preview: $('#pr-preview'), count: $('#pr-count'), take: $('#pr-take'),
      shareBox: $('#pr-share-box'), verdict: $('#pr-verdict'), tip: $('#pr-tip'), checks: $('#pr-checks'), hard: $('#pr-hard'),
    };
    this.player = new Audio();
    this.recorder = new Recorder({
      onLevel: (level, seconds) => {
        this.ui.level.style.setProperty('--level', level.toFixed(2));
        this.ui.time.textContent = clock(seconds);
      },
    });

    this.ui.record.addEventListener('click', () => (this.state === 'recording' ? this.recorder.stop() : this.#record()));
    this.ui.model.addEventListener('click', () => (this.modelTimer ? this.speech.stop() : this.#model()));
    this.ui.mine.addEventListener('click', () => {
      this.speech.stop();
      this.#pausePlayers();
      this.player.currentTime = 0;
      this.player.play().catch(() => {});
    });
    this.ui.whole.addEventListener('click', () => this.#choose(this.#paragraph()));
    this.ui.all.addEventListener('click', () => this.#choose(this.#text()));
    this.ui.hard.addEventListener('click', () => this.#choose(this.hardest));
    this.ui.save.addEventListener('click', () => this.#save());
    this.ui.share.addEventListener('click', () => this.#share());
    this.ui.cameraOn.checked = false;
    this.ui.cameraOn.addEventListener('change', () => this.#render());
    this.ui.take.addEventListener('play', () => this.speech.stop());
    window.addEventListener('beforeunload', (e) => {
      if (this.film && !this.film.saved) e.preventDefault(); // vídeo ainda não salvo
    });
    this.ui.more.addEventListener('click', () => this.#extend());
    this.ui.next.addEventListener('click', () => this.#next());
    this.ui.retry.addEventListener('click', () => this.#check());
  }

  get busy() {
    return ['opening', 'counting', 'recording', 'checking'].includes(this.state);
  }

  async toggle(on) {
    this.on = on;
    this.ui.root.hidden = !on;
    document.body.classList.toggle('practicing', on);
    this.speech.stop();
    this.#pausePlayers();
    if (!on) {
      this.#cancelTake();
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
    this.#cancelTake();
    this.#pausePlayers();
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
    this.#pausePlayers();
    if (this.busy && this.state !== 'checking') {
      this.#cancelTake();
      this.#setState('idle');
    }
  }

  // ---------------------------------------------------------------------------

  #selected() {
    return this.range ? this.words.slice(this.range[0], this.range[1] + 1) : [];
  }

  #choose(range) {
    this.speech.stop();
    this.#pausePlayers();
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

  #text() {
    return textBounds(this.words, this.range, CONFIG.practice.maxTextWords);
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
    this.#pausePlayers();
    this.speech.speak(words, { interrupt: true });
  }

  /** O modelo lê o trecho; em textos longos, a página acompanha a leitura. */
  #model() {
    this.#say(this.#selected());
    this.modelTimer = setInterval(() => {
      const now = document.querySelector('.word.current') ?? document.querySelector('.word.speaking');
      if (!now && !document.querySelector('.word.pending')) {
        clearInterval(this.modelTimer);
        this.modelTimer = null;
        this.#renderModel();
        return;
      }
      const box = now?.getBoundingClientRect();
      const limit = innerHeight - this.ui.root.offsetHeight - 40;
      if (box && (box.top < 90 || box.bottom > limit)) scrollBy({ top: box.top - 120, behavior: 'smooth' });
    }, 400);
    this.#renderModel();
  }

  #renderModel() {
    this.ui.model.textContent = this.modelTimer ? '■ Parar o modelo' : '🔊 Ouvir o modelo';
  }

  async #record() {
    if (this.busy || !this.range) return;
    const camera = this.ui.cameraOn.checked;
    if (camera && this.film && !this.film.saved && !confirm('O último vídeo ainda não foi salvo. Gravar por cima dele?')) return;
    this.speech.stop();
    this.#pausePlayers();
    for (const w of this.#selected()) w.el.classList.remove(...MARKS.slice(1));
    this.ui.time.textContent = clock(0);
    const turn = ++this.turn;
    this.#setState('opening');
    let take;
    try {
      const stream = (this.stream = await openMedia(camera));
      if (turn !== this.turn) return closeMedia(stream); // cancelou enquanto o navegador pedia permissão
      if (camera && !(await this.#countdown(turn))) return;
      const { minSeconds, maxSeconds } = CONFIG.practice;
      const size = this.range[1] - this.range[0] + 1;
      const recording = this.recorder.start({
        stream,
        dictate: !this.server,
        maxSeconds: Math.min(maxSeconds, Math.max(minSeconds, size * 1.2)),
      });
      this.#setState('recording');
      this.ui.text.scrollTop = 0;
      const light = camera ? this.#watchLight() : () => null;
      take = await recording;
      if (take) take.light = light();
    } catch (err) {
      closeMedia(this.stream);
      if (turn !== this.turn) return;
      return this.#fail(err.message);
    }
    if (!take || turn !== this.turn) return; // cancelada
    if (this.player.src) URL.revokeObjectURL(this.player.src);
    this.player.src = URL.createObjectURL(take.blob);
    if (take.video) {
      if (this.film) URL.revokeObjectURL(this.film.url);
      this.film = { blob: take.video, url: URL.createObjectURL(take.video), saved: false, score: null };
      this.ui.take.src = this.film.url;
    }
    this.take = take;
    this.#check();
  }

  /** Mostra a câmera e conta 3, 2, 1. Volta false se a pessoa cancelar. */
  async #countdown(turn) {
    const { preview, count } = this.ui;
    preview.srcObject = this.stream;
    this.#setState('counting');
    for (const n of [3, 2, 1]) {
      count.textContent = n;
      await new Promise((r) => setTimeout(r, 1000));
      if (turn !== this.turn) return false;
    }
    return true;
  }

  /** Mede a luz da imagem uma vez por segundo. A função devolvida para e dá a média. */
  #watchLight() {
    const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const seen = [];
    const look = () => {
      ctx.drawImage(this.ui.preview, 0, 0, 32, 18);
      seen.push(brightness(ctx.getImageData(0, 0, 32, 18).data));
    };
    look();
    const timer = setInterval(look, 1000);
    return () => {
      clearInterval(timer);
      return seen.reduce((a, v) => a + v, 0) / seen.length;
    };
  }

  #cancelTake() {
    this.turn++;
    this.recorder.cancel();
    closeMedia(this.stream);
    this.ui.preview.srcObject = null;
  }

  #pausePlayers() {
    this.player.pause();
    this.ui.take.pause();
  }

  /** O vídeo, se houver; sem câmera, o áudio da última leitura. */
  #file() {
    const film = this.state === 'done' ? this.take.video && this.film : this.film;
    const blob = film ? film.blob : this.take.blob;
    const score = film ? film.score : this.report.score;
    const d = new Date();
    const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const ext = /mp4/.test(blob.type) ? (film ? 'mp4' : 'm4a') : /ogg/.test(blob.type) ? 'ogg' : 'webm';
    return { film, file: new File([blob], `leitura-${day}${score === null ? '' : `-nota-${score}`}.${ext}`, { type: blob.type.split(';')[0] }) };
  }

  #save() {
    const { film, file } = this.#file();
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (film) film.saved = true;
    this.ui.save.textContent = '✓ Salvo em Downloads';
    setTimeout(() => this.#render(), 2500);
  }

  async #share() {
    try {
      const { film, file } = this.#file();
      await navigator.share({ files: [file] });
      if (film) film.saved = true;
    } catch {
      /* a pessoa fechou a janela de compartilhar */
    }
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
          signal: AbortSignal.timeout(115000),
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
    this.verdict = readiness(r, take.sound, take.light);
    this.hardest = this.#hardest(r);
    if (take.video) this.film.score = r.score;
    words.forEach((w, i) => r.byWord[i] !== 'free' && w.el.classList.add(`read-${r.byWord[i]}`));
    this.#setState('done');
  }

  /** A frase com mais erros, se o trecho tiver mais de uma. */
  #hardest(r) {
    const [a, b] = this.range;
    let worst = null;
    let most = 1; // um erro só não basta
    for (let i = a; i <= b; ) {
      const end = Math.min(b, sentenceBounds(this.words, i)[1]);
      if (i === a && end === b) return null;
      const wrong = r.byWord.slice(i - a, end - a + 1).filter((s) => s !== 'ok' && s !== 'free').length;
      if (wrong > most) [most, worst] = [wrong, [i, end]];
      i = end + 1;
    }
    return worst;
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
    ui.record.disabled = !able || (this.busy && state !== 'recording');
    const camera = ui.cameraOn.checked;
    ui.record.textContent = { opening: camera ? 'Abrindo a câmera…' : 'Abrindo o microfone…', counting: 'Prepare-se…', recording: '■ Terminar', checking: 'Avaliando…', done: camera ? '🎬 Gravar de novo' : '🎙️ Ler de novo' }[state] ?? (camera ? '🎬 Gravar a leitura' : '🎙️ Ler em voz alta');
    ui.level.hidden = state !== 'recording';
    ui.model.hidden = !words.length;
    ui.mine.hidden = !done || !!this.take.video; // com câmera, o vídeo aparece no resultado
    ui.model.disabled = ui.mine.disabled = this.busy;
    ui.more.hidden = !words.length || done || this.range[1] >= last || words.length >= CONFIG.practice.maxWords;
    const whole = words.length && !done ? this.#paragraph() : this.range;
    ui.whole.hidden = !words.length || done || (whole[0] === this.range[0] && whole[1] === this.range[1]);
    const all = words.length && !done ? this.#text() : this.range;
    ui.all.hidden = !words.length || done || (all[0] === this.range[0] && all[1] === this.range[1]);
    ui.all.textContent = this.words.length > CONFIG.practice.maxTextWords ? 'Daqui em diante' : 'Texto todo';
    ui.next.hidden = !words.length || this.range[1] >= last;
    ui.cameraSwitch.hidden = !words.length || !canRecord || this.busy;
    ui.camera.hidden = !(state === 'counting' || (state === 'recording' && camera));
    ui.count.hidden = state !== 'counting';
    if (ui.camera.hidden) ui.preview.srcObject = null;
    const unsaved = this.film && !this.film.saved;
    ui.save.hidden = this.busy || !(done || unsaved);
    ui.save.textContent = done ? (this.take.video ? '💾 Salvar o vídeo' : '💾 Salvar o áudio') : '💾 Salvar o último vídeo';
    ui.share.hidden = ui.save.hidden || !navigator.canShare?.({ files: [this.#file().file] });
    ui.whole.disabled = ui.all.disabled = ui.more.disabled = ui.next.disabled = this.busy;
    ui.retry.hidden = !(state === 'error' && this.canRetry);

    this.#renderText(words, done ? this.report : null);
    ui.legend.hidden = ui.result.hidden = ui.shareBox.hidden = !done;
    if (done) this.#renderResult();

    ui.hint.classList.toggle('error', state === 'error');
    ui.hint.textContent =
      state === 'error' ? this.message
      : !this.words.length ? 'Abra um PDF em inglês ou clique em Exemplo.'
      : !canRecord ? 'Este navegador não grava áudio. Tente no Chrome ou no Firefox.'
      : this.server === false && !canDictate ? 'A transcrição não está ligada neste site, e este navegador não tem ditado. Tente no Chrome.'
      : !words.length ? 'Clique em uma frase do PDF para escolher o que ler.'
      : state === 'counting' ? 'Enquadre o rosto. A gravação começa no fim da contagem. Esc cancela.'
      : state === 'recording' ? 'Leia o trecho em inglês e clique em Terminar. Se o texto for longo, role com o mouse.'
      : state === 'idle' ? `${this.server === false ? 'O ditado do navegador' : 'O Gemini'} recebe ${camera ? 'só o áudio ' : 'a gravação '}para transcrever. ${camera ? 'O vídeo fica neste navegador até você salvar.' : 'O PointRead não guarda o áudio.'}`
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
      if (i < words.length - 1 && endsParagraph(this.words, this.range[0] + i)) text.append(Object.assign(document.createElement('span'), { className: 'pr-break' }));
    });
  }

  #renderResult() {
    const { ui, report: r } = this;
    ui.score.textContent = r.score;
    ui.score.setAttribute('aria-label', `Nota ${r.score} de 100`);
    this.#renderVerdict();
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

  #renderVerdict() {
    const { ui, verdict: v } = this;
    ui.take.hidden = !this.take.video;
    ui.shareBox.dataset.level = v.level;
    ui.verdict.textContent = v.title;
    ui.tip.textContent = v.tip;
    ui.checks.textContent = '';
    for (const c of v.checks) {
      const li = Object.assign(document.createElement('li'), { className: `g${c.grade}`, textContent: c.text });
      if (c.grade && c.tip !== v.tip) li.append(Object.assign(document.createElement('small'), { textContent: c.tip }));
      ui.checks.append(li);
    }
    ui.hard.hidden = !this.hardest;
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
