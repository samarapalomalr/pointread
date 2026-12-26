// Prepara o texto e o áudio para a voz neural soar melhor e começar antes.

/** Texto que a voz recebe: sem citações numéricas, ligaduras ou pontuação solta. */
export function cleanForVoice(text) {
  const t = text
    .normalize('NFKC') // "ﬁ" → "fi"
    .replace(/\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '') // [12], [3, 4], [5–7]
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return '';
  if (t.includes(' ')) return t;
  // palavra isolada: sem pontuação em volta e com ponto final, para ter entonação completa
  return `${t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')}.`;
}

/**
 * Divide as palavras em trechos curtos, em pausas naturais: o primeiro toca
 * enquanto os outros são gerados.
 */
export function splitForVoice(words, { min = 5, max = 16 } = {}) {
  const parts = [];
  let part = [];
  words.forEach((w, i) => {
    part.push(w);
    const left = words.length - i - 1;
    const t = w.text;
    const end = /[.!?]["'”’)\]]*$/.test(t) && !/^(?:[A-Z]|e\.g|i\.e|et al|al|Fig|Figs|Eq|Eqs|Dr|Mr|Mrs|Prof|vs|cf|No)\.$/.test(t);
    const pause = /[,;:]["'”’)\]]*$/.test(t) || /^[—–]$/.test(t);
    // sem pontuação: corta antes de uma oração nova ou, se ficou longo, de uma preposição
    const next = words[i + 1]?.text ?? '';
    const link =
      /^(?:but|because|which|when|while|where|whereas|although|if|then|so)$/i.test(next) ||
      (part.length >= max && /^(?:and|or|that|with|for|from|to|in|of|by|as)$/i.test(next));
    if (left && ((end && part.length > 1) || ((pause || link) && part.length >= min && left >= 3))) {
      parts.push(part);
      part = [];
    }
  });
  if (part.length) parts.push(part);
  return parts;
}

/** Corta o silêncio das pontas e deixa um respiro curto. */
export function trimSilence(samples, sampleRate, { before = 0.03, after = 0.12, threshold = 0.006 } = {}) {
  let a = 0;
  let b = samples.length - 1;
  while (a < b && Math.abs(samples[a]) < threshold) a++;
  while (b > a && Math.abs(samples[b]) < threshold) b--;
  if (a >= b) return samples;
  return samples.slice(Math.max(0, a - Math.round(before * sampleRate)), Math.min(samples.length, b + Math.round(after * sampleRate)));
}
