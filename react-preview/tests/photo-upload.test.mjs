import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareUploadPhoto,uploadPhotoPlan} from '../service/photo-upload.mjs';

const n=(size,value)=>{const a=Buffer.alloc(size);a.writeUIntBE(value,0,size);return a};
const join=(...items)=>Buffer.concat(items.map(item=>Buffer.from(item)));
const box=(type,...parts)=>{const body=join(...parts);return join(n(4,8+body.length),type,body)};
const full=(type,version,...parts)=>box(type,[version,0,0,0],...parts);

// A single blue 64x64 HEVC still, generated with FFmpeg/libx265 (no user data).
const hvcc=Buffer.from('0101600000009000000000001ef000fcfdf8f800000f03a00001001840010c01ffff01600000030090000003000003001e959809a10001002842010101600000030090000003000003001ea020810596566924caf0168080000003008000000c84a2000100074401c172b42240','hex');
const image=Buffer.from('000000132801af1d80f7cf80fff890fa3b77879696bc7c','hex');
function heic({width=64,length=image.length,body=image,references=[],dataReferenceIndex=0}={}){
  const ftyp=box('ftyp','mif1',n(4,0),'mif1','heic');
  const meta=offset=>full('meta',0,
    full('hdlr',0,n(4,0),'pict',Buffer.alloc(13)),
    ...references,
    full('pitm',0,n(2,1)),
    full('iinf',0,n(2,1),full('infe',2,n(2,1),n(2,0),'hvc1','blue\0')),
    full('iloc',0,[0x44,0],n(2,1),n(2,1),n(2,dataReferenceIndex),n(2,1),n(4,offset),n(4,length)),
    box('iprp',box('ipco',full('ispe',0,n(4,width),n(4,64)),box('hvcC',hvcc)),
      full('ipma',0,n(4,1),n(2,1),[2,1,0x82])));
  return join(ftyp,meta(ftyp.length+meta(0).length+8),box('mdat',body));
}

test('HEIC still uses extent, declared geometry and coded dimensions before native decode',()=>{
  const bytes=heic();
  assert.deepEqual(uploadPhotoPlan(bytes),{kind:'heic',convert:true,end:bytes.length,strip:[]});
  assert.throws(()=>uploadPhotoPlan(heic({width:96})),/HEIC/);
  assert.throws(()=>uploadPhotoPlan(heic({width:9000})),/HEIC/);
  assert.throws(()=>uploadPhotoPlan(heic({length:image.length+1})),/HEIC/);
  assert.throws(()=>uploadPhotoPlan(heic().subarray(0,-1)),/HEIC/);
  assert.throws(()=>uploadPhotoPlan(heic({length:2*image.length,body:join(image,image)})),/HEIC/);
});

const localUrl=box('url ',[0,0,0,1]);
const dref=(...entries)=>full('dref',0,n(4,entries.length),...entries);
const localReferences=box('dinf',dref(localUrl));

test('HEIC accepts an optional self-contained data reference with iloc index zero',()=>{
  const bytes=heic({references:[localReferences]});
  assert.deepEqual(uploadPhotoPlan(bytes),{kind:'heic',convert:true,end:bytes.length,strip:[]});
  assert.throws(()=>uploadPhotoPlan(heic({references:[localReferences],dataReferenceIndex:1})),/HEIC/);
});

test('HEIC rejects external, ambiguous, or malformed data references',()=>{
  const samples=[
    ['external URL',box('dinf',dref(full('url ',0,'https://example.invalid/photo')))],
    ['unflagged empty URL',box('dinf',dref(full('url ',0)))],
    ['payload on local URL',box('dinf',dref(box('url ',[0,0,0,1],[0])))],
    ['unknown entry',box('dinf',dref(full('urn ',0)))],
    ['repeated entries',box('dinf',dref(localUrl,localUrl))],
    ['unknown sibling',box('dinf',dref(localUrl),box('free'))],
    ['repeated dref',box('dinf',dref(localUrl),dref(localUrl))],
    ['no dref',box('dinf')],
    ['incorrect entry count',box('dinf',full('dref',0,n(4,2),localUrl))],
    ['wrong dref version',box('dinf',full('dref',1,n(4,1),localUrl))],
    ['wrong dref flags',box('dinf',box('dref',[0,0,0,1],n(4,1),localUrl))],
    ['wrong URL version',box('dinf',dref(box('url ',[1,0,0,1])))],
    ['bad size',box('dinf',dref(join(n(4,13),'url ',[0,0,0,1])))],
    ['truncated FullBox',box('dinf',dref(box('url ',[0,0,0])))],
  ];
  for(const [label,reference] of samples){
    assert.throws(()=>uploadPhotoPlan(heic({references:[reference]})),/HEIC/,label);
  }
  assert.throws(()=>uploadPhotoPlan(heic({references:[localReferences,localReferences]})),/HEIC/);
});

test('one preparation at a time and cancellation holds its slot until the operation finishes',async()=>{
  let release;
  const queued=new Promise(resolve=>{release=resolve});
  const loop=new AbortController();
  const first=prepareUploadPhoto({size:1,arrayBuffer:()=>queued},{signal:loop.signal});
  loop.abort();
  const second=new File([new Uint8Array([0])],'empty.jpg');
  await assert.rejects(prepareUploadPhoto(second),/한 번에 한 장/);
  release(new ArrayBuffer(1));
  await assert.rejects(first,{name:'AbortError'});
  await assert.rejects(prepareUploadPhoto(second),/지원되는 JPG/);
  await assert.rejects(prepareUploadPhoto({size:16_000_001}),/16 MB/);
});
