// Diz se a gravação está pronta para compartilhar. Tudo é medido em código (palavras,
// ritmo, pausas, tropeços, som e luz): a mesma gravação recebe sempre a mesma resposta.

const LEVELS = {
  ready: 'Pronta para compartilhar',
  almost: 'Quase pronta',
  retry: 'Vale gravar de novo',
  short: 'Curta demais para avaliar a fluidez',
};

// 0 = bom, 1 = dá para melhorar, 2 = atrapalha quem ouve
const grade = (bad, worse) => (worse ? 2 : bad ? 1 : 0);

/**
 * @param {ReturnType<import('./score.js').evaluate>} r
 * @param {{speech:number, noise:number|null, clipped:number}} sound volume da fala, ruído de fundo e parte estourada
 * @param {number|null} light brilho médio da imagem (0 a 255); null se for só áudio
 * @returns {{level:string, title:string, tip:string, checks:{grade:number, text:string, tip:string}[]}}
 */
export function readiness(r, sound, light = null) {
  const checks = [];
  const add = (g, text, tip) => checks.push({ grade: g, text, tip });

  const right = Math.round(100 * r.accuracy);
  add(grade(right < 90, right < 80), `Palavras: ${right}% de acerto`, 'Ouça o modelo e treine as palavras marcadas antes de gravar de novo.');

  if (r.wpm !== null) {
    const { wpm } = r;
    add(
      grade(wpm < 100 || wpm > 175, wpm < 80 || wpm > 200),
      `Ritmo: ${wpm} palavras por minuto`,
      wpm < 100 ? 'Leia um pouco mais rápido, sem parar entre as palavras.' : 'Leia mais devagar, para quem ouve conseguir acompanhar.'
    );
    const fair = Math.max(1, Math.round(r.total / 40)); // em textos longos, respirar é natural
    add(grade(r.pauses > fair, r.pauses > 2 * fair + 1), r.pauses ? `Pausas longas: ${r.pauses}` : 'Sem pausas longas', 'Respire nos pontos e evite parar no meio da frase.');
  }

  const stumbles = r.fillers + r.extras.length;
  const rate = stumbles / Math.max(1, r.total);
  add(
    grade(stumbles > 1 && rate > 0.03, stumbles > 2 && rate > 0.08),
    stumbles ? `Repetições e hesitações: ${stumbles}` : 'Sem repetições nem hesitações',
    'Leia o trecho uma vez em silêncio, para não repetir palavras nem hesitar.'
  );

  const snr = sound.noise ? 20 * Math.log10(sound.speech / sound.noise) : Infinity;
  if (sound.speech < 0.025) add(grade(true, sound.speech < 0.016), 'Som: volume baixo', 'Fale mais perto do microfone.');
  else if (sound.clipped > 0.02) add(grade(true, sound.clipped > 0.1), 'Som: volume estourando', 'Afaste-se um pouco do microfone.');
  else if (snr < 12) add(grade(true, snr < 7), 'Som: barulho de fundo', 'Grave em um lugar mais silencioso.');
  else add(0, 'Som limpo', '');

  if (light !== null) {
    if (light < 60) add(grade(true, light < 20), 'Imagem: escura', light < 20 ? 'A câmera está quase preta. Veja se ela não está tampada.' : 'Fique de frente para uma janela ou uma luz.');
    else if (light > 215) add(1, 'Imagem: clara demais', 'Diminua a luz ou saia da frente da janela.');
    else add(0, 'Imagem bem iluminada', '');
  }

  const worst = Math.max(...checks.map((c) => c.grade));
  const level = worst === 2 ? 'retry' : r.wpm === null ? 'short' : worst === 1 ? 'almost' : 'ready';
  const first = checks.find((c) => c.grade === worst);
  const tip =
    level === 'ready' ? `Sua fala ficou fluida e o som está bom${light === null ? '' : ', com boa imagem'}. Assista uma vez e, se gostar, salve.`
    : worst ? first.tip
    : 'Leia um parágrafo ou o texto todo para saber se a gravação está fluida.';
  return { level, title: LEVELS[level], tip, checks };
}

/** Brilho médio (0 a 255) de pixels RGBA. */
export function brightness(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  return sum / (data.length / 4);
}
