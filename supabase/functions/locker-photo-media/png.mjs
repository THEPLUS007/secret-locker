export const maxPhotoBytes = 1024 * 1024;
const dimensionLimit = 2048;
const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const table = Uint32Array.from({length: 256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = table[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function join(parts, length = parts.reduce((sum, part) => sum + part.length, 0)) {
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function chunk(type, data) {
  const bytes = new Uint8Array(12 + data.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  header.setUint32(8 + data.length, crc(bytes.subarray(4, 8 + data.length)));
  return bytes;
}

export async function limitedBytes(stream, limit) {
  if (!stream) throw new Error('missing bytes');
  const reader = stream.getReader();
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return join(parts, length);
      length += value.length;
      if (length > limit) throw new Error('size limit');
      parts.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function previewPng(original) {
  if (original.length > maxPhotoBytes || !signature.every((value, i) => original[i] === value)) throw new Error('invalid PNG');
  const header = new DataView(original.buffer, original.byteOffset, original.length);
  let ihdr, rowBytes, height, ending = false, dataClosed = false;
  const compressed = [];
  for (let offset = 8; offset < original.length;) {
    if (original.length - offset < 12 || ending) throw new Error('invalid PNG chunk');
    const length = header.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > original.length) throw new Error('truncated PNG');
    const type = String.fromCharCode(...original.subarray(offset + 4, offset + 8));
    const data = original.subarray(offset + 8, end);
    if (!/^[A-Za-z]{4}$/.test(type) || crc(original.subarray(offset + 4, end)) !== header.getUint32(end)) throw new Error('invalid PNG CRC');
    if (!ihdr && type !== 'IHDR') throw new Error('missing PNG header');
    if (type !== 'IDAT' && compressed.length) dataClosed = true;
    if (type === 'IHDR') {
      if (ihdr || length !== 13) throw new Error('invalid PNG header');
      const width = header.getUint32(offset + 8);
      height = header.getUint32(offset + 12);
      if (!width || !height || width > dimensionLimit || height > dimensionLimit ||
          data[8] !== 8 || ![2, 6].includes(data[9]) || data[10] || data[11] || data[12]) throw new Error('unsupported PNG');
      rowBytes = width * (data[9] === 6 ? 4 : 3) + 1;
      ihdr = data;
    } else if (type === 'IDAT') {
      if (dataClosed) throw new Error('nonconsecutive PNG image data');
      compressed.push(data);
    } else if (type === 'IEND') {
      if (length || !compressed.length) throw new Error('invalid PNG ending');
      ending = true;
    } else if (type === 'tRNS' || type === 'acTL' || /^[A-Z]/.test(type)) {
      throw new Error('unsupported PNG variant');
    }
    offset = end + 4;
  }
  if (!ending) throw new Error('missing PNG ending');
  const rasterLimit = rowBytes * height;
  const raster = await limitedBytes(new Blob(compressed).stream().pipeThrough(new DecompressionStream('deflate')), rasterLimit);
  if (raster.length !== rasterLimit) throw new Error('invalid PNG raster');
  for (let row = 0; row < height; row++) {
    if (raster[row * rowBytes] > 4) throw new Error('invalid PNG filter');
  }
  const data = await limitedBytes(new Blob([raster]).stream().pipeThrough(new CompressionStream('deflate')), maxPhotoBytes - 57);
  return join([signature, chunk('IHDR', ihdr), chunk('IDAT', data), chunk('IEND', new Uint8Array())]);
}
