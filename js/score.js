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

/** Alinhamento de menor custo entre o texto e o que foi ouvido. */
export function align(ref, heard) {
  const n = ref.length;
  const m = heard.length;
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array(m + 1));
  cost[0][0] = 0;
  const go = (i, j, di, dj, c, status) => {
    const total = cost[i][j] + c;
    if (total < cost[i + di][j + dj] - 1e-9) {
      cost[i + di][j + dj] = total;
      from[i + di][j + dj] = { di, dj, status };
    }
  };
  const join = (list, a, k) => list.slice(a, a + k).map((t) => t.norm).join('');

  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const r = ref[i];
      const h = heard[j];
      if (r?.free) {
        for (let k = 0; k <= 8 && j + k <= m; k++) go(i, j, 1, k, 0.05 + 0.25 * k, 'free');
      } else if (r) {
        go(i, j, 1, 0, 1, 'missed');
        if (h) {
          const s = similarity(r.norm, h.norm);
          go(i, j, 1, 1, s === 1 ? 0 : 1.3 - 0.5 * s, s === 1 ? 'ok' : s >= ALMOST ? 'almost' : 'wrong');
          for (let k = 2; k <= MAX_JOIN && j + k <= m; k++) if (join(heard, j, k) === r.norm) go(i, j, 1, k, 0.01, 'ok');
          for (let k = 2; k <= MAX_JOIN && i + k <= n; k++) {
            if (!ref.slice(i, i + k).some((t) => t.free) && join(ref, i, k) === h.norm) go(i, j, k, 1, 0.01, 'ok');
          }
        }
      }
      if (h) go(i, j, 0, 1, 0.9, 'extra');
    }
  }

  const result = ref.map(() => null);
  const extras = [];
  for (let i = n, j = m; i || j; ) {
    const { di, dj, status } = from[i][j];
    i -= di;
    j -= dj;
    const said = heard.slice(j, j + dj).map((t) => t.text).join(' ');
    if (!di) extras.unshift(said);
    for (let k = 0; k < di; k++) result[i + k] = { status, heard: said };
  }
  return { result, extras };
}

/** 100 entre 90 e 180 palavras por minuto; cada pausa longa tira pontos. */
export function rhythm(wpm, pauses) {
  const pace = wpm < 90 ? (wpm / 90) * 100 : wpm > 180 ? Math.max(40, 100 - (wpm - 180) * 0.6) : 100;
  return Math.max(0, pace - 8 * pauses);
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
  const pace = wpm === null ? null : Math.round(rhythm(wpm, pauses));
  // o ritmo pesa 15% e só vale na proporção do que foi lido certo
  const score = Math.round(100 * accuracy * (pace === null ? 1 : 0.85 + 0.0015 * pace));

  // situação de cada palavra do PDF: a pior entre as suas partes
  const rank = ['free', 'ok', 'almost', 'wrong', 'missed'];
  const byWord = words.map(() => 'free');
  for (const t of tokens) for (const w of t.words) if (rank.indexOf(t.status) > rank.indexOf(byWord[w])) byWord[w] = t.status;
  return { score, accuracy, wpm, pace, pauses, count, total, tokens, extras, byWord, heard: heard.length };
}
