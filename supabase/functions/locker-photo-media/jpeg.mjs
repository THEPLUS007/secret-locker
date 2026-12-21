import {exifOrientation} from './exif.mjs';
import {encodePixelPreview} from './png.mjs';

const maxJpegSide = 8192;
const maxJpegPixels = 13_000_000;
const exifSignature = [69,120,105,102,0,0];

export function isJpeg(bytes) {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export async function previewJpeg(original,decode) {
  if (!isJpeg(original) || original.at(-2) !== 0xff || original.at(-1) !== 0xd9) {
    throw new Error('invalid JPEG boundaries');
  }
  const view = new DataView(original.buffer,original.byteOffset,original.byteLength);
  let width = 0, height = 0, orientation = 1, hasExif = false, hasScan = false;
  // Check the first scan and declared dimensions before invoking the decoder.
  // The decoder independently bounds subsequent allocations and parses scans.
  for (let offset = 2; offset < original.length;) {
    if (original[offset++] !== 0xff) throw new Error('invalid JPEG marker');
    while (original[offset] === 0xff) offset++;
    const marker = original[offset++];
    if (marker === 0xda) { hasScan = true; break; }
    if (offset + 2 > original.length) throw new Error('truncated JPEG segment');
    const length = view.getUint16(offset);
    const end = offset + length;
    if (length < 2 || end > original.length) throw new Error('invalid JPEG segment');
    const data = offset + 2;
    if ([0xc0,0xc1,0xc2].includes(marker)) {
      if (width || length < 8 || original[data] !== 8) throw new Error('invalid JPEG frame');
      height = view.getUint16(data + 1);
      width = view.getUint16(data + 3);
      const components = original[data + 5];
      if (!width || !height || width > maxJpegSide || height > maxJpegSide ||
          width * height > maxJpegPixels || ![1,3].includes(components) ||
          length !== 8 + components * 3) throw new Error('unsupported JPEG frame');
    } else if (marker === 0xe1 && !hasExif && length >= 8 &&
               exifSignature.every((byte,index)=>original[data + index] === byte)) {
      orientation = exifOrientation(original.subarray(data + 6,end));
      hasExif = true;
    }
    offset = end;
  }
  if (!hasScan || !width || !height) throw new Error('missing JPEG frame');
  const pixels = await decode(original,width,height);
  return encodePixelPreview(pixels.data,pixels.width,pixels.height,4,orientation);
}
