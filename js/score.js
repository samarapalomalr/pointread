// Compara o que foi lido em voz alta com o texto do PDF e calcula a nota.
// Só código, sem IA: a mesma leitura recebe sempre a mesma nota.

const FILLERS = new Set(['um', 'uh', 'uhm', 'umm', 'uhh', 'hmm', 'hm', 'mm', 'er', 'erm', 'ah', 'eh']);
const ALMOST = 0.6; // semelhança mínima para contar como "quase"
const MAX_JOIN = 5; // "L L M" → "LLM", "data set" → "dataset"

/** Forma comparável: sem maiúsculas, acentos, pontuação ou diferença de grafia EUA/Reino Unido. */
export function normalize(s) {
  const t = s
    .normalize('NFKC')
    .replace(/&/g, 'and')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
  return t
    .replace(/(...)is(e|es|ed|ing|ation|ations)$/, '$1iz$2')
    .replace(/(...)ys(e|es|ed|ing)$/, '$1yz$2')
    .replace(/^(col|fav|behavi|neighb|lab|flav|hon|hum|rum)our/, '$1or')
    .replace(/^centre/, 'center')
    .replace(/ogue$/, 'og')
    .replace(/ll(ed|ing)$/, 'l$1');
}

const pieces = (s) => s.replace(/['’]/g, '').split(/[\s\-‐‑–—/]+/).filter((p) => /[\p{L}\p{N}]/u.test(p));

/**
 * Palavras do PDF → unidades a ler. Cada uma guarda a quais palavras pertence.
 * Números, fórmulas e citações ficam de fora da nota: há mais de um jeito certo de lê-los.
 */
export function referenceTokens(words) {
  const tokens = [];
  let cite = false;
  for (let i = 0; i < words.length; i++) {
    const own = [i];
    let raw = words[i].text;
    const next = words[i + 1];
    if (next && raw.length > 1 && raw.endsWith('-') && next.line !== words[i].line) {
      raw = raw.slice(0, -1) + next.text; // palavra cortada no fim da linha
      own.push(++i);
    }
    if (/^\(?\[\d/.test(raw)) cite = true;
    const inCite = cite;
    if (raw.includes(']')) cite = false;
    const text = raw.normalize('NFKC').replace(/\[\d[^\]]*\]?/g, '');
    for (const p of pieces(text)) {
      const free = inCite || /\d|[=<>≤≥±×^_\\|~∑∏∫√∞∈]|\p{Script=Greek}/u.test(p);
      tokens.push({ text: p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), norm: normalize(p), words: own, free });
    }
  }
  return tokens;
}

export function heardTokens(text) {
  return pieces(text)
    .map((p) => ({ text: p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), norm: normalize(p) }))
    .filter((t) => t.norm && !FILLERS.has(t.norm));
}

/** Quantas hesitações ("um", "uh") há na fala. */
export const countFillers = (text) => pieces(text).filter((p) => FILLERS.has(normalize(p))).length;

export function similarity(a, b) {
  if (a === b) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}

const STATUS = ['free', 'missed', 'ok', 'almost', 'wrong', 'extra'];
const [FREE, MISSED, OK, ALMOST_, WRONG, EXTRA] = STATUS.keys();

/** Para cada posição, as palavras seguintes juntas: joins[i][k] = k palavras a partir de i. */
const joins = (list, stop) =>
  list.map((_, i) => {
    const out = ['', list[i].norm];
    for (let k = 2; k <= MAX_JOIN && i + k <= list.length; k++) {
      if (stop && (list[i].free || list[i + k - 1].free)) break;
      out[k] = out[k - 1] + list[i + k - 1].norm;
    }
    return out;
  });

/** Alinhamento de menor custo entre o texto e o que foi ouvido. */
export function align(ref, heard) {
  const n = ref.length;
  const m = heard.length;
  const W = m + 1;
  const cost = new Float64Array((n + 1) * W).fill(Infinity);
  const from = new Uint16Array((n + 1) * W); // di, dj e situação em um número só
  cost[0] = 0;
  const go = (at, di, dj, c, status) => {
    const to = at + di * W + dj;
    if (c < cost[to] - 1e-9) {
      cost[to] = c;
      from[to] = di * 256 + dj * 16 + status;
    }
  };
  const refJoin = joins(ref, true);
  const heardJoin = joins(heard, false);
  const known = new Map(); // a mesma dupla de palavras aparece muitas vezes em textos longos
  const alike = (a, b) => {
    if (a === b) return 1;
    const key = `${a} ${b}`;
    let s = known.get(key);
    if (s === undefined) known.set(key, (s = similarity(a, b)));
    return s;
  };

  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const at = i * W + j;
      const c = cost[at];
      const r = ref[i];
      const h = heard[j];
      if (r?.free) {
        for (let k = 0; k <= 8 && j + k <= m; k++) go(at, 1, k, c + 0.05 + 0.25 * k, FREE);
      } else if (r) {
        go(at, 1, 0, c + 1, MISSED);
        if (h) {
          const s = alike(r.norm, h.norm);
          go(at, 1, 1, c + (s === 1 ? 0 : 1.3 - 0.5 * s), s === 1 ? OK : s >= ALMOST ? ALMOST_ : WRONG);
          for (let k = 2; k < heardJoin[j].length; k++) if (heardJoin[j][k] === r.norm) go(at, 1, k, c + 0.01, OK);
          for (let k = 2; k < refJoin[i].length; k++) if (refJoin[i][k] === h.norm) go(at, k, 1, c + 0.01, OK);
        }
      }
      if (h) go(at, 0, 1, c + 0.9, EXTRA);
    }
  }

  const result = ref.map(() => null);
  const extras = [];
  for (let i = n, j = m; i || j; ) {
    const step = from[i * W + j];
    const di = step >> 8;
    const dj = (step >> 4) & 15;
    i -= di;
    j -= dj;
    const said = heard.slice(j, j + dj).map((t) => t.text).join(' ');
    if (!di) extras.unshift(said);
    for (let k = 0; k < di; k++) result[i + k] = { status: STATUS[step & 15], heard: said };
  }
  return { result, extras };
}

