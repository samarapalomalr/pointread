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
  speechRate: 0.95,

  // Tradução: idioma de destino e por quanto tempo o cartão fica visível (ms).
  targetLang: 'pt',
  cardMs: 4000,
  cardMsWithTranslation: 9000,
};
