// node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, normalize } from '../js/score.js';

const W = (s) => s.split('\n').flatMap((l, line) => l.split(' ').map((text) => ({ text, line })));
const run = (ref, text, extra = {}) => evaluate(W(ref), { text, seconds: 5, pauses: 0, ...extra });
const status = (r) => Object.fromEntries(r.tokens.map((t) => [t.text, t.status]));

test('leitura perfeita vale 100', () => {
  const r = run('The quick brown fox jumps over the lazy dog.', 'the quick brown fox jumps over the lazy dog');
  assert.equal(r.score, 100);
});
test('separa quase, diferente e pulada', () => {
  const r = run('The model learns useful features from raw data.', 'The models learns useful pictures raw data');
  assert.deepEqual(status(r), { The: 'ok', model: 'almost', learns: 'ok', useful: 'ok', features: r.tokens[4].status, from: 'missed', raw: 'ok', data: 'ok' });
  assert.notEqual(r.tokens[4].status, 'ok');
  assert.equal(r.tokens[4].heard, 'pictures');
});
test('pular uma palavra não desalinha o resto', () => {
  const r = run('Attention lets every token look at all other tokens in the sequence', 'Attention lets token look at all other tokens in the sequence');
  assert.deepEqual([r.count.missed, r.count.ok], [1, 11]);
});
test('hífen de fim de linha, composto, sigla e grafia', () => {
  const r = run('This exam-\nple uses self-attention in an LLM to analyse a dataset', 'this example uses self attention in an L L M to analyze a data set');
  assert.equal(r.count.ok, r.total);
  assert.deepEqual(r.byWord.slice(1, 3), ['ok', 'ok']);
});
test('números e citações não entram na nota', () => {
  const r = run('We used 128 units [12, 13] and p<0.05 here.', 'We used one hundred twenty eight units and p less than here');
  assert.equal(r.count.ok, r.total);
  assert.equal(r.extras.length, 0);
});
test('repetição e palavras a mais tiram pontos; hesitação não', () => {
  const ref = 'Deep networks can be hard to train well';
  assert.equal(run(ref, 'Deep um networks can uh be hard to train well').accuracy, 1);
  assert.ok(run(ref, 'Deep networks networks can be hard to train well').accuracy < 1);
});
test('ritmo pesa pouco e não salva leitura errada', () => {
  const ref = 'Deep networks can be hard to train well';
  assert.ok(run(ref, ref, { seconds: 20, pauses: 2 }).score >= 85);
  assert.ok(run(ref, 'completely unrelated sentence about cooking').score < 10);
  assert.equal(run('Hello world', 'hello world', { seconds: 1 }).wpm, null);
});
test('nada ouvido dá zero', () => assert.equal(run('Deep networks work', '').score, 0));
test('normalização não junta palavras diferentes', () => {
  assert.notEqual(normalize('four'), normalize('for'));
  assert.notEqual(normalize('called'), normalize('cold'));
  assert.equal(normalize('it’s'), normalize("it's"));
});
