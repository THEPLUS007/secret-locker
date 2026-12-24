import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {crc32,deflateSync,inflateSync} from 'node:zlib';
import {photoHandler} from './handler.mjs';
import {previewPng,maxPhotoBytes} from './png.mjs';

function chunk(type,bytes){
  const head=Buffer.alloc(4),tag=Buffer.from(type),tail=Buffer.alloc(4);
  head.writeUInt32BE(bytes.length);
  tail.writeUInt32BE(crc32(Buffer.concat([tag,bytes])));
  return Buffer.concat([head,tag,bytes,tail]);
}
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const ihdr=Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0]);
const pixel=Buffer.of(0,23,45,67);
function png(data=pixel, header=ihdr){
  return Buffer.concat([signature,chunk('IHDR',header),chunk('tEXt',Buffer.from('Comment\0synthetic metadata')),
    chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}
function inspect(bytes){
  const content=Buffer.from(bytes), chunks=new Map();
  for(let n=8;n<content.length;){
    const size=content.readUInt32BE(n),type=content.toString('ascii',n+4,n+8);
    const data=content.subarray(n+8,n+8+size);
    assert.equal(crc32(content.subarray(n+4,n+8+size)),content.readUInt32BE(n+8+size));
    chunks.set(type,data);
    n+=12+size;
  }
  return chunks;
}

const locker='00000000-1111-4444-8888-000000000001',author='00000000-1111-4444-8888-000000000002';
const period='00000000-1111-4444-8888-000000000003',requestId='00000000-1111-4444-8888-000000000004';
const stored='00000000-1111-4444-8888-000000000005';
function request(data, headers={}){
  return new Request('http://127.0.0.1/',{method:'POST',body:data,
    headers:{authorization:'Bearer synthetic-user','x-locker-id':locker,'x-request-id':requestId,...headers}});
}
function handler({decodeJpeg,scopeStatus=200,storeStatus=200,scopeBody={admitted:true,mediaVersion:2,authorId:author,periodId:period}}={}){
  const writes=[];
  const serve=photoHandler({decodeJpeg,url:'https://example.invalid',publicKey:'synthetic-public',serviceKey:'synthetic-server',
    transport:async (url,options)=>{
      assert.equal(url.origin,'https://example.invalid');
      const data=await new Response(options.body).json();
      if(url.pathname.endsWith('/locker_album_upload_scope')){
        assert.deepEqual(data,{p_locker_id:locker});
        assert.equal(options.headers.authorization,'Bearer synthetic-user');
        return Response.json(scopeBody,{status:scopeStatus});
      }
      assert.ok(url.pathname.endsWith('/locker_album_store_'+(Object.hasOwn(data,'p_title')?'named':'verified')));
      assert.equal(options.headers.authorization,'Bearer synthetic-server');
      writes.push(data);
      if(storeStatus===409)return Response.json({code:'P0001',message:'album full'},{status:400});
      return Response.json({id:stored,status:'pending'},{status:storeStatus});
    }});
  return {serve,writes};
}

test('PNG output keeps the pixel data and removes all ancillary chunks',async ()=>{
  const original=png();
  const clean=inspect(await previewPng(original));
  assert.deepEqual([...clean.keys()],['IHDR','IDAT','IEND']);
  assert.deepEqual(inflateSync(clean.get('IDAT')),pixel);
  assert.ok(original.includes('synthetic metadata'));
});

test('rejects corrupted, truncated, oversize or invalid rasters',async ()=>{
  const original=png();
  const damaged=Buffer.from(original);
  damaged[20]^=1;
  for(const input of [damaged,original.subarray(0,-1),Buffer.alloc(maxPhotoBytes+1),
    png(Buffer.of(5,23,45,67)),png(Buffer.concat([pixel,pixel])),Buffer.from('not an image')]){
    await assert.rejects(previewPng(input));
  }
});

test('upload returns success only after storage acknowledgment; passes exact original and sanitized preview',async ()=>{
  const original=png();
  const {serve,writes}=handler();
  const response=await serve(request(original));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{id:stored,status:'pending'});
  assert.equal(writes.length,1);
  const write=writes[0];
  assert.equal(write.p_request_id,requestId);
  assert.equal(write.p_author_id,author);
  assert.equal(write.p_period_id,period);
  assert.equal(write.p_original,'\\x'+original.toString('hex'));
  assert.deepEqual([...inspect(Buffer.from(write.p_preview.slice(2),'hex')).keys()],['IHDR','IDAT','IEND']);
});

test('denied or invalid uploads never write; storage errors never report a saved photo',async ()=>{
  const denied=handler({scopeStatus:403});
  assert.equal((await denied.serve(request(png()))).status,403);
  assert.equal(denied.writes.length,0);
  const lifecycleRace=handler({storeStatus:403});
  assert.equal((await lifecycleRace.serve(request(png()))).status,403);
  assert.equal(lifecycleRace.writes.length,1);
  const invalid=handler();
  assert.equal((await invalid.serve(request(Buffer.of(1,2)))).status,422);
  assert.equal(invalid.writes.length,0);
  assert.equal((await handler({storeStatus:502}).serve(request(png()))).status,502);
  assert.equal((await handler({storeStatus:409}).serve(request(png()))).status,409);
});

test('expired lifecycle denial on the door-photo receipt prevents later Edge calls',async()=>{
  const calls=[];
  const serve=photoHandler({url:'https://example.invalid',publicKey:'synthetic-public',serviceKey:'synthetic-server',
    transport:async url=>{
      calls.push(url.pathname.split('/').at(-1));
      return Response.json({code:'42501',message:'locker unavailable'},{status:403});
    }});
  const response=await serve(request(png(),{'x-door-frame':'{"x":0,"y":0,"zoom":1,"revision":1}'}));
  assert.equal(response.status,403);
  assert.deepEqual(await response.json(),{code:'denied'});
  assert.deepEqual(calls,['locker_door_photo_receipt']);
});

test('rate refusal returns a readable Retry-After before consuming the image body',async ()=>{
  const upload=request(png());
  const {serve,writes}=handler({scopeBody:{retryAfter:27}});
  const response=await serve(upload);
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'27');
  assert.equal(response.headers.get('access-control-expose-headers'),'retry-after');
  assert.deepEqual(await response.json(),{code:'rate_limited'});
  assert.equal(upload.bodyUsed,false);
  assert.equal(writes.length,0);
});

