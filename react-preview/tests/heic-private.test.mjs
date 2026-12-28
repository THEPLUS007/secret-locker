import assert from 'node:assert/strict';
import test from 'node:test';
import {decodePrivateHeic} from '../service/heic-private.mjs';

class FakeWorker{
  static instance;
  constructor(url,options){
    assert.equal(url,'/_locker-heic/worker.mjs');
    assert.equal(options.type,'module');
    FakeWorker.instance=this;
  }
  terminate(){this.terminated=true}
  postMessage(buffer,transfers){assert.equal(buffer,transfers[0])}
}

test('private HEIC Worker terminates on timeout, cancellation and worker failure',async()=>{
  const bytes=Uint8Array.of(1);
  await assert.rejects(decodePrivateHeic(bytes,undefined,FakeWorker,1),/시간/);
  assert(FakeWorker.instance.terminated);
  const controller=new AbortController();
  const pending=decodePrivateHeic(bytes,controller.signal,FakeWorker);
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert(FakeWorker.instance.terminated);
  const failed=decodePrivateHeic(bytes,undefined,FakeWorker);
  FakeWorker.instance.onmessageerror();
  await assert.rejects(failed,/시작할 수 없습니다/);
  assert(FakeWorker.instance.terminated);
});

test('worker returns an owned bounded bitmap and the source bytes remain usable',async()=>{
  const original=globalThis.ImageBitmap;
  class Bitmap{
    constructor(width,height){Object.assign(this,{width,height})}
    close(){this.closed=true}
  }
  globalThis.ImageBitmap=Bitmap;
  try{
    const bytes=Uint8Array.of(7);
    let pending=decodePrivateHeic(bytes,undefined,FakeWorker);
    const valid=new Bitmap(2048,1536);
    FakeWorker.instance.onmessage({data:valid});
    assert.equal(await pending,valid);
    assert.equal(bytes[0],7);
    assert(FakeWorker.instance.terminated);
    pending=decodePrivateHeic(bytes,undefined,FakeWorker);
    const oversized=new Bitmap(2049,1536);
    FakeWorker.instance.onmessage({data:oversized});
    await assert.rejects(pending,/변환하지 못했습니다/);
    assert(oversized.closed&&FakeWorker.instance.terminated);
  }finally{globalThis.ImageBitmap=original}
});

test('V3 initializes from verified bytes using the synchronous instantiation callback',async()=>{
  const {initializeHeicV3}=await import('../service/heic-v3-loader.mjs');
  const emptyModule=Uint8Array.of(0,97,115,109,1,0,0,0);
  const loaded=await initializeHeicV3(options=>{
    assert.deepEqual(Object.keys(options),['instantiateWasm']);
    return new Promise(resolve=>{
      const exports=options.instantiateWasm({},(instance,module)=>{
        assert(instance instanceof WebAssembly.Instance);
        assert(module instanceof WebAssembly.Module);
        resolve(instance.exports);
      });
      assert.equal(typeof exports,'object');
    });
  },emptyModule);
  assert.deepEqual(Object.keys(loaded),[]);
  await assert.rejects(initializeHeicV3(()=>assert.fail('invalid wasm reached loader'),Uint8Array.of(0)),
    WebAssembly.CompileError);
});
