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
  assert.equal((await upload(Buffer.concat([jpg,Buffer.alloc(1)]))).status,200);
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
  assert.equal(stores,3);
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


Deno.test('bounded NUL padding after JPEG EOI produces the same sanitized image',async ()=>{
  const original=jpegWithExif();
  const expected=await previewJpeg(original,decodeAlbumJpeg);
  for(const padding of [1,16]){
    assert.deepEqual(await previewJpeg(Buffer.concat([original,Buffer.alloc(padding)]),decodeAlbumJpeg),expected);
  }
  for(const invalid of [
    Buffer.concat([original,Buffer.alloc(17)]),
    Buffer.concat([original,Buffer.of(1,0)]),
    Buffer.concat([original.subarray(0,-2),Buffer.alloc(1)]),
  ]){
    await assert.rejects(previewJpeg(invalid,decodeAlbumJpeg),error=>error.reason==='invalid_data');
  }
});

// Synthetic record values. This fixture deliberately reproduces the observed
// directory and lengths without capturing metadata from any photograph.
function samsungTail() {
  const records=[
    [0x0a01,'Image_UTC_Data','1111111111111'],
    [0x0aa1,'MCC_Data','111'],
    [0x0d21,'Camera_Scene_Info','AB'],
    [0x0cc1,'Color_Display_P3','ABC'],
    [0x0cd2,'Photo_HDR_Info','A'],
    [0x0c61,'Camera_Capture_Mode_Info','A'],
  ];
  const directory=164;
  const tail=Buffer.alloc(256);
  tail.write('SEFH',directory);
  tail.writeUInt32LE(107,directory+4);
  tail.writeUInt32LE(records.length,directory+8);
  let start=0;
  for(const [i,[type,name,data]] of records.entries()){
    const size=8+name.length+data.length;
    const entry=directory+12+12*i;
    tail.writeUInt16LE(type,start+2);
    tail.writeUInt32LE(name.length,start+4);
    tail.write(name,start+8);
    tail.write(data,start+8+name.length);
    tail.writeUInt16LE(type,entry+2);
    tail.writeUInt32LE(directory-start,entry+4);
    tail.writeUInt32LE(size,entry+8);
    start+=size;
  }
  assert.equal(start,directory);
  tail.writeUInt32LE(84,248);
  tail.write('SEFT',252);
  return tail;
}

function jpegWithExactSize(original,size) {
  const segments=[original.subarray(0,2)];
  let remaining=size-original.length;
  while(remaining){
    let chunkSize=Math.min(remaining,65537);
    if(remaining>chunkSize&&remaining-chunkSize<4)chunkSize-=4;
    assert(chunkSize>=4);
    const comment=Buffer.alloc(chunkSize);
    comment.writeUInt16BE(0xfffe,0);
    comment.writeUInt16BE(chunkSize-2,2);
    segments.push(comment);
    remaining-=chunkSize;
  }
  return Buffer.concat([...segments,original.subarray(2)]);
}

Deno.test('Samsung still-photo SEF is stripped before decode and produces an identical metadata-free preview',async ()=>{
  const original=jpegWithExif();
  const input=Buffer.concat([original,samsungTail()]);
  const result=Buffer.from(await previewJpeg(input,(bytes,width,height)=>{
    assert.deepEqual(bytes,original);
    return decodeAlbumJpeg(bytes,width,height);
  }));
  assert.deepEqual(result,Buffer.from(await previewJpeg(original,decodeAlbumJpeg)));
  assert.deepEqual(Object.keys(parts(result)),['IHDR','IDAT','IEND']);
  assert.deepEqual(dimensions(parts(result).IHDR),[1,2]);
});