test('legacy and invalid admission replies never fall through to media processing',async ()=>{
  for(const scopeBody of [{retryAfter:0},{authorId:author,periodId:period},{admitted:true,authorId:author,periodId:period}]){
    const upload=request(png());
    const {serve,writes}=handler({scopeBody});
    assert.equal((await serve(upload)).status,502);
    assert.equal(upload.bodyUsed,false);
    assert.equal(writes.length,0);
  }
});

function jpegFrame(width,height,components=3){
  return Buffer.from([255,216,255,192,0,8+components*3,8,height>>8,height&255,width>>8,width&255,components,
    ...Buffer.alloc(components*3),255,218,0,6+2*components,components,
    ...Buffer.alloc(components*2),0,63,0,1,255,217]);
}

test('422 exposes only fixed image reasons and never stores rejected bytes',async ()=>{
  const pngWide=Buffer.from(ihdr);
  pngWide.writeUInt32BE(2049);
  const pngIndexed=Buffer.from(ihdr);
  pngIndexed[9]=3;
  const malformed=Buffer.from(png());
  malformed[20]^=1;
  const cases=[
    [Buffer.of(82,73,70,70),'unsupported_format'],
    [jpegFrame(8193,1),'jpeg_dimensions'],
    [jpegFrame(4000,3251),'jpeg_pixels'],
    [jpegFrame(2,2,4),'jpeg_variant'],
    [jpegFrame(2,2).subarray(0,-1),'invalid_data'],
    [png(pixel,pngWide),'png_dimensions'],
    [png(pixel,pngIndexed),'png_variant'],
    [malformed,'invalid_data'],
    [png(Buffer.concat([pixel,pixel])),'invalid_data'],
    [jpegFrame(2,2),'decode_failed'],
  ];
  let decodes=0;
  const {serve,writes}=handler({decodeJpeg(){
    decodes++;
    throw new Error('synthetic internal details');
  }});
  for(const [bytes,reason] of cases){
    const response=await serve(request(bytes));
    assert.equal(response.status,422,reason);
    assert.deepEqual(await response.json(),{code:'image',reason});
  }
  assert.equal(decodes,1);
  assert.equal(writes.length,0);
});

