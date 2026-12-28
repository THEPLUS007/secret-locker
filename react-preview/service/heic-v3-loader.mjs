// V3's generated glue consumes instantiateWasm and does not read wasmBinary.
export async function initializeHeicV3(initialize, wasmBinary){
  const compiled=await WebAssembly.compile(wasmBinary);
  return initialize({
    instantiateWasm(imports, receive){
      const instance=new WebAssembly.Instance(compiled,imports);
      receive(instance,compiled);
      return instance.exports;
    }
  });
}
