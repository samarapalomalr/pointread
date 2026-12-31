// Parâmetros ajustáveis do sistema. Mexa aqui para calibrar a experiência.
export const CONFIG = {
  // Largura máxima (px) com que cada página do PDF é desenhada.
  maxPageWidth: 900,

  // Tempo com o mouse parado sobre uma palavra até ela ser lida (ms).
  dwellMs: 600,
  // Tempo parado que encerra uma "varredura" e dispara a leitura (ms).
  sweepEndMs: 350,
  // Tempo máximo sem tocar palavra nova antes de encerrar a varredura (ms).
  sweepIdleMs: 900,
  // Mínimo de palavras para uma varredura virar leitura de trecho.
  minSweepWords: 2,
  // Deslocamento (px/quadro) abaixo do qual o mouse é considerado parado.
  stillPx: 2,

  // Velocidade padrão da fala.
  speechRate: 1.0,

  // Voz neural Kokoro-82M, rodando no navegador (ONNX + WebAssembly).
  // O modelo é baixado uma vez e guardado no cache do navegador.
  tts: {
    modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
    // Modelos que rodam no navegador; o primeiro é usado se o servidor de voz não responder.
    qualities: [
      { dtype: 'q8', label: 'Leve (92 MB)' },
      { dtype: 'fp32', label: 'Melhor (326 MB)' },
    ],
    device: 'wasm', // "wasm" | "webgpu"
    // desiste da voz neural se o carregamento ficar parado por este tempo (ms)
    stallTimeoutMs: 45000,
    // fração do tempo de parada (dwellMs) em que a palavra já começa a ser gerada
    prefetchAt: 0.3,
  },

  // Só as vozes em inglês mais bem avaliadas pelo próprio Kokoro.
  voices: [
    { id: 'af_heart', label: 'Heart · feminina · EUA' },
    { id: 'af_bella', label: 'Bella · feminina · EUA' },
    { id: 'am_michael', label: 'Michael · masculino · EUA' },
    { id: 'bf_emma', label: 'Emma · feminina · Reino Unido' },
    { id: 'bm_george', label: 'George · masculino · Reino Unido' },
  ],

  // Leitura em voz alta: tamanho máximo do parágrafo e do texto todo, em palavras,
  // e duração máxima da gravação, em segundos (cresce com o tamanho do trecho).
  practice: { maxWords: 150, maxTextWords: 1200, minSeconds: 120, maxSeconds: 600 },

  // Tradução: idioma de destino e por quanto tempo o cartão fica visível (ms).
  targetLang: 'pt',
  cardMs: 4000,
  cardMsWithTranslation: 9000,
};
