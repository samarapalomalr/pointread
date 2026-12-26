// Áudios já gravados do PDF de exemplo (audio/exemplo.json): tocam sem gerar nada.

let index = null;

export async function loadRecorded() {
  try {
    const res = await fetch('audio/exemplo.json');
    if (res.ok) index = await res.json();
  } catch {
    /* sem os gravados, tudo é gerado na hora */
  }
}

/** Endereço do áudio gravado desse texto nessa voz, ou null. */
export function recordedUrl(text, voice) {
  if (index?.voice !== voice || !Object.hasOwn(index.files, text)) return null;
  return `audio/${index.files[text]}`;
}
