// deno test --allow-read supabase/functions/locker-photo-media/jpeg.test.mjs
import jpeg from 'npm:jpeg-js@0.4.4';
import {strict as assert} from 'node:assert';
import {randomBytes} from 'node:crypto';
import {crc32,deflateSync,inflateSync} from 'node:zlib';
import {previewJpeg} from './jpeg.mjs';
import {decodeAlbumJpeg} from './jpeg-codec.ts';
import {maxPhotoBytes,previewPng} from './png.mjs';
import {photoHandler} from './handler.mjs';

const signature=Buffer.of(137,80,78,71,13,10,26,10);
const tiff=Buffer.from('49492a0008000000010012010300010000000600000000000000','hex');
const location=Buffer.from('synthetic GPS metadata');
const image=jpeg.encode({width:2,height:1,data:Buffer.of(220,0,0,255,0,90,220,255)},90).data;
function jpegWithExif() {
  const payload=Buffer.concat([Buffer.from('Exif\0\0'),tiff,location]);
  const header=Buffer.of(0xff,0xe1,0,payload.length+2);
  return Buffer.concat([image.subarray(0,2),header,payload,image.subarray(2)]);
}
function chunk(kind,data) {
  const tag=Buffer.concat([Buffer.from(kind),data]), size=Buffer.alloc(4), crc=Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(tag));
  return Buffer.concat([size,tag,crc]);
}
function png(width,height,raster,ancillary=[]) {
  const ihdr=Buffer.of(0,0,0,0,0,0,0,0,8,2,0,0,0);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height,4);
  return Buffer.concat([signature,chunk('IHDR',ihdr),...ancillary,chunk('IDAT',deflateSync(raster)),chunk('IEND',Buffer.alloc(0))]);
}
function parts(bytes) {
  const result={};
  for(let i=8;i<bytes.length;){
    const length=bytes.readUInt32BE(i);
    result[bytes.toString('ascii',i+4,i+8)]=bytes.subarray(i+8,i+8+length);
    i+=length+12;
  }
  return result;
}
function dimensions(ihdr) {
  return [ihdr.readUInt32BE(),ihdr.readUInt32BE(4)];
}

Deno.test('JPEG EXIF orientation is applied to pixels and metadata is absent from PNG',async ()=>{
  const original=jpegWithExif();
  const decoded=decodeAlbumJpeg(image,2,1).data;
  const result=parts(Buffer.from(await previewJpeg(original,decodeAlbumJpeg)));
  assert.deepEqual(Object.keys(result),['IHDR','IDAT','IEND']);
  assert.deepEqual(dimensions(result.IHDR),[1,2]);
  assert.deepEqual(inflateSync(result.IDAT),Buffer.of(0,...decoded.subarray(0,4),0,...decoded.subarray(4,8)));
});

Deno.test('PNG EXIF orientation works with filtered rows; large PNG output is reduced under 1 MiB',async ()=>{
  const rotated=parts(Buffer.from(await previewPng(png(2,1,Buffer.of(1,9,8,7,3,4,5),[chunk('eXIf',tiff)]))));
  assert.deepEqual(dimensions(rotated.IHDR),[1,2]);
  assert.deepEqual(inflateSync(rotated.IDAT),Buffer.of(0,9,8,7,0,12,12,12));
  const stride=800*3+1, raster=randomBytes(800*stride);
  for(let i=0;i<raster.length;i+=stride)raster[i]=0;
  const original=png(800,800,raster);
  assert(original.length>1024*1024);
  const clean=Buffer.from(await previewPng(original));
  assert(clean.length<=1024*1024);
  assert.deepEqual(dimensions(parts(clean).IHDR),[480,480]);
});

Deno.test('upload uses byte format, allows exactly 5 MB and refuses over-limit streams before storage',async ()=>{
  const locker='20000000-0000-4000-8000-000000000001', author='10000000-0000-4000-8000-000000000001';
  const params={'x-locker-id':locker,'x-request-id':locker,authorization:'Bearer synthetic'};
  let stores=0;
  const handle=photoHandler({url:'https://example.invalid',publicKey:'synthetic',serviceKey:'synthetic-service',
    decodeJpeg:decodeAlbumJpeg,transport:async (url,options)=>{
      if(url.pathname.endsWith('upload_scope'))return Response.json({admitted:true,mediaVersion:2,authorId:author,periodId:locker});
      stores++;
      const data=await new Response(options.body).json();
      assert.equal(data.p_author_id,author);
      assert.equal(data.p_period_id,locker);
      assert(Buffer.from(data.p_preview.slice(2),'hex').subarray(0,8).equals(signature));
      return Response.json({id:locker,status:'approved'});
    }});
  const upload=(body,headers={})=>handle(new Request('http://127.0.0.1',{body,method:'POST',headers:{...params,...headers}}));
  const jpg=jpegWithExif();
  assert.equal((await upload(jpg,{'content-type':'image/png'})).status,200);
  assert.equal((await upload(jpg.subarray(0,-5))).status,422);
  const wide=Buffer.from(jpg), frame=wide.indexOf(Buffer.of(0xff,0xc0));
  assert(frame>0);
  wide.writeUInt16BE(8193,frame+7);
  assert.equal((await upload(wide)).status,422);
  const raster=Buffer.of(0,12,34,56);
  const padding=maxPhotoBytes-png(1,1,raster).length-12;
  const boundary=png(1,1,raster,[chunk('tEXt',Buffer.alloc(padding))]);
  assert.equal(boundary.length,5_000_000);
  assert.equal((await upload(boundary)).status,200);
  assert.equal((await upload(Buffer.concat([boundary,Buffer.of(0)]))).status,413);
  assert.equal((await upload(jpg,{'content-length':'5000001'})).status,413);
  assert.equal(stores,2);
});

Deno.test('JPEG door crop is pixel-only, oriented, and bounded at 8:9',async ()=>{
  const crop=Buffer.from(await previewJpeg(jpegWithExif(),decodeAlbumJpeg,{x:0,y:0,zoom:1}));
  const chunks=parts(crop);
  assert.deepEqual(Object.keys(chunks),['IHDR','IDAT','IEND']);
  assert.deepEqual(dimensions(chunks.IHDR),[384,432]);
  assert.ok(crop.length<=1048576);
  const pixels=inflateSync(chunks.IDAT);
  const decoded=decodeAlbumJpeg(image,2,1).data;
  assert.deepEqual(pixels.subarray(1,5),Buffer.from(decoded.subarray(0,4)));
  const bottom=(432-1)*(384*4+1)+1;
  assert.deepEqual(pixels.subarray(bottom,bottom+4),Buffer.from(decoded.subarray(4,8)));
});
