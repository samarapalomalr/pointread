// O navegador grava WebM sem a duração, e muitos players mostram o tempo errado ou não
// deixam avançar. Aqui ela é escrita no cabeçalho. Se o arquivo fugir do formato
// esperado, volta igual.

const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const SEEK_HEAD = 0x114d9b74;
const CLUSTER = 0x1f43b675;
const DURATION = 0x4489;
const TIMECODE_SCALE = 0x2ad7b1;

function element(b, at) {
  const idSize = Math.clz32(b[at]) - 23;
  const sizeAt = at + idSize;
  const sizeSize = Math.clz32(b[sizeAt]) - 23;
  if (idSize > 4 || sizeSize > 8 || sizeAt + sizeSize > b.length) return null;
  let id = 0;
  for (let i = at; i < sizeAt; i++) id = id * 256 + b[i];
  let size = b[sizeAt] & (0xff >> sizeSize);
  let open = size === 0xff >> sizeSize; // tamanho desconhecido: tudo em 1
  for (let i = 1; i < sizeSize; i++) {
    size = size * 256 + b[sizeAt + i];
    open &&= b[sizeAt + i] === 0xff;
  }
  const body = sizeAt + sizeSize;
  return { id, at, body, size, open, end: body + size };
}

export async function withDuration(blob, ms) {
  if (!/webm/.test(blob.type)) return blob;
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const ebml = element(head, 0);
  const segment = ebml && element(head, ebml.end);
  if (segment?.id !== SEGMENT || !segment.open) return blob;

  let info = element(head, segment.body);
  while (info && info.id !== INFO) {
    if (info.id === SEEK_HEAD || info.id === CLUSTER || info.end >= head.length) return blob;
    info = element(head, info.end);
  }
  if (!info || info.end > head.length) return blob;

  let scale = 1e6; // nanossegundos por unidade
  let old = null;
  for (let e = element(head, info.body); e && e.at < info.end; e = element(head, e.end)) {
    if (e.id === DURATION) old = e;
    if (e.id === TIMECODE_SCALE) scale = head.slice(e.body, e.end).reduce((a, v) => a * 256 + v, 0);
  }
  const field = new Uint8Array(11);
  field.set([0x44, 0x89, 0x88]); // Duration, com 8 bytes
  new DataView(field.buffer).setFloat64(3, (ms * 1e6) / scale);

  const inside = old ? [head.slice(info.body, old.at), head.slice(old.end, info.end)] : [head.slice(info.body, info.end)];
  const size = inside.reduce((a, p) => a + p.length, 0) + field.length;
  const header = new Uint8Array(12);
  header.set([0x15, 0x49, 0xa9, 0x66, 0x01]); // Info, com o tamanho em 8 bytes
  new DataView(header.buffer).setUint32(8, size);
  return new Blob([head.slice(0, info.at), header, ...inside, field, blob.slice(info.end)], { type: blob.type });
}
