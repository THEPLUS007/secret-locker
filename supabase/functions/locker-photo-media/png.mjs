import {exifOrientation} from './exif.mjs';

export const maxPhotoBytes = 5_000_000;
const maxPreviewBytes = 1024 * 1024;
const previewSide = 480; // Even uncompressed RGBA at this size fits the preview cap.
export class ImageSizeError extends Error {}
export class ImageInputError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}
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
      if (length > limit) throw new ImageSizeError('size limit');
      parts.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function isPng(bytes) {
  return signature.every((value, i) => bytes[i] === value);
}

export async function previewPng(original,crop) {
  if (original.length > maxPhotoBytes || !isPng(original)) throw new ImageInputError('invalid_data');
  const header = new DataView(original.buffer, original.byteOffset, original.length);
  let ihdr, rowBytes, height, orientation = 1, hasExif = false, ending = false, dataClosed = false;
  const compressed = [];
  for (let offset = 8; offset < original.length;) {
    if (original.length - offset < 12 || ending) throw new ImageInputError('invalid_data');
    const length = header.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > original.length) throw new ImageInputError('invalid_data');
    const type = String.fromCharCode(...original.subarray(offset + 4, offset + 8));
    const data = original.subarray(offset + 8, end);
    if (!/^[A-Za-z]{4}$/.test(type) || crc(original.subarray(offset + 4, end)) !== header.getUint32(end)) throw new ImageInputError('invalid_data');
    if (!ihdr && type !== 'IHDR') throw new ImageInputError('invalid_data');
    if (type !== 'IDAT' && compressed.length) dataClosed = true;
    if (type === 'IHDR') {
      if (ihdr || length !== 13) throw new ImageInputError('invalid_data');
      const width = header.getUint32(offset + 8);
      height = header.getUint32(offset + 12);
      if (!width || !height) throw new ImageInputError('invalid_data');
      if (width > dimensionLimit || height > dimensionLimit) throw new ImageInputError('png_dimensions');
      if (data[8] !== 8 || ![2, 6].includes(data[9]) || data[10] || data[11] || data[12]) {
        throw new ImageInputError('png_variant');
      }
      rowBytes = width * (data[9] === 6 ? 4 : 3) + 1;
      ihdr = data;
    } else if (type === 'IDAT') {
      if (dataClosed) throw new ImageInputError('invalid_data');
      compressed.push(data);
    } else if (type === 'eXIf' && !hasExif) {
      orientation = exifOrientation(data);
      hasExif = true;
    } else if (type === 'IEND') {
      if (length || !compressed.length) throw new ImageInputError('invalid_data');
      ending = true;
    } else if (type === 'tRNS' || type === 'acTL' || /^[A-Z]/.test(type)) {
      throw new ImageInputError('png_variant');
    }
    offset = end + 4;
  }
  if (!ending) throw new ImageInputError('invalid_data');
  const rasterLimit = rowBytes * height;
  let raster;
  try {
    raster = await limitedBytes(new Blob(compressed).stream().pipeThrough(new DecompressionStream('deflate')), rasterLimit);
  } catch (error) {
    if (error instanceof ImageSizeError) throw new ImageInputError('invalid_data');
    throw error;
  }
  if (raster.length !== rasterLimit) throw new ImageInputError('invalid_data');
  for (let row = 0; row < height; row++) {
    if (raster[row * rowBytes] > 4) throw new ImageInputError('invalid_data');
  }
  if (orientation === 1 && !crop) {
    try { return await encodeRaster(ihdr,raster); }
    catch (error) { if (!(error instanceof ImageSizeError)) throw error; }
  }

  const channels = ihdr[9] === 6 ? 4 : 3;
  unfilterRows(raster,rowBytes,channels);
  const width = (rowBytes - 1) / channels;
  return encodePixelPreview(raster,width,height,channels,orientation,rowBytes,1,crop);
}

async function encodeRaster(ihdr,raster) {
  const stream = new Blob([raster]).stream().pipeThrough(new CompressionStream('deflate'));
  const data = await limitedBytes(stream,maxPreviewBytes - 57);
  return join([signature,chunk('IHDR',ihdr),chunk('IDAT',data),chunk('IEND',new Uint8Array())]);
}

function paeth(left,above,corner) {
  const base = left + above - corner;
  const a = Math.abs(base - left), b = Math.abs(base - above), c = Math.abs(base - corner);
  return a <= b && a <= c ? left : b <= c ? above : corner;
}

function unfilterRows(raster,stride,channels) {
  for (let row = 0; row < raster.length; row += stride) {
    const filter = raster[row];
    if (!filter) continue;
    for (let x = 1; x < stride; x++) {
      const index = row + x;
      const left = x > channels ? raster[index - channels] : 0;
      const above = row ? raster[index - stride] : 0;
      const corner = row && x > channels ? raster[index - stride - channels] : 0;
      let predictor;
      switch (filter) {
        case 1: predictor = left; break;
        case 2: predictor = above; break;
        case 3: predictor = (left + above) >>> 1; break;
        default: predictor = paeth(left,above,corner);
      }
      raster[index] += predictor;
    }
  }
}

export function encodePixelPreview(pixels,width,height,channels,orientation,stride=width*channels,offset=0,crop) {
  const swapped = orientation >= 5;
  const flipX = [2,3,7,8].includes(orientation);
  const flipY = [3,4,6,7].includes(orientation);
  const orientedWidth = swapped ? height : width, orientedHeight = swapped ? width : height;
  const scale = Math.min(1,previewSide / Math.max(width,height));
  const outWidth = crop ? 384 : Math.max(1,Math.floor(orientedWidth * scale));
  const outHeight = crop ? 432 : Math.max(1,Math.floor(orientedHeight * scale));
  const boxWidth = crop ? Math.min(orientedWidth,orientedHeight * outWidth / outHeight) / crop.zoom : orientedWidth;
  const boxHeight = crop ? boxWidth * outHeight / outWidth : orientedHeight;
  const left = crop ? (orientedWidth-boxWidth) * (1-crop.x) / 2 : 0;
  const top = crop ? (orientedHeight-boxHeight) * (1-crop.y) / 2 : 0;
  const outStride = outWidth * channels + 1;
  const raster = new Uint8Array(outStride * outHeight);
  for (let y = 0; y < outHeight; y++) {
    const oy = Math.floor(top + (y + 0.5) * boxHeight / outHeight);
    for (let x = 0; x < outWidth; x++) {
      const ox = Math.floor(left + (x + 0.5) * boxWidth / outWidth);
      let sx = swapped ? oy : ox, sy = swapped ? ox : oy;
      if (flipX) sx = width - 1 - sx;
      if (flipY) sy = height - 1 - sy;
      const source = sy * stride + sx * channels + offset;
      const target = y * outStride + x * channels + 1;
      for (let channel = 0; channel < channels; channel++) raster[target + channel] = pixels[source + channel];
    }
  }
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0,outWidth);
  header.setUint32(4,outHeight);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  return encodeRaster(ihdr,raster);
}
