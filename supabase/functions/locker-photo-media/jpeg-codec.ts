import {
  ImageMagick, initializeImageMagick, MagickFormat, MagickReadSettings, ResourceLimits,
} from 'npm:@imagemagick/magick-wasm@0.0.47';

// Load the pinned npm asset before serving uploads, without fetching a CDN.
const asset = import.meta.resolve('npm:@imagemagick/magick-wasm@0.0.47/magick.wasm');
await initializeImageMagick(await Deno.readFile(new URL(asset)));

ResourceLimits.width = ResourceLimits.height = 8192n;
ResourceLimits.memory = ResourceLimits.maxMemoryRequest = 64n * 1024n * 1024n;
ResourceLimits.disk = 0n;
ResourceLimits.listLength = 2n;

export function decodeAlbumJpeg(bytes: Uint8Array, width: number, height: number) {
  const scale = Math.min(1,480 / Math.max(width,height));
  const settings = new MagickReadSettings({format:MagickFormat.Jpeg,syncImageWithExifProfile:false});
  // Ask the JPEG decoder to shrink before allocating the full pixel raster.
  settings.setDefine(MagickFormat.Jpeg,'size',`${Math.max(1,Math.ceil(width * scale))}x${Math.max(1,Math.ceil(height * scale))}`);
  return ImageMagick.read(bytes,settings,image=>{
    const {width:decodedWidth,height:decodedHeight} = image;
    if (!decodedWidth || !decodedHeight || decodedWidth > width || decodedHeight > height ||
        Math.max(decodedWidth,decodedHeight) > 2048) throw new Error('invalid JPEG raster');
    const data = image.getPixels(pixels=>pixels.toByteArray(0,0,decodedWidth,decodedHeight,'RGBA'));
    if (!data || data.length !== decodedWidth * decodedHeight * 4) throw new Error('invalid JPEG pixels');
    return {data,width:decodedWidth,height:decodedHeight};
  });
}
