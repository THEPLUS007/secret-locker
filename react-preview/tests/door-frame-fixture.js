import {fixturePreview} from './album-fixture.js';

const ok=data=>({data,error:null,status:200});
const denied=(code='42501',status=403)=>({data:null,error:{code},status,response:{status}});
const receipts=new Map();

export async function frameUpload(options,user,locker){
  if(!user||locker?.owner!==user)return denied();
  const key=[locker.id,user,options.headers['x-request-id']].join(':');
  if(receipts.has(key))return ok(receipts.get(key));
  const {revision,x,y,zoom}=JSON.parse(options.headers['x-door-frame']);
  if(!locker.draft||locker.revision!==revision)return denied('40001',409);
  const bytes=new Uint8Array(await options.body.arrayBuffer());
  const png=await fixturePreview(bytes,{x,y,zoom});
  if(locker.revision!==revision)return denied('40001',409);
  locker.frameDraft=png.toBase64();
  const receipt={revision:++locker.revision};
  receipts.set(key,receipt);
  return ok(receipt);
}

export function frameRpc(name,args,user,locker){
  if(!user||!locker)return denied();
  const owner=locker.owner===user;
  if(name==='locker_door_photo_read'){
    if(!owner&&(!locker.members.includes(user)||!locker.shared))return denied();
    const revision=owner?locker.revision:locker.sharedRevision;
    if(args.p_expected_revision!==revision)return denied('40001',409);
    return ok({revision,png:(owner?locker.frameDraft:locker.frameShared)??null});
  }
  if(name!=='locker_door_photo_remove'||!owner)return denied();
  if(args.p_expected_revision!==locker.revision)return denied('40001',409);
  if(locker.frameDraft){
    locker.frameDraft=null;
    locker.revision++;
  }
  return ok({revision:locker.revision});
}
