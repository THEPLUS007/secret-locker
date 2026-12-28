import assert from 'node:assert/strict';
import test from 'node:test';
import {displayPhotoName,prepareUploadPhoto,uploadPhotoPlan} from '../service/photo-upload.mjs';

const n=(size,value)=>{const a=Buffer.alloc(size);a.writeUIntBE(value,0,size);return a};
const join=(...items)=>Buffer.concat(items.map(item=>Buffer.from(item)));
const box=(type,...parts)=>{const body=join(...parts);return join(n(4,8+body.length),type,body)};
const full=(type,version,...parts)=>box(type,[version,0,0,0],...parts);

// A single blue 64x64 HEVC still, generated with FFmpeg/libx265 (no user data).
const hvcc=Buffer.from('0101600000009000000000001ef000fcfdf8f800000f03a00001001840010c01ffff01600000030090000003000003001e959809a10001002842010101600000030090000003000003001ea020810596566924caf0168080000003008000000c84a2000100074401c172b42240','hex');
const image=Buffer.from('000000132801af1d80f7cf80fff890fa3b77879696bc7c','hex');
function heic({width=64,length=image.length,body=image,references=[],dataReferenceIndex=0,samsungOrder=false}={}){
  const ftyp=box('ftyp','mif1',n(4,0),'mif1','heic');
  const meta=offset=>full('meta',0,
    full('hdlr',0,n(4,0),'pict',Buffer.alloc(13)),
    ...references,
    full('pitm',0,n(2,1)),
    full('iinf',0,n(2,1),full('infe',2,n(2,1),n(2,0),'hvc1','blue\0')),
    full('iloc',0,[0x44,0],n(2,1),n(2,1),n(2,dataReferenceIndex),n(2,1),n(4,offset),n(4,length)),
    box('iprp',box('ipco',full('ispe',0,n(4,width),n(4,64)),box('hvcC',hvcc)),
      full('ipma',0,n(4,1),n(2,1),[2,1,0x82])));
  if(samsungOrder)return join(ftyp,box('mdat',body),meta(ftyp.length+8));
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

const le=(size,value)=>{const a=Buffer.alloc(size);a.writeUIntLE(value,0,size);return a};
const marker=(type,payload)=>join([255,type],n(2,payload.length+2),payload);
function jpeg(width=32,height=24,components=3){
  const channels=Array.from({length:components},(_,index)=>index+1);
  const frame=marker(192,join([8],n(2,height),n(2,width),[components],
    channels.flatMap(channel=>[channel,0x11,0])));
  const scan=marker(218,join([components],channels.flatMap(channel=>[channel,0]),[0,63,0]));
  return join([255,216],frame,scan,[4,255,0,4,255,217]);
}
function samsung(primary,records){
  const data=records.map(({type,name,payload})=>join(le(2,0),le(2,type),le(4,name.length),name,payload));
  let offset=data.reduce((size,record)=>size+record.length,0);
  const dir=join('SEFH',le(4,107),le(4,records.length),...records.map(({type,shift=0},index)=>{
    const length=data[index].length;
    const entry=join(le(2,0),le(2,type),le(4,offset+shift),le(4,length));
    offset-=length;
    return entry;
  }));
  return join(primary,...data,dir,le(4,dir.length),'SEFT');
}
const camera={type:0x0910,name:'Front_Cam_Selfie_Info',payload:Buffer.alloc(21)};

test('ordinary JPEGs and bounded zero padding always normalize; PNG bytes stay unchanged',()=>{
  const source=jpeg();
  for(const suffix of [[],Buffer.alloc(16)]){
    assert.deepEqual(uploadPhotoPlan(join(source,suffix)),{kind:'jpeg',convert:true,end:source.length,strip:[]});
  }
  const ihdr=join(Buffer.from('89504e470d0a1a0a','hex'),n(4,13),'IHDR',n(4,1),n(4,1));
  assert.deepEqual(uploadPhotoPlan(ihdr),{kind:'png',convert:false});
  assert.throws(()=>uploadPhotoPlan(join(source,Buffer.alloc(17))),/지원하지 않는 데이터/);
  assert.throws(()=>uploadPhotoPlan(join(source,box('ftyp','mp42'))),/모션 사진/);
  assert.throws(()=>uploadPhotoPlan(source.subarray(0,-1)),/구조/);
  // Stuffed bytes inside long entropy data do not consume segment budget.
  const escaped=Buffer.alloc(20_000);
  for(let i=0;i<escaped.length;i+=2)escaped[i]=255;
  const noisy=join(source.subarray(0,-2),escaped,source.subarray(-2));
  assert.equal(uploadPhotoPlan(noisy).end,noisy.length);
  const app=marker(224,Buffer.alloc(0));
  const withExcessMarkers=join(source.subarray(0,2),...Array(4097).fill(app),source.subarray(2));
  assert.throws(()=>uploadPhotoPlan(withExcessMarkers),/구조/);
});

test('Samsung JPEG strips a bounded, contiguous 0x0910 record only after structural checks',()=>{
  const source=jpeg();
  const suffix=samsung(source,[camera]);
  const plan=uploadPhotoPlan(suffix);
  assert.deepEqual(plan,{kind:'jpeg',convert:true,end:source.length,strip:[]});
  for(const records of [
    [{...camera,type:0x0911}],
    [{...camera,name:'Front_Cam_Selfie_Infx'}],
    [{...camera,payload:Buffer.alloc(20)}],
    [camera,camera],
    [{...camera,shift:1}],
    [{...camera,shift:-1}],
    [{...camera,payload:join([255,216],Buffer.alloc(19))}],
  ]){
    assert.throws(()=>uploadPhotoPlan(samsung(source,records)),/삼성 JPG/);
  }
  assert.throws(()=>uploadPhotoPlan(samsung(join(source,box('ftyp','mp42')),[camera])),/삼성 JPG/);
});

test('two-image Adobe HDR requires a bounded monochrome gain map and exact MPF offsets',()=>{
  const base=jpeg(), gray=jpeg(8,6,1);
  const iso=marker(226,join('urn:iso:std:iso:ts:21496:-1\0',Buffer.alloc(4)));
  const gain=join(gray.subarray(0,2),iso,gray.subarray(2));
  const xmp=marker(225,join('http://ns.adobe.com/xap/1.0/\0',
    '<x xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/"><Container:Directory>',
    '<x Item:Semantic="Primary"/>',
    `<x Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gain.length}"/>`,
    '</Container:Directory></x>'));
  function index(end,offset){
    return marker(226,join('MPF\0MM',n(2,42),n(4,8),n(2,3),
      n(2,0xb000),n(2,7),n(4,4),'0100',
      n(2,0xb001),n(2,4),n(4,1),n(4,2),
      n(2,0xb002),n(2,7),n(4,32),n(4,50),n(4,0),
      n(4,0x30000),n(4,end),n(4,0),n(4,0),
      n(4,0),n(4,gain.length),n(4,offset),n(4,0)));
  }
  const end=base.length+iso.length+xmp.length+index(0,0).length;
  const offset=end-(iso.length+xmp.length+10);
  const augmented=delta=>join(base.subarray(0,2),iso,xmp,index(end,offset+delta),base.subarray(2),gain);
  const plan=uploadPhotoPlan(augmented(0));
  assert.equal(plan.end,end);
  assert.equal(plan.strip.length,3);
  assert.throws(()=>uploadPhotoPlan(augmented(1)),/HDR JPG/);
  assert.throws(()=>uploadPhotoPlan(augmented(0).subarray(0,end)),/HDR JPG/);
  assert.throws(()=>uploadPhotoPlan(join(augmented(0),box('ftyp','mp42'))),/HDR JPG/);
});

test('source limits distinguish re-encodable high-resolution stills and unrecognized HEIC extensions',()=>{
  assert.equal(uploadPhotoPlan(jpeg(6000,4000)).convert,true);
  assert.throws(()=>uploadPhotoPlan(jpeg(8000,6000)),/48MP/);
  assert.throws(()=>uploadPhotoPlan(jpeg(8193,1)),/8192px/);
  const common=jpeg();
  assert.throws(()=>uploadPhotoPlan(join(common,Buffer.alloc(5_000_001-common.length))),/5 MB/);
  assert.throws(()=>uploadPhotoPlan(join(heic(),box('sefd'))),/HEIC/);
});


test('display file names hide paths and controls and bound visible length',()=>{
  assert.equal(displayPhotoName('C:\\fakepath\\일기\u202e.png'),'일기.png');
  assert.equal(displayPhotoName('/synthetic/<사진>.jpg'),'<사진>.jpg');
  assert.equal(displayPhotoName('\u0000\u200e'),'사진 파일');
  assert.equal(displayPhotoName('😀'.repeat(81)),'😀'.repeat(79)+'…');
});

test('HEIC preflight rejects a top-level Samsung sefd box before decode',()=>{
  const standard=heic();
  assert.equal(uploadPhotoPlan(standard).kind,'heic');
  assert.throws(()=>uploadPhotoPlan(join(standard,box('sefd',Buffer.alloc(16)))),
    /크기나 저장 형식을 확인할 수 없습니다/);
});


test('only the bounded Samsung SEFD layout is trimmed before full HEIC validation',()=>{
  const le=(size,value)=>{const a=Buffer.alloc(size);a.writeUIntLE(value,0,size);return a};
  const metadata=[[0x0a01,'Image_UTC_Data','1700000000000'],[0x0aa1,'MCC_Data','204'],[0x0c61,'Camera_Capture_Mode_Info','1']];
  const records=metadata.map(([type,name,value])=>join(le(2,0),le(2,type),le(4,name.length),name,value));
  let offset=87;
  const dir=metadata.map(([type],i)=>{
    const length=records[i].length;
    const entry=join(le(2,0),le(2,type),le(4,offset),le(4,length));
    offset-=length;
    return entry;
  });
  const sefd=box('sefd',...records,'SEFH',le(4,107),le(4,3),...dir,le(4,48),'SEFT');
  assert.equal(sefd.length,151);
  const base=heic({samsungOrder:true});
  assert.equal(uploadPhotoPlan(join(base,sefd)).end,base.length);
  for(const [index,value] of [[4,0],[16,0],[30,0],[94,50],[95,0],[99,0],[103,4],[109,255],
    [111,0],[115,0],[121,1],[143,49],[147,0]]){
    const bad=Buffer.from(sefd);
    bad[index]=value;
    assert.throws(()=>uploadPhotoPlan(join(base,bad)),/HEIC/,String(index));
  }
  for(const bad of [join(base,sefd,sefd),join(base,sefd,[0]),join(heic(),sefd),join(base,sefd.subarray(0,-1)),
    join(heic({samsungOrder:true,length:image.length+1}),sefd),join(base,box('sefd',Buffer.alloc(512)))]){
    assert.throws(()=>uploadPhotoPlan(bad),/HEIC/);
  }
});

test('picker JPEG, HEIC and PNG use one snapshot for upload and original identity',async context=>{
  const png=join([137,80,78,71,13,10,26,10],n(4,13),'IHDR',n(4,32),n(4,24),[8,6,0,0,0],n(4,0));
  const encoded=jpeg();
  const painter={fillRect(){},drawImage(){}};
  context.mock.method(globalThis.URL,'createObjectURL',()=>{throw new Error('unexpected fallback')});
  const previous={bitmap:globalThis.createImageBitmap,document:globalThis.document};
  globalThis.createImageBitmap=async()=>({width:32,height:24,close(){}});
  globalThis.document={createElement:()=>({getContext:()=>painter,
    toBlob:callback=>callback(new Blob([encoded],{type:'image/jpeg'}))})};
  try{
    for(const [name,original] of [['picked.jpg',jpeg()],['picked.heic',heic()],['picked.png',png]]){
      let reads=0, reset=false;
      const file={name,size:original.length,async arrayBuffer(){
        assert.equal(reset,false);
        if(++reads!==1)throw new DOMException('picker expired','NotReadableError');
        return original.buffer.slice(original.byteOffset,original.byteOffset+original.length);
      }};
      const identify=async bytes=>{
        assert.equal(reset,true);
        return Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
      };
      const selected=await prepareUploadPhoto(file,{identify,onSnapshot:()=>{reset=true}});
      assert.equal(reads,1);
      assert.equal(selected.fingerprint,await identify(original));
      assert.notEqual(selected.file,file);
      assert.equal(selected.file.type,name.endsWith('.png')?'image/png':'image/jpeg');
      if(name.endsWith('.png'))assert.deepEqual(Buffer.from(await selected.file.arrayBuffer()),original);
    }
  }finally{
    globalThis.createImageBitmap=previous.bitmap;
    globalThis.document=previous.document;
  }
});

test('a failed picker snapshot shows local guidance and never prepares an upload',async()=>{
  let reads=0,resets=0;
  const file={size:32,async arrayBuffer(){
    reads++;
    throw new DOMException('The requested file could not be read','NotReadableError');
  }};
  const unexpected=()=>assert.fail('preparation continued after the read failed');
  await assert.rejects(prepareUploadPhoto(file,{
    identify:unexpected,preview:unexpected,onSnapshot:()=>{resets++},
  }),/사진을 다시 선택.*내 파일.*아이폰의 파일 앱.*제보/);
  assert.equal(reads,1);
  assert.equal(resets,1);
});
