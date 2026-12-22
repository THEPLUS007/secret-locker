import {isJpeg,previewJpeg} from '../../supabase/functions/locker-photo-media/jpeg.mjs';
import {ImageInputError,isPng,previewPng} from '../../supabase/functions/locker-photo-media/png.mjs';

const entries=new Map();
const requests=[];
let loseAck=false,holdAck=false,releaseAck=null,limitNext=false;
const ok=data=>({data,error:null,status:200});
const failure=(status,code)=>({data:null,error:{code},status,response:{status}});
const denied=()=>failure(403,'42501');
const visible=(locker,user)=>locker?.members.includes(user)&&locker.shared?.visibility.album;
const base64=bytes=>bytes.toBase64();
const canUpload=(locker,user)=>locker?.owner===user||visible(locker,user);

// The browser fixture uses its native decoder; Deno tests cover the Edge codec.
export async function fixturePreview(bytes,crop){
  if(!isJpeg(bytes)){
    if(!isPng(bytes))throw new ImageInputError('unsupported_format');
    return previewPng(bytes,crop);
  }
  return previewJpeg(bytes,async original=>{
    const image=await createImageBitmap(new Blob([original],{type:'image/jpeg'}));
    try{
      const canvas=new OffscreenCanvas(image.width,image.height);
      const context=canvas.getContext('2d');
      context.drawImage(image,0,0);
      return {data:context.getImageData(0,0,image.width,image.height).data,width:image.width,height:image.height};
    }finally{image.close()}
  },crop);
}

export function loseAlbumAck(){loseAck=true}
export function limitAlbumUpload(){limitNext=true}
export function holdAlbumAck(){holdAck=true}
export function albumAckPending(){return releaseAck!==null}
export function releaseAlbumAck(){
  const release=releaseAck;
  releaseAck=null;
  release?.();
}
export function albumRequests(){return requests.slice()}

export async function albumUpload(options,user,locker){
  if(!canUpload(locker,user))return denied();
  const requestId=options.headers['x-request-id'];
  const encodedTitle=options.headers['x-photo-title'];
  const title=encodedTitle===undefined?'':decodeURIComponent(encodedTitle);
  requests.push({user,requestId,title});
  if(limitNext){
    limitNext=false;
    return {data:null,error:{code:'rate_limited'},
      response:new Response(null,{status:429,headers:{'retry-after':'27'}})};
  }
  const key=[locker.id,user,requestId].join(':');
  let photo=entries.get(key);
  if(!photo){
    const original=new Uint8Array(await options.body.arrayBuffer());
    let preview;
    try{preview=await fixturePreview(original)}catch(error){
      const reason=error instanceof ImageInputError?error.reason:'decode_failed';
      return {data:null,error:{code:'image'},response:Response.json({code:'image',reason},{status:422})};
    }
    if(!canUpload(locker,user))return denied();
    photo={id:crypto.randomUUID(),title,lockerId:locker.id,author:user,status:locker.owner===user?'approved':'pending',original,preview,createdAt:new Date().toISOString()};
    entries.set(key,photo);
  }
  if(loseAck){loseAck=false;return failure(502,'storage')}
  if(holdAck){
    holdAck=false;
    await new Promise(resolve=>{releaseAck=resolve});
  }
  return ok({id:photo.id,status:photo.status,...(encodedTitle===undefined?{}:{titleAccepted:true})});
}

const reader={fail:false,calls:[]};
window.__ALBUM_READER_TEST__=reader;

export function albumRpc(name,args,user,locker){
  if(!user)return failure(401,'PGRST301');
  const owner=locker?.owner===user;
  if(!owner&&!visible(locker,user))return denied();
  const rows=[...entries.values()].filter(photo=>photo.lockerId===locker.id);
  reader.calls.push({name,original:args.p_original});
  if(name==='locker_album_named_list'){
    if(args.p_shared_only&&!owner)return denied();
    if(args.p_shared_only&&reader.fail)return failure(503,'unavailable');
    const visibleRows=args.p_shared_only
      ? rows.filter(photo=>locker.shared?.visibility.album&&photo.status==='approved')
      : rows.filter(photo=>owner&&['approved','pending'].includes(photo.status)||photo.status==='approved'||photo.author===user);
    return ok({photos:visibleRows.map(({id,status,createdAt,title})=>({id,status,createdAt,title}))});
  }
  const photo=rows.find(row=>row.id===args.p_photo_id);
  if(!photo||!['pending','approved'].includes(photo.status))return denied();
  if(name==='locker_album_image'){
    if(!owner&&(args.p_original||photo.status!=='approved'))return denied();
    const bytes=args.p_original?photo.original:photo.preview;
    return ok({[args.p_original&&isJpeg(bytes)?'jpeg':'png']:base64(bytes)});
  }
  if(name==='locker_album_rename'){
    if(!owner||photo.status!=='approved')return denied();
    photo.title=args.p_title;
    return ok({updated:true});
  }
  if(name==='locker_album_decide'&&owner){
    photo.status={approve:'approved',reject:'rejected',delete:'deleted'}[args.p_decision];
    if(photo.status!=='approved'){photo.original=photo.preview=null;photo.title=''}
    return ok({id:photo.id,status:photo.status});
  }
  return denied();
}
