import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {uploadPhotoPlan} from '../../../react-preview/service/photo-upload.mjs';

const [build,sample]=process.argv.slice(2);
const input=readFileSync(sample);
assert.throws(()=>uploadPhotoPlan(input.subarray(0,Math.floor(input.length/2))));
assert.throws(()=>uploadPhotoPlan(new Uint8Array(16_000_001)));
assert.equal(uploadPhotoPlan(input).kind,'heic');

const base=resolve(build);
const {default:initialize}=await import(pathToFileURL(resolve(base,'decoder.mjs')));
const started=performance.now();
const decoder=await initialize({wasmBinary:readFileSync(resolve(base,'decoder.wasm'))});
const pointer=decoder._malloc(input.length);
assert(pointer);
let output;
try{
  decoder.HEAPU8.set(input,pointer);
  output=decoder._heic_decode(pointer,input.length);
  const heap=decoder.HEAPU8;
  assert(output>0&&output+36<=heap.length);
  const header=new DataView(heap.buffer,output,36);
  const width=header.getInt32(0,true),height=header.getInt32(4,true);
  assert.deepEqual([width,height],[4032,3024]);
  const plane=header.getUint32(12,true),stride=header.getUint32(16,true);
  assert(plane>0&&stride>=4*width&&plane+stride*(height-1)+4*width<=heap.length);
  const rgba=createHash('sha256');
  for(let y=0;y<height;y++)rgba.update(heap.subarray(plane+y*stride,plane+y*stride+4*width));
  assert.equal(rgba.digest('hex'),'de017101cc42e107683aba1d5b8eab4e0dcede738d1d30128844826c6b82cc16');
  console.log(JSON.stringify({width,height,elapsedMs:Math.round(performance.now()-started),
    linearBytes:heap.byteLength,peakRssKiB:process.resourceUsage().maxRSS}));
}finally{
  if(output)decoder._heic_result_free(output);
  decoder._free(pointer);
}
