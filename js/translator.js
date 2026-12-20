// Tradução inglês → português.
// 1) Tenta a Translator API nativa do Chrome (roda no próprio computador,
//    sem enviar o texto para fora).
// 2) Se não existir, usa a API pública e gratuita do MyMemory.
// Traduções repetidas vêm de um cache em memória.

import { CONFIG } from './config.js';

const cache = new Map();
let builtin = null; // tradutor nativo, quando já estiver pronto
let warming = false;

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

async function createBuiltin() {
  if (!('Translator' in self)) return null;
  try {
    const opts = { sourceLanguage: 'en', targetLanguage: CONFIG.targetLang };
    const availability = await withTimeout(self.Translator.availability(opts), 4000);
    if (availability === 'unavailable') return null;
    // se o modelo ainda precisa ser baixado, isso pode demorar: roda em segundo plano
    return await self.Translator.create(opts);
  } catch (err) {
    console.info('Translator API indisponível, usando MyMemory.', err);
    return null;
  }
}

/**
 * Prepara o tradutor nativo em segundo plano. Chame dentro de um clique do
 * usuário: o Chrome só baixa o modelo de idioma com interação do usuário.
 * Enquanto ele não fica pronto, as traduções usam o MyMemory.
 */
export function warmUp() {
  if (warming) return;
  warming = true;
  createBuiltin().then((t) => (builtin = t));
}

/** @returns {Promise<{text: string, engine: string}>} */
export async function translate(text) {
  const q = text.trim();
  if (!q) return { text: '', engine: '' };
  if (cache.has(q)) return cache.get(q);

  warmUp();
  let result = null;
  if (builtin) {
    try {
      result = { text: await withTimeout(builtin.translate(q), 5000), engine: 'Chrome (no dispositivo)' };
    } catch (err) {
      console.warn('Falha na tradução nativa, tentando MyMemory.', err);
    }
  }
  result ??= await viaMyMemory(q);

  cache.set(q, result);
  return result;
}

async function viaMyMemory(q) {
  // a API pública aceita até ~500 bytes por consulta
  const query = q.length > 450 ? `${q.slice(0, 447)}...` : q;
  const target = CONFIG.targetLang === 'pt' ? 'pt-BR' : CONFIG.targetLang;
  const url =
    'https://api.mymemory.translated.net/get?' +
    new URLSearchParams({ q: query, langpair: `en|${target}` });

  const res = await fetch(url);
  if (!res.ok) throw new Error(`MyMemory respondeu ${res.status}`);
  const data = await res.json();
  const out = data?.responseData?.translatedText ?? '';
  if (!out || /MYMEMORY WARNING/i.test(out)) {
    throw new Error('Limite diário gratuito do MyMemory atingido');
  }
  return { text: decodeEntities(out), engine: 'MyMemory' };
}

function decodeEntities(s) {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
}
