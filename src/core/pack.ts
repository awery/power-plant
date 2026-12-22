// Arrays of numbers in one binary file: how a plant keeps a state it took long to reach.
//
//   4 bytes   'PPWB'
//   4 bytes   length of the header in bytes, a multiple of four
//   header    JSON: what kind of state, a few named numbers and texts, and the sections in order
//   sections  32-bit floats, one array after another
//
// Single precision is plenty for a physical state that the model settles again after loading.

const MAGIC = 0x42575050;

export interface Packed {
  kind: string;
  meta: Record<string, number | string>;
  sections: Record<string, Float32Array>;
}

export function pack(kind: string, meta: Record<string, number | string>, sections: Record<string, ArrayLike<number>>): ArrayBuffer {
  const names = Object.keys(sections);
  const header = { kind, meta, sections: names.map((name) => ({ name, length: sections[name]!.length })) };
  let text = JSON.stringify(header);
  while (new TextEncoder().encode(text).length % 4 !== 0) text += ' ';
  const bytes = new TextEncoder().encode(text);
  let count = 0;
  for (const name of names) count += sections[name]!.length;
  const buffer = new ArrayBuffer(8 + bytes.length + 4 * count);
  const view = new DataView(buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, bytes.length, true);
  new Uint8Array(buffer, 8, bytes.length).set(bytes);
  const data = new Float32Array(buffer, 8 + bytes.length, count);
  let offset = 0;
  for (const name of names) {
    data.set(sections[name]!, offset);
    offset += sections[name]!.length;
  }
  return buffer;
}

export function unpack(buffer: ArrayBuffer): Packed {
  const view = new DataView(buffer);
  if (buffer.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('not a saved state');
  const length = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as {
    kind: string;
    meta: Record<string, number | string>;
    sections: { name: string; length: number }[];
  };
  const sections: Record<string, Float32Array> = {};
  let offset = 8 + length;
  for (const s of header.sections) {
    // copied, so that the result does not depend on the buffer's alignment or lifetime
    sections[s.name] = new Float32Array(buffer.slice(offset, offset + 4 * s.length));
    offset += 4 * s.length;
  }
  return { kind: header.kind, meta: header.meta, sections };
}
