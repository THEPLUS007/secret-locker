// Called only by the explicitly enabled, loopback test build.
export function decodePrivateHeic(bytes, signal, WorkerType=globalThis.Worker, timeout=12_000){
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=new WorkerType('/_locker-heic/worker.mjs',{type:'module'});
    const timer=setTimeout(()=>finish(new Error('HEIC 변환 시간이 초과됐습니다.')),timeout);
    function abort(){finish(signal.reason)}
    function finish(error,bitmap){
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      if(error)reject(error);
      else resolve(bitmap);
    }
    signal?.addEventListener('abort',abort,{once:true});
    worker.onmessage=({data})=>{
      if(!(data instanceof ImageBitmap)||data.width<1||data.height<1||Math.max(data.width,data.height)>2048){
        data?.close?.();
        finish(new Error('HEIC를 변환하지 못했습니다. JPG·PNG를 선택해 주세요.'));
        return;
      }
      finish(null,data);
    };
    worker.onerror=worker.onmessageerror=()=>finish(new Error('HEIC 변환을 시작할 수 없습니다.'));
    try{
      // Keep the source available for the existing idempotency fingerprint.
      const input=bytes.slice().buffer;
      worker.postMessage(input,[input]);
    }catch(error){finish(error)}
  });
}