Deno.test('nonconforming Samsung tails and misplaced JPEG boundaries never reach the decoder',async ()=>{
  const jpeg=jpegWithExif();
  const invalidTails=[
    ['footer length',t=>t.writeUInt32LE(85,248)],
    ['header tag',t=>t.write('XXXX',164)],
    ['version',t=>t.writeUInt32LE(108,168)],
    ['entry count',t=>t.writeUInt32LE(0xffffffff,172)],
    ['reserved flags',t=>t.writeUInt16LE(1,176)],
    ['overlapping offset',t=>t.writeUInt32LE(164,192)],
    ['outside offset',t=>t.writeUInt32LE(0xffffffff,180)],
    ['invalid record length',t=>t.writeUInt32LE(165,184)],
    ['record name',t=>t.write('Other',8)],
    ['embedded image type',t=>t.writeUInt16LE(0x0001,178)],
    ['nested marker',t=>t.writeUInt16BE(0xffd8,108)],
    ['timestamp value',t=>t.write('X',23)],
  ];
  const refuse=async (name,bytes)=>assert.rejects(previewJpeg(bytes,()=>{
    assert.fail('unexpected decode for '+name);
  }),error=>error.reason==='invalid_data',name);
  for(const [name,change] of invalidTails){
    const tail=samsungTail();
    change(tail);
    await refuse(name,Buffer.concat([jpeg,tail]));
  }
  const tail=samsungTail();
  await refuse('missing EOI',Buffer.concat([jpeg.subarray(0,-2),tail]));
  await refuse('EOI before a second apparent boundary',Buffer.concat([jpeg,Buffer.of(7,0xff,0xd9),tail]));
  await refuse('extra data before directory',Buffer.concat([jpeg,Buffer.alloc(1024,65),tail]));
  await refuse('ordinary suffix with an apparent EOI',Buffer.concat([jpeg,Buffer.of(7,0xff,0xd9)]));
});

Deno.test('5 MB includes the whole Samsung trailer, and storage never receives the trailer',async ()=>{
  const locker='20000000-0000-4000-8000-000000000001';
  const tail=samsungTail();
  const jpeg=jpegWithExactSize(jpegWithExif(),maxPhotoBytes-tail.length);
  const boundary=Buffer.concat([jpeg,tail]);
  let stored=0;
  const serve=photoHandler({url:'https://example.invalid',publicKey:'synthetic',serviceKey:'synthetic-server',
    decodeJpeg:decodeAlbumJpeg,transport:async(url,options)=>{
      if(url.pathname.endsWith('_scope')) return Response.json({admitted:true,mediaVersion:2,authorId:locker,periodId:locker});
      const body=await new Response(options.body).json();
      assert.deepEqual(Buffer.from(body.p_original.slice(2),'hex'),jpeg);
      assert.deepEqual(Object.keys(parts(Buffer.from(body.p_preview.slice(2),'hex'))),['IHDR','IDAT','IEND']);
      stored++;
      return Response.json({id:locker,status:'approved'});
    }});
  const upload=body=>serve(new Request('http://127.0.0.1/',{method:'POST',body,headers:{
    authorization:'Bearer synthetic','x-locker-id':locker,'x-request-id':locker,
  }}));
  assert.equal(boundary.length,5_000_000);
  assert.equal((await upload(boundary)).status,200);
  assert.equal((await upload(Buffer.concat([boundary,Buffer.of(0)]))).status,413);
  assert.equal(stored,1);
});

// Synthetic 2×1 baseline grayscale gain map.
const syntheticGainMap=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/wAALCAABAAIBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AOl8P/8AIA0//r1i/wDQBX//2Q==','base64');

function app(marker,data){
  const header=Buffer.of(0xff,marker,0,0);
  header.writeUInt16BE(data.length+2,2);
  return Buffer.concat([header,data]);
}

function gainMapAttribute(){
  const data=Buffer.alloc(30);
  data.write('MPF\0II');
  data.writeUInt16LE(42,6);
  data.writeUInt32LE(8,8);
  data.writeUInt16LE(1,12);
  data.writeUInt16LE(0xb000,14);
  data.writeUInt16LE(7,16);
  data.writeUInt32LE(4,18);
  data.write('0100',22);
  return data;
}

