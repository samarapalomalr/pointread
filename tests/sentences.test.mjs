import test from 'node:test';
import assert from 'node:assert/strict';
import { paragraphBounds, sentenceBounds } from '../js/sentences.js';

// cada linha do texto vira uma linha da página; "  " no começo é recuo e linha vazia é espaço
function page(text, { size = 10 } = {}) {
  const words = [];
  let top = 0;
  text.split('\n').forEach((l, line) => {
    top += 12;
    let x = l.match(/^ */)[0].length * 5;
    for (const t of l.trim().split(/\s+/).filter(Boolean)) {
      words.push({ text: t, line, page: 1, size, top, left: x, right: x + t.length * 5 });
      x += t.length * 5 + 5;
    }
  });
  return words;
}
const phrase = (text, word) => {
  const w = page(text);
  const [a, b] = sentenceBounds(w, w.findIndex((x) => x.text.includes(word)));
  return w.slice(a, b + 1).map((x) => x.text).join(' ');
};

test('abreviações não cortam a frase', () => {
  for (const s of [
    'As shown by Vaswani et al. (2017), attention works well.',
    'See Fig. 3 and Eq. 2 for details.',
    'Some models, e.g. BERT and i.e. GPT, use it.',
    'The idea came from J. Smith and Dr. Jones in the U.S. market.',
    'We use layers, heads, etc. in every block.',
    'It is listed as No. 5 on pp. 12 of the book.',
  ]) assert.equal(phrase(`Before this. ${s} After that.`, s.split(' ').find((w) => w.length > 4)), s);
});
test('pontos de verdade continuam fechando', () => {
  assert.equal(phrase('It costs 3.5 dollars. Next one.', 'costs'), 'It costs 3.5 dollars.');
  assert.equal(phrase('We use layers, heads, etc. The next part.', 'layers'), 'We use layers, heads, etc.');
  assert.equal(phrase('Did it work? No. It failed.', 'No.'), 'No.');
  assert.equal(phrase('It was published in 2017. Then more.', 'published'), 'It was published in 2017.');
});
test('número de seção fica com o título', () => assert.equal(phrase('The end.\n2. Methods and data', 'Methods'), '2. Methods and data'));

const P = `First one is here now. Second one
goes on to this line. Third is
short.
  Another paragraph starts here now.
It has two sentences in total here.

Spaced paragraph comes at the end.`;
const para = (word, max) => {
  const w = page(P);
  const i = w.findIndex((x) => x.text.startsWith(word));
  const [a, b] = paragraphBounds(w, sentenceBounds(w, i), max);
  return `${w[a].text} … ${w[b].text}/${b - a + 1}`;
};
test('parágrafo inteiro, por recuo e por espaço', () => {
  assert.equal(para('Second'), 'First … short./15');
  assert.equal(para('two'), 'Another … here./12');
  assert.equal(para('Spaced'), 'Spaced … end./6');
});
test('parágrafo longo para em uma frase inteira', () => assert.equal(para('First', 12), 'First … line./12'));