/** 100 entre 90 e 180 palavras por minuto; pausas longas tiram pontos, na proporção do tamanho do texto. */
export function rhythm(wpm, pauses, words = 60) {
  const pace = wpm < 90 ? (wpm / 90) * 100 : wpm > 180 ? Math.max(40, 100 - (wpm - 180) * 0.6) : 100;
  return Math.max(0, pace - 8 * pauses * Math.min(1, 60 / words));
}

/**
 * @param {{text:string, line:number}[]} words trecho do PDF
 * @param {{text:string, seconds:number, pauses:number}} reading o que foi ouvido
 */
export function evaluate(words, { text, seconds, pauses }) {
  const ref = referenceTokens(words);
  const heard = heardTokens(text);
  const { result, extras } = align(ref, heard);
  const tokens = ref.map((t, i) => ({ ...t, ...result[i] }));
  const count = { ok: 0, almost: 0, wrong: 0, missed: 0, free: 0 };
  for (const t of tokens) count[t.status]++;
  const total = tokens.length - count.free;
  const accuracy = total ? (count.ok + 0.5 * count.almost) / (total + 0.5 * extras.length) : 0;
  // trecho curto demais não dá para medir ritmo
  const wpm = total >= 8 && seconds >= 2 ? Math.round((heard.length / seconds) * 60) : null;
  const pace = wpm === null ? null : Math.round(rhythm(wpm, pauses, total));
  // o ritmo pesa 15% e só vale na proporção do que foi lido certo
  const score = Math.round(100 * accuracy * (pace === null ? 1 : 0.85 + 0.0015 * pace));

  // situação de cada palavra do PDF: a pior entre as suas partes
  const rank = ['free', 'ok', 'almost', 'wrong', 'missed'];
  const byWord = words.map(() => 'free');
  for (const t of tokens) for (const w of t.words) if (rank.indexOf(t.status) > rank.indexOf(byWord[w])) byWord[w] = t.status;
  return { score, accuracy, wpm, pace, pauses, count, total, tokens, extras, byWord, heard: heard.length, fillers: countFillers(text) };
}