function gainMapWithAttributes(...attributes){
  return Buffer.concat([syntheticGainMap.subarray(0,2),
    ...attributes.map(data=>app(0xe2,data)),syntheticGainMap.subarray(2)]);
}

function ultraHdr(primary=jpegWithExif(), gainMap=syntheticGainMap, modify=()=>{}){
  const iso=app(0xe2,Buffer.from('urn:iso:std:iso:ts:21496:-1\0\0\0\0\0'));
  const xmp=app(0xe1,Buffer.from(
    'http://ns.adobe.com/xap/1.0/\0<rdf:Description '+
    'xmlns:Container="http://ns.google.com/photos/1.0/container/" '+
    'xmlns:Item="http://ns.google.com/photos/1.0/container/item/" '+
    'xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0">'+
    '<Container:Directory><rdf:Seq><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/>'+
    '<Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="'+gainMap.length+
    '"/></rdf:Seq></Container:Directory></rdf:Description>',
  ));
  const mpfOffset=2+xmp.length+iso.length;
  const tiffBase=mpfOffset+8;
  const primaryEnd=primary.length+xmp.length+iso.length+90;
  const mpf=Buffer.alloc(86);
  mpf.write('MPF\0II',0,'ascii');
  const u16=(value,offset)=>mpf.writeUInt16LE(value,4+offset);
  const u32=(value,offset)=>mpf.writeUInt32LE(value,4+offset);
  u16(42,2);u32(8,4);u16(3,8);
  u16(0xb000,10);u16(7,12);u32(4,14);mpf.write('0100',4+18);
  u16(0xb001,22);u16(4,24);u32(1,26);u32(2,30);
  u16(0xb002,34);u16(7,36);u32(32,38);u32(50,42);
  u32(0x030000,50);u32(primaryEnd,54);
  u32(gainMap.length,70);u32(primaryEnd-tiffBase,74);
  modify({u16,u32,xmp,iso,mpf});
  const base=Buffer.concat([primary.subarray(0,2),xmp,iso,app(0xe2,mpf),primary.subarray(2)]);
  assert.equal(base.length,primaryEnd);
  return {base,input:Buffer.concat([base,gainMap,samsungTail()])};
}

Deno.test('Samsung Ultra HDR sends only the declared primary JPEG to the decoder',async ()=>{
  const {input,base}=ultraHdr();
  const result=await previewJpeg(input,(bytes,width,height)=>{
    assert.deepEqual(bytes,base);
    return decodeAlbumJpeg(bytes,width,height);
  });
  assert.deepEqual(result,await previewJpeg(jpegWithExif(),decodeAlbumJpeg));
  assert.deepEqual(Object.keys(parts(Buffer.from(result))),['IHDR','IDAT','IEND']);
});

Deno.test('Samsung gain map allows exactly one version-only MP Attribute IFD',async ()=>{
  const metadata=gainMapAttribute();
  const {input,base}=ultraHdr(undefined,gainMapWithAttributes(metadata));
  await previewJpeg(input,(bytes,width,height)=>{
    assert.deepEqual(bytes,base);
    return decodeAlbumJpeg(bytes,width,height);
  });
  const mutations=[
    data=>data.write('MM',4),
    data=>data.writeUInt16LE(43,6),
    data=>data.writeUInt32LE(10,8),
    data=>data.writeUInt16LE(2,12),
    data=>data.writeUInt16LE(0xb002,14),
    data=>data.writeUInt16LE(4,16),
    data=>data.writeUInt32LE(32,18),
    data=>data.write('0200',22),
    data=>data.writeUInt32LE(8,26),
  ];
  const invalid=[gainMapWithAttributes(metadata,metadata),
    gainMapWithAttributes(metadata.subarray(0,-1)),
    gainMapWithAttributes(Buffer.concat([metadata,Buffer.of(0)])),
  ];
  for(const change of mutations){
    const data=gainMapAttribute();
    change(data);
    invalid.push(gainMapWithAttributes(data));
  }
  for(const gainMap of invalid){
    await assert.rejects(previewJpeg(ultraHdr(undefined,gainMap).input,()=>assert.fail('unexpected decode')),
      error=>error.reason==='invalid_data');
  }
});

