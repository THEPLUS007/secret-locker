import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

export function inspectMemory(bytes){
  const module=new WebAssembly.Module(bytes);
  assert(!WebAssembly.Module.imports(module).some(entry=>entry.kind==='memory'),'imported memory');
  let offset=8;
  function u32(){
    let value=0;
    for(let shift=0;shift<35;shift+=7){
      assert(offset<bytes.length,'truncated LEB128');
      const byte=bytes[offset++];
      value+=(byte&127)*2**shift;
      if(!(byte&128)){
        assert(value<=0xffffffff,'u32 overflow');
        return value;
      }
    }
    throw Error('invalid u32');
  }
  let limit;
  while(offset<bytes.length){
    const kind=bytes[offset++];
    const size=u32();
    const end=offset+size;
    assert(end<=bytes.length,'truncated section');
    if(kind===5){
      assert.equal(u32(),1,'expected one memory');
      assert.equal(u32(),1,'expected bounded nonshared wasm32 memory');
      const initialPages=u32(),maximumPages=u32();
      assert.equal(offset,end,'unexpected memory section fields');
      assert.equal(maximumPages,2048,'expected exactly 128 MiB');
      limit={initialPages,maximumPages};
    }
    offset=end;
  }
  assert(limit,'missing memory section');
  return limit;
}

if(process.argv[2]==='--self-test'){
  const module=(...memory)=>Uint8Array.of(0,97,115,109,1,0,0,0,5,memory.length,...memory);
  assert.deepEqual(inspectMemory(module(1,1,1,128,16)),{initialPages:1,maximumPages:2048});
  assert.throws(()=>inspectMemory(module(1,0,1)));
  assert.throws(()=>inspectMemory(module(1,1,1,128,128,2)));
  assert.throws(()=>inspectMemory(module(1,1,1,128)));
  console.log('PASS bounded, missing maximum, oversized and truncated memory fixtures');
}else{
  console.log(JSON.stringify(inspectMemory(readFileSync(process.argv[2]))));
}
