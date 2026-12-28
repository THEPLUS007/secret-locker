// Served only by explicit HEIC candidate packages and the local fixture.
import initialize from './decoder.mjs';
import {initializeHeicV3} from './heic-v3-loader.mjs';
import {wasmBinary} from './wasm-bytes.mjs';
import {inspectHeic} from './heic-header.mjs';

const heapLimit=128*1024*1024;
const pixelLimit=26_000_000;
function requireValid(valid){if(!valid)throw Error('invalid HEIC')}

self.onmessage=async ({data})=>{
  self.onmessage=null;
  let decoder,input,result,full,small,bitmap;
  try{
    requireValid(data instanceof ArrayBuffer&&data.byteLength>0&&data.byteLength<=16_000_000);
    const bytes=new Uint8Array(data);
    inspectHeic(bytes,pixelLimit);
    decoder=await initializeHeicV3(initialize,wasmBinary);
    input=decoder._malloc(bytes.length);
    requireValid(input>0&&input+bytes.length<=decoder.HEAPU8.length);
    decoder.HEAPU8.set(bytes,input);
    result=decoder._heic_decode(input,bytes.length);
    const heap=decoder.HEAPU8;
    requireValid(heap.length<=heapLimit&&result>0&&result+36<=heap.length);
    const header=new DataView(heap.buffer,result,36);
    const w=header.getInt32(0,true),h=header.getInt32(4,true),orientation=header.getInt32(8,true);
    const plane=header.getUint32(12,true),stride=header.getUint32(16,true);
    requireValid(w>0&&h>0&&w<=8192&&h<=8192&&w*h<=pixelLimit&&orientation>=1&&orientation<=8);
    requireValid(plane>0&&stride>=w*4&&plane+(h-1)*stride+w*4<=heap.length);
    full=new OffscreenCanvas(w,h);
    const source=full.getContext('2d',{colorSpace:'srgb'});
    const pixels=source.createImageData(w,h);
    for(let y=0;y<h;y++)pixels.data.set(heap.subarray(plane+y*stride,plane+y*stride+w*4),y*w*4);
    source.putImageData(pixels,0,0);
    const scale=Math.min(1,2048/Math.max(w,h));
    const x=Math.max(1,Math.round(w*scale)),y=Math.max(1,Math.round(h*scale));
    small=new OffscreenCanvas(orientation>=5?y:x,orientation>=5?x:y);
    const ctx=small.getContext('2d',{colorSpace:'srgb',alpha:false});
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,small.width,small.height);
    const transforms=[[1,0,0,1,0,0],[-1,0,0,1,x,0],[-1,0,0,-1,x,y],[1,0,0,-1,0,y],
      [0,1,1,0,0,0],[0,1,-1,0,y,0],[0,-1,-1,0,y,x],[0,-1,1,0,0,x]];
    ctx.setTransform(...transforms[orientation-1]);
    ctx.drawImage(full,0,0,x,y);
    bitmap=small.transferToImageBitmap();
    self.postMessage(bitmap,[bitmap]);
    bitmap=null;
  }catch{
    self.postMessage(null);
  }finally{
    bitmap?.close();
    if(result)decoder._heic_result_free(result);
    if(input)decoder._free(input);
    if(full)full.width=0;
    if(small)small.width=0;
  }
};
