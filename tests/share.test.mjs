import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../js/score.js';
import { brightness, readiness } from '../js/share.js';
import { textBounds } from '../js/sentences.js';

const T = 'The model reads some text and predicts what should come next in the sentence. Then it repeats the same process many times until the answer is complete and clear.';
const W = T.split(' ').map((text) => ({ text, line: 0 }));
const GOOD = { speech: 0.08, noise: 0.004, clipped: 0 };
const go = (text = T, { seconds = 13, pauses = 0, sound = GOOD, light = 120 } = {}) => readiness(evaluate(W, { text, seconds, pauses }), sound, light);

test('leitura boa fica pronta para compartilhar', () => {
  const v = go();
  assert.equal(v.level, 'ready');
  assert.ok(v.checks.every((c) => c.grade === 0));
});
test('um detalhe deixa quase pronta e diz o que fazer', () => {
  assert.equal(go(T, { light: 45 }).level, 'almost');
  assert.match(go(T, { light: 45 }).tip, /janela/);
  assert.match(go(T, { seconds: 18 }).tip, /mais rápido/);
  assert.match(go(T, { sound: { ...GOOD, noise: 0.025 } }).tip, /silencioso/);
});
test('problema grande pede outra gravação', () => {
  assert.equal(go(T, { seconds: 40 }).level, 'retry');
  assert.equal(go(T, { pauses: 6 }).level, 'retry');
  assert.equal(go('the model some what come sentence it same many answer clear').level, 'retry');
  assert.equal(go(T, { sound: { ...GOOD, speech: 0.013 } }).level, 'retry');
  assert.equal(go(T, { light: 5 }).level, 'retry');
});
test('hesitações contam aqui, mas não na nota', () => {
  const text = T.replace('model', 'um model').replace('Then', 'uh Then').replace('many', 'um many');
  const r = evaluate(W, { text, seconds: 13, pauses: 0 });
  assert.deepEqual([r.accuracy, r.fillers], [1, 3]);
  assert.notEqual(readiness(r, GOOD).level, 'ready');
});
test('trecho curto não é julgado; sem câmera, a luz não conta', () => {
  const w = W.slice(0, 5);
  const r = evaluate(w, { text: 'the model reads some text', seconds: 2, pauses: 0 });
  assert.equal(readiness(r, GOOD).level, 'short');
  assert.ok(!go(T, { light: null }).checks.some((c) => /Imagem/.test(c.text)));
});
test('brilho', () => assert.equal(Math.round(brightness(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255])) / 10), 13));
test('texto todo, ou daqui em diante se for longo', () => {
  assert.deepEqual(textBounds(W, [14, 27], 1200), [0, W.length - 1]);
  const long = [...W, ...W, ...W].map((w, i) => ({ ...w, size: 10, line: i }));
  const [a, b] = textBounds(long, [14, 27], 50);
  assert.equal(a, 14);
  assert.ok(b - a < 50 && long[b].text.endsWith('.'));
});
test('texto longo é comparado rápido', () => {
  const vocab = 'model token attention learns the a of data language sequence predicts next word layer weight'.split(' ');
  const text = Array.from({ length: 1200 }, (_, i) => vocab[(i * 7 + (i >> 3)) % vocab.length] + (i % 5 ? '' : i % 90)).join(' ').replace(/\d+/g, (d) => 'abcdefghij'[d % 10]);
  const t0 = performance.now();
  const r = evaluate(text.split(' ').map((t) => ({ text: t, line: 0 })), { text, seconds: 500, pauses: 10 });
  assert.equal(r.accuracy, 1);
  assert.ok(performance.now() - t0 < 3000);
});