test('named upload forwards bounded Unicode title and acknowledges only named contract',async ()=>{
  const {serve,writes}=handler();
  const title='함께한 날 🚀';
  const named=await serve(request(png(),{'x-photo-title':encodeURIComponent(title)}));
  assert.equal(named.status,200);
  assert.deepEqual(await named.json(),{id:stored,status:'pending',titleAccepted:true});
  assert.equal(writes[0].p_title,title);
  assert.equal(writes[0].p_request_id,requestId);
  const legacy=await serve(request(png()));
  assert.deepEqual(await legacy.json(),{id:stored,status:'pending'});
  assert.equal(Object.hasOwn(writes[1],'p_title'),false);
  for(const encoded of ['%ZZ',encodeURIComponent('가'.repeat(41)),encodeURIComponent('a\n'),encodeURIComponent('a\u202eb')]){
    const rejected=await serve(request(png(),{'x-photo-title':encoded}));
    assert.equal(rejected.status,400);
    assert.deepEqual(await rejected.json(),{code:'title'});
  }
  assert.equal(writes.length,2);
  assert.equal((await handler({scopeStatus:403}).serve(request(png(),{'x-photo-title':'sample'}))).status,403);
  assert.equal((await handler({scopeBody:{retryAfter:25}}).serve(request(png(),{'x-photo-title':'sample'}))).status,429);
});

test('door crop produces bounded 8:9 PNG, uses owner admission and returns stored revision',async ()=>{
  const header=Buffer.from([0,0,0,2,0,0,0,1,8,2,0,0,0]);
  const original=png(Buffer.of(0,255,0,0,0,0,255),header);
  const calls=[];
  const serve=photoHandler({url:'https://example.invalid',publicKey:'synthetic-public',serviceKey:'synthetic-server',
    transport:async (url,options)=>{
      const name=url.pathname.split('/').at(-1);
      calls.push(name);
      const data=await new Response(options.body).json();
      if(name==='locker_door_photo_receipt')return Response.json(null);
      if(name==='locker_door_photo_scope'){
        assert.deepEqual(data,{p_locker_id:locker,p_expected_revision:2});
        return Response.json({admitted:true,mediaVersion:2,authorId:author,periodId:locker});
      }
      assert.equal(name,'locker_door_photo_store');
      assert.equal(options.headers.authorization,'Bearer synthetic-server');
      assert.equal(data.p_expected_revision,2);
      assert.equal(data.p_request_id,requestId);
      assert.equal(data.p_original,'\\x'+original.toString('hex'));
      const preview=Buffer.from(data.p_preview.slice(2),'hex');
      assert.ok(preview.length<=1048576);
      const clean=inspect(preview);
      assert.deepEqual([...clean.keys()],['IHDR','IDAT','IEND']);
      assert.equal(clean.get('IHDR').readUInt32BE(),384);
      assert.equal(clean.get('IHDR').readUInt32BE(4),432);
      assert.deepEqual(inflateSync(clean.get('IDAT')).subarray(0,4),Buffer.of(0,255,0,0));
      return Response.json({revision:3});
    }});
  const response=await serve(request(original,{'x-door-frame':'{"x":1,"y":0,"zoom":1,"revision":2}'}));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{revision:3});
  assert.deepEqual(calls,['locker_door_photo_receipt','locker_door_photo_scope','locker_door_photo_store']);
  assert.equal((await serve(request(original,{'x-door-frame':'{"x":2,"y":0,"zoom":1,"revision":2}'}))).status,400);
  assert.equal(calls.length,3);
});