Deno.test('gain map requires matching MPF and HDR metadata and exactly two bounded images',async ()=>{
  const base=ultraHdr();
  const cases=[
    ultraHdr(undefined,undefined,({u32})=>u32(3,30)).input,
    ultraHdr(undefined,undefined,({u32})=>u32(3,42)).input,
    ultraHdr(undefined,undefined,({u16})=>u16(4,36)).input,
    ultraHdr(undefined,undefined,({u32})=>u32(0xffffffff,74)).input,
    ultraHdr(undefined,undefined,({u32})=>u32(1,70)).input,
    ultraHdr(undefined,undefined,({u32})=>u32(1,54)).input,
    ultraHdr(undefined,undefined,({u32})=>u32(1,46)).input,
    ultraHdr(undefined,undefined,({u32})=>u32(1,78)).input,
    ultraHdr(undefined,undefined,({xmp})=>xmp.fill(0)).input,
    ultraHdr(undefined,undefined,({iso})=>iso.fill(0)).input,
    ultraHdr(undefined,image).input,
    ultraHdr(undefined,syntheticGainMap.subarray(0,-2)).input,
    ultraHdr(undefined,Buffer.concat([syntheticGainMap,syntheticGainMap])).input,
    Buffer.concat([base.base,syntheticGainMap,Buffer.of(1),samsungTail()]),
    Buffer.concat([jpegWithExif(),syntheticGainMap,samsungTail()]),
  ];
  const oversized=Buffer.from(syntheticGainMap);
  oversized.writeUInt16BE(2049,oversized.indexOf(Buffer.of(0xff,0xc0))+7);
  cases.push(ultraHdr(undefined,oversized).input);
  for(const invalid of cases){
    await assert.rejects(previewJpeg(invalid,()=>assert.fail('unexpected decode')),
      error=>error.reason==='invalid_data');
  }
});

Deno.test('Ultra HDR upload counts all bytes but stores only the primary stream',async ()=>{
  const locker='20000000-0000-4000-8000-000000000001';
  const gainMap=gainMapWithAttributes(gainMapAttribute());
  const size=maxPhotoBytes-ultraHdr(undefined,gainMap).input.length+jpegWithExif().length;
  const fixture=ultraHdr(jpegWithExactSize(jpegWithExif(),size),gainMap);
  assert.equal(fixture.input.length,5_000_000);
  let stored=0;
  const serve=photoHandler({url:'https://example.invalid',publicKey:'synthetic',serviceKey:'synthetic-server',
    decodeJpeg:decodeAlbumJpeg,transport:async(url,options)=>{
      if(url.pathname.endsWith('_scope'))return Response.json({admitted:true,mediaVersion:2,authorId:locker,periodId:locker});
      const body=await new Response(options.body).json();
      assert.deepEqual(Buffer.from(body.p_original.slice(2),'hex'),fixture.base);
      assert.deepEqual(Object.keys(parts(Buffer.from(body.p_preview.slice(2),'hex'))),['IHDR','IDAT','IEND']);
      stored++;
      return Response.json({id:locker,status:'approved'});
    }});
  const upload=body=>serve(new Request('http://127.0.0.1/',{method:'POST',body,headers:{
    authorization:'Bearer synthetic','x-locker-id':locker,'x-request-id':locker,
  }}));
  assert.equal((await upload(fixture.input)).status,200);
  assert.equal((await upload(Buffer.concat([fixture.input,Buffer.of(0)]))).status,413);
  assert.equal(stored,1);
});
