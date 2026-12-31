// Onde uma frase e um parágrafo começam e terminam.

const END = /[.!?]["'”’)\]]*$/;
// pontos que não fecham frase: "et al.", "Fig. 3", "e.g.", iniciais de nomes
const ABBREVIATION =
  /^["'“‘(\[]*(?:[A-Z]|(?:[A-Z]\.-?)+[A-Z]|e\.g|i\.e|al|cf|vs|viz|ca|approx|resp|incl|Figs?|Tabs?|Eqs?|Eqns?|Secs?|Sects?|Chs?|Refs?|App|Vol|Dr|Mr|Mrs|Ms|Prof|St|w\.r\.t|i\.i\.d)\.$/i;
const MAYBE = /^["'“‘(\[]*(?:etc|a\.m|p\.m|Inc|Ltd|Corp|Jr|Sr|Ph\.D|U\.S|U\.K|E\.U)\.$/i; // só fecha se a próxima palavra tiver maiúscula
const BEFORE_NUMBER = /^["'“‘(\[]*(?:No|Nos|pp?|vol|art|ver)\.$/i;

/** A palavra `i` termina uma frase? */
export function endsSentence(words, i) {
  const t = words[i].text;
  if (!END.test(t)) return false;
  const next = words[i + 1];
  if (!next) return true;
  // a letra sozinha só conta como inicial em maiúscula ("J. Smith"); "I." e "a." fecham
  if (ABBREVIATION.test(t) && !/^["'“‘(\[]*(?:[a-z]|I)\.$/.test(t)) return false;
  if (MAYBE.test(t)) return /^["'“‘(\[]*\p{Lu}/u.test(next.text);
  if (BEFORE_NUMBER.test(t)) return !/^\d/.test(next.text);
  // número de item ou de seção no começo da linha: "2. Methods"
  if (/^\d{1,2}(?:\.\d{1,2})*\.$/.test(t) && next.line === words[i].line && words[i - 1]?.line !== words[i].line) return false;
  return true;
}

/** Título, subtítulo e texto têm tamanhos diferentes: não são a mesma frase. */
function newBlock(a, b) {
  return a.line !== b.line && Math.abs(a.size - b.size) > 0.12 * Math.max(a.size, b.size);
}

/** Limites da frase que contém a palavra `idx`. */
export function sentenceBounds(words, idx, maxWords = 80) {
  let start = idx;
  while (start > 0 && idx - start < maxWords && !endsSentence(words, start - 1) && !newBlock(words[start - 1], words[start])) start--;
  let end = idx;
  while (end < words.length - 1 && end - idx < maxWords && !endsSentence(words, end) && !newBlock(words[end], words[end + 1])) end++;
  return [start, end];
}

/** Há uma quebra de parágrafo entre a palavra `i` e a seguinte? */
export function endsParagraph(words, i) {
  const a = words[i];
  const b = words[i + 1];
  if (!b) return true;
  if (a.line === b.line) return false;
  if (newBlock(a, b)) return true;
  if (!endsSentence(words, i)) return false; // a frase continua na outra linha, coluna ou página
  if (a.page !== b.page || b.top < a.top) return true;
  let first = i;
  while (first > 0 && words[first - 1].line === a.line) first--;
  const gap = b.top - a.top > 1.75 * a.size; // espaço maior entre as linhas
  const indent = b.left - words[first].left > 0.8 * a.size; // recuo da primeira linha
  // última linha curta: a próxima palavra caberia nela
  let last = i + 1;
  while (last < words.length - 1 && words[last + 1].line === b.line) last++;
  const short = words[last].right - a.right > b.right - b.left + 2 * a.size;
  return gap || indent || short;
}

/** Limites do parágrafo que contém o trecho, em frases inteiras e com até `maxWords` palavras. */
export function paragraphBounds(words, [a, b], maxWords = 150) {
  let start = a;
  while (start > 0 && !endsParagraph(words, start - 1)) {
    const s = sentenceBounds(words, start - 1)[0];
    if (b - s + 1 > maxWords) break;
    start = s;
  }
  let end = b;
  while (end < words.length - 1 && !endsParagraph(words, end)) {
    const e = sentenceBounds(words, end + 1)[1];
    if (e - start + 1 > maxWords) break;
    end = e;
  }
  return [start, end];
}

/** O texto inteiro; se for longo demais, a partir do trecho escolhido, até a última frase que couber. */
export function textBounds(words, [a, b], maxWords) {
  if (words.length <= maxWords) return [0, words.length - 1];
  let end = b;
  while (end < words.length - 1) {
    const e = sentenceBounds(words, end + 1)[1];
    if (e - a + 1 > maxWords) break;
    end = e;
  }
  return [a, end];
}
