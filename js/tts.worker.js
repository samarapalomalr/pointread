// Web Worker que roda a voz neural Kokoro-82M fora da thread principal,
// para a página não travar enquanto o áudio é gerado.

// Versões da biblioteca, na ordem de preferência.
// 1ª: build oficial para navegador (tudo embutido, sem dependências de Node).
// As outras são reservas montadas por CDNs, que às vezes saem no formato de
// Node e tentam ler arquivos do disco ("fs.readFile is not implemented").
const SOURCES = [
  'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js',
  'https://unpkg.com/kokoro-js@1.2.1/dist/kokoro.web.js',
  'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm',
];

// O ONNX Runtime usa metade dos núcleos informados, até 4 threads. Informar o dobro
// deixa a voz usar todos menos um. Só vale com os cabeçalhos COOP/COEP (vercel.json).
const cores = navigator.hardwareConcurrency || 2;
const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, cores > 2 ? cores - 1 : cores)) : 1;
try {
  Object.defineProperty(navigator, 'hardwareConcurrency', { value: threads * 2 });
} catch {
  /* mantém o padrão do navegador */
}

let tts = null;
let busy = false;
const queue = [];

self.onmessage = ({ data }) => {
  if (data.type === 'load') load(data);
  else if (data.type === 'generate') {
    // o que foi pedido passa na frente do que é só adiantamento
    const at = data.prefetch ? -1 : queue.findIndex((j) => j.prefetch);
    if (at < 0) queue.push(data);
    else queue.splice(at, 0, data);
    pump();
  } else if (data.type === 'cancel') {
    // descarta o que ainda não começou a ser gerado
    for (const job of queue.splice(0)) self.postMessage({ type: 'cancelled', id: job.id });
  }
};

async function load({ modelId, dtype, device }) {
  let lastErr;
  for (const url of SOURCES) {
    try {
      log(`importando ${url}`);
      const { KokoroTTS } = await import(url);
      log(`biblioteca carregada; baixando ${modelId} (${dtype}, ${device}, ${threads} thread(s))`);
      const model = await KokoroTTS.from_pretrained(modelId, {
        dtype,
        device,
        progress_callback: (p) => {
          if (p.status === 'progress' && /\.onnx$/.test(p.file ?? '')) {
            self.postMessage({ type: 'progress', progress: p.progress ?? 0 });
          } else if (p.status === 'initiate' || p.status === 'done') {
            log(`${p.status}: ${p.file ?? ''}`);
          }
        },
      });
      // teste real: só considera pronto se conseguir gerar um áudio
      log('testando a geração de voz…');
      const test = await model.generate('Hi.', { voice: 'af_heart' });
      if (!(test.audio ?? test.data)?.length) throw new Error('teste gerou áudio vazio');
      tts = model;
      log(`ok com ${url}`);
      self.postMessage({ type: 'ready' });
      pump();
      return;
    } catch (err) {
      lastErr = err;
      log(`falhou com ${url}: ${err?.message ?? err}`);
    }
  }
  self.postMessage({ type: 'error', message: String(lastErr?.message ?? lastErr) });
}

function log(message) {
  self.postMessage({ type: 'log', message });
}

async function pump() {
  if (busy || !tts) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    self.postMessage({ type: 'started', id: job.id });
    try {
      const t0 = performance.now();
      const out = await tts.generate(job.text, { voice: job.voice });
      const raw = out.audio ?? out.data;
      const sr = out.sampling_rate ?? out.sample_rate ?? 24000;
      const n = raw?.length ?? 0;
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(raw[i]));
      self.postMessage({
        type: 'log',
        message: `gerado "${job.text.slice(0, 40)}": ${n} amostras, ${(n / sr).toFixed(2)} s, pico ${peak.toFixed(3)}, ${Math.round(performance.now() - t0)} ms`,
      });
      if (!n) throw new Error(`o modelo devolveu áudio vazio (campos: ${Object.keys(out).join(', ')})`);
      if (peak < 1e-4) throw new Error('o modelo gerou áudio silencioso; tente a qualidade Melhor');
      // cópia própria para poder transferir o buffer sem copiar de novo
      const samples = new Float32Array(raw);
      self.postMessage({ type: 'audio', id: job.id, samples, sr }, [samples.buffer]);
    } catch (err) {
      self.postMessage({ type: 'genError', id: job.id, message: String(err?.message ?? err) });
    }
  }
  busy = false;
}