test('door readmission replays receipts without decoding and preserves denial and 429',async ()=>{
  const frame={'x-door-frame':'{"x":0,"y":0,"zoom":2,"revision":2}'};
  for(const [prior,scope,wanted] of [
    [Response.json({revision:3}),null,200],
    [Response.json({}, {status:403}),null,403],
    [Response.json(null),Response.json({retryAfter:15}),429],
    [Response.json(null),Response.json({code:'40001'},{status:409}),409],
  ]){
    const serve=photoHandler({url:'https://example.invalid',publicKey:'synthetic-public',serviceKey:'synthetic-server',
      transport:async url=>{
        if(url.pathname.endsWith('_receipt'))return prior;
        if(url.pathname.endsWith('_scope')&&scope)return scope;
        assert.fail('unexpected storage or rate call');
      }});
    const response=await serve(request(Buffer.of(0),frame));
    assert.equal(response.status,wanted);
    if(wanted===429)assert.equal(response.headers.get('retry-after'),'15');
    if(wanted===409)assert.deepEqual(await response.json(),{code:'revision'});
  }
});

test('configured CORS accepts only explicit origins without granting authorization',async()=>{
  let rpcCalls=0;
  const allowed='https://current-preview.example.invalid';
  const previous='https://prior-preview.example.invalid';
  const serve=photoHandler({allowedOrigins:allowed+','+previous,url:'https://synthetic.example.invalid',
    publicKey:'synthetic-public',serviceKey:'synthetic-service',
    transport:async()=>{rpcCalls++;return new Response(null,{status:403})}});
  const options=origin=>new Request('https://synthetic.example.invalid/',{method:'OPTIONS',headers:{origin}});
  const before=await serve(options(allowed));
  assert.equal(before.status,204);
  assert.equal(before.headers.get('access-control-allow-origin'),allowed);
  assert.equal(before.headers.get('vary'),'Origin');
  assert.equal((await serve(options(previous))).headers.get('access-control-allow-origin'),previous);
  for(const origin of ['https://other.example.invalid','null',allowed+':8443']){
    const response=await serve(options(origin));
    assert.equal(response.status,403);
    assert.equal(response.headers.get('access-control-allow-origin'),null);
    assert.equal(response.headers.get('vary'),'Origin');
  }
  assert.equal((await serve(request(png(),{origin:'https://other.example.invalid'}))).status,403);
  assert.equal(rpcCalls,0);
  const withoutAuth=await serve(request(png(),{origin:allowed,authorization:''}));
  assert.equal(withoutAuth.status,401);
  assert.equal(withoutAuth.headers.get('access-control-allow-origin'),allowed);
  assert.equal(rpcCalls,0);
  const unauthorized=await serve(request(png(),{origin:allowed}));
  assert.equal(unauthorized.status,403);
  assert.equal(rpcCalls,1);
  const noOrigin=await serve(request(png()));
  assert.equal(noOrigin.status,403);
  assert.equal(noOrigin.headers.get('access-control-allow-origin'),null);
  assert.equal(rpcCalls,2);
});

test('rollout preserves unset CORS and rejects invalid configured origins',async()=>{
  const {serve}=handler();
  const response=await serve(new Request('http://localhost/',{method:'OPTIONS'}));
  assert.equal(response.headers.get('access-control-allow-origin'),'*');
  for(const allowedOrigins of ['', '*','null','https://*.example.invalid',
      'http://preview.example.invalid','https://preview.example.invalid/app',
      'https://preview.example.invalid?key=x','https://user@preview.example.invalid']){
    assert.throws(()=>photoHandler({allowedOrigins}),{message:'Invalid media origin configuration'});
  }
});
