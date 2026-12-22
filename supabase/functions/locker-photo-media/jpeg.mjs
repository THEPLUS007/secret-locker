import {exifOrientation} from './exif.mjs';
import {encodePixelPreview, ImageInputError} from './png.mjs';

const maxJpegSide = 8192;
const maxJpegPixels = 13_000_000;
const exifSignature = [69,120,105,102,0,0];

export function isJpeg(bytes) {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export async function previewJpeg(original,decode,crop) {
  if (!isJpeg(original) || original.at(-2) !== 0xff || original.at(-1) !== 0xd9) {
    throw new ImageInputError('invalid_data');
  }
  const view = new DataView(original.buffer,original.byteOffset,original.byteLength);
  let width = 0, height = 0, orientation = 1, hasExif = false, hasScan = false, unsupportedFrame = false;
  // Check the first scan and declared dimensions before invoking the decoder.
  // The decoder independently bounds subsequent allocations and parses scans.
  for (let offset = 2; offset < original.length;) {
    if (original[offset++] !== 0xff) throw new ImageInputError('invalid_data');
    while (original[offset] === 0xff) offset++;
    const marker = original[offset++];
    if (marker === 0xda) { hasScan = true; break; }
    if (offset + 2 > original.length) throw new ImageInputError('invalid_data');
    const length = view.getUint16(offset);
    const end = offset + length;
    if (length < 2 || end > original.length) throw new ImageInputError('invalid_data');
    const data = offset + 2;
    if ([0xc0,0xc1,0xc2].includes(marker)) {
      if (width || length < 8) throw new ImageInputError('invalid_data');
      if (original[data] !== 8) throw new ImageInputError('jpeg_variant');
      height = view.getUint16(data + 1);
      width = view.getUint16(data + 3);
      const components = original[data + 5];
      if (!width || !height || length !== 8 + components * 3) throw new ImageInputError('invalid_data');
      if (width > maxJpegSide || height > maxJpegSide) throw new ImageInputError('jpeg_dimensions');
      if (width * height > maxJpegPixels) throw new ImageInputError('jpeg_pixels');
      if (![1,3].includes(components)) throw new ImageInputError('jpeg_variant');
    } else if (marker === 0xe1 && !hasExif && length >= 8 &&
               exifSignature.every((byte,index)=>original[data + index] === byte)) {
      orientation = exifOrientation(original.subarray(data + 6,end));
      hasExif = true;
    }
    if ([0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) unsupportedFrame = true;
    offset = end;
  }
  if (!hasScan || !width || !height) {
    throw new ImageInputError(unsupportedFrame ? 'jpeg_variant' : 'invalid_data');
  }
  const pixels = await decode(original,width,height);
  return encodePixelPreview(pixels.data,pixels.width,pixels.height,4,orientation,undefined,undefined,crop);
}
