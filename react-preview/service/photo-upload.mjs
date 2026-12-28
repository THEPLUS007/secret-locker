import {inspectHeic,trimSamsungHeic} from './heic-header.mjs';
import {hasSamsungTrailer,validatePrimaryJpeg} from './jpeg-source.mjs';

export const photoAccept='image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif';
export const photoInputHint='일반 JPG·PNG는 최대 5 MB입니다. JPG와 기기에서 읽을 수 있는 HEIC는 메타데이터를 제거하고 변환합니다. 지원되는 HEIC·HDR·고해상도 JPG 원본은 최대 2600만 화소·16 MB입니다.';
export const convertedPhotoNotice='사진을 일반 JPG로 변환했습니다. 서버에는 변환본을 저장합니다.';

export function displayPhotoName(name){
  const basename=name.replace(/[\p{Cc}\p{Cf}]/gu,'').split(/[\\/]/u).at(-1).trim();
  const characters=Array.from(basename);
  return characters.length>80?characters.slice(0,79).join('')+'…':basename||'사진 파일';
}

const serverBytes=5_000_000, sourceBytes=16_000_000, sourcePixels=26_000_000, serverPixels=13_000_000;
const sizeError='사진 용량은 최대 5 MB(5,000,000바이트)입니다. 자동 변환할 수 있는 사진의 원본은 최대 16 MB입니다.';
const pixelsError='가로·세로 각각 8192px, 총 2600만 화소 이하의 사진을 선택해 주세요. 48MP 사진은 처리할 수 없습니다.';
const formatError='지원되는 JPG 또는 PNG 사진을 선택해 주세요. 지원 브라우저에서는 HEIC도 선택할 수 있습니다.';
const photoRetryHint='휴대폰에서는 갤럭시의 내 파일 또는 아이폰의 파일 앱에서 사진을 다시 선택해 주세요. 그래도 실패하면 하단 이용약관의 문의 이메일로 제보해 주세요.';
const decodeError=`이 기기에서 사진의 형식을 읽을 수 없습니다. ${photoRetryHint} JPG·PNG로도 시도할 수 있습니다.`;
const invalid=()=>new Error('사진 파일이 비어 있거나 구조가 올바르지 않습니다. 이미지 편집기에서 열어 새 파일로 저장해 주세요.');
const tag=(bytes,at)=>String.fromCharCode(...bytes.subarray(at,at+4));
const starts=(bytes,offset,value)=>Array.from(value).every((c,i)=>bytes[offset+i]===c.charCodeAt(0));

// Find the first JPEG's actual EOI without searching marker payloads for marker bytes.
export function jpegInfo(bytes,collectMetadata=false){
  if(bytes[0]!==255||bytes[1]!==216)throw invalid();
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let offset=2,entropy=false,width=0,height=0,adaptive=false,hasScan=false,mpf=false,segments=0;
  const metadata=[],hdrSegments=[];
  while(offset<bytes.length){
    if(entropy){
      offset=bytes.indexOf(255,offset);
      if(offset===-1)break;
    }
    if(bytes[offset]!==255)throw invalid();
    const start=offset;
    while(bytes[offset]===255)offset++;
    const marker=bytes[offset++];
    if(entropy&&(marker===0||(marker>=208&&marker<=215)))continue;
    if(++segments>4096)throw invalid();
    entropy=false;
    if(marker===217){
      if(!width||!height||!hasScan)throw invalid();
      return {width,height,end:offset,adaptive:adaptive&&mpf,mpf,metadata,hdrSegments};
    }
    if(marker<192||marker===216||(marker>=208&&marker<=215)||offset+2>bytes.length)throw invalid();
    const length=view.getUint16(offset), at=offset+2, end=offset+length;
    if(length<2||end>bytes.length)throw invalid();
    if([192,193,194].includes(marker)){
      if(width||length<11||bytes[at]!==8||![1,3].includes(bytes[at+5]))throw invalid();
      height=view.getUint16(at+1);
      width=view.getUint16(at+3);
    }
    if(marker===226&&length>=6&&starts(bytes,at,'MPF\0')){mpf=true;hdrSegments.push([start,end])}
    if(marker===226&&length>=30&&starts(bytes,at,'urn:iso:std:iso:ts:21496:-1\0')){adaptive=true;hdrSegments.push([start,end])}
    if(marker===225&&length>=31&&starts(bytes,at,'http://ns.adobe.com/xap/1.0/\0')){
      const xmp=new TextDecoder().decode(bytes.subarray(at,end));
      if(xmp.includes('urn:com:apple:photo:2020:aux:hdrgainmap')||
        ((xmp.includes('hdrgm:')||xmp.includes('http://ns.adobe.com/hdr-gain-map/1.0/'))&&xmp.includes('GainMap'))){adaptive=true;hdrSegments.push([start,end])}
    }
    if(collectMetadata&&(marker>=224&&marker<=239||marker===254))metadata.push([start,end]);
    if(marker===218){hasScan=true;entropy=true}
    offset=end;
  }
  throw invalid();
}

function dimensionsAllowed(width,height,max=sourcePixels){
  if(!width||!height||width>8192||height>8192||width*height>max)throw new Error(pixelsError);
}

export function uploadPhotoPlan(bytes){
  if(!bytes.length)throw new Error('빈 파일입니다. 사진을 다시 선택해 주세요.');
  if(bytes.length>sourceBytes)throw new Error(sizeError);
  if(bytes.length>=24&&starts(bytes,0,'\x89PNG\r\n\x1a\n')&&tag(bytes,12)==='IHDR'){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(bytes.length>serverBytes)throw new Error(sizeError);
    if(view.getUint32(8)!==13||!view.getUint32(16)||!view.getUint32(20)||
      view.getUint32(16)>2048||view.getUint32(20)>2048)throw new Error('PNG의 가로와 세로는 각각 2048px 이하여야 합니다.');
    return {kind:'png',convert:false};
  }
  if(bytes[0]===255&&bytes[1]===216){
    const info=jpegInfo(bytes);
    const {width,height,end,adaptive,hdrSegments}=info;
    dimensionsAllowed(width,height);
    const samsung=hasSamsungTrailer(bytes);
    // Apply the original upload cap to ordinary JPEGs and Samsung SEF.
    const largeConvertible=!samsung&&(adaptive||width*height>serverPixels);
    if(!largeConvertible&&bytes.length>serverBytes)throw new Error(sizeError);
    if(samsung)dimensionsAllowed(width,height,serverPixels);
    validatePrimaryJpeg(bytes,info,invalid);
    // Retain only the validated primary frame, without HDR routing markers.
    return {kind:'jpeg',convert:true,end,strip:hdrSegments};
  }
  if(bytes.length>=16&&tag(bytes,4)==='ftyp'){
    const trimmed=trimSamsungHeic(bytes);
    inspectHeic(trimmed,sourcePixels);
    return {kind:'heic',convert:true,end:trimmed.length,strip:[]};
  }
  if(bytes.length>serverBytes)throw new Error(sizeError);
  throw new Error(formatError);
}

function checkAbort(signal){signal?.throwIfAborted()}

async function decodeNative(blob,signal){
  if(globalThis.createImageBitmap){
    try{
      return await createImageBitmap(blob,{imageOrientation:'from-image',colorSpaceConversion:'default'});
    }catch{checkAbort(signal)}
  }
  const url=URL.createObjectURL(blob);
  const image=new Image();
  try{
    image.src=url;
    await image.decode();
    checkAbort(signal);
    return {source:image,width:image.naturalWidth,height:image.naturalHeight,
      close(){image.removeAttribute('src');URL.revokeObjectURL(url)}};
  }catch{
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
    checkAbort(signal);
    throw new Error(decodeError);
  }
}

function encodeCanvas(canvas,quality){return new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality))}

function clipSegments(bytes,segments,end=bytes.length){
  const chunks=[];
  let start=0;
  for(const [from,to] of segments){chunks.push(bytes.subarray(start,from));start=to}
  chunks.push(bytes.subarray(start,end));
  return chunks;
}

let preparing=false;
export async function prepareUploadPhoto(file,{signal,preview,identify,onSnapshot}={}){
  checkAbort(signal);
  if(preparing)throw new Error('한 번에 한 장씩 확인할 수 있습니다. 앞선 사진 확인이 끝나면 다시 선택해 주세요.');
  const {size,name}=file;
  if(size>sourceBytes)throw new Error(sizeError);
  preparing=true;
  let decoded,canvas,bitmap;
  try{
    let bytes;
    try{
      bytes=new Uint8Array(await file.arrayBuffer());
      if(bytes.length!==size)throw new Error('changed selection');
    }catch{
      checkAbort(signal);
      throw new Error(`선택한 사진을 읽을 수 없습니다. 사진을 다시 선택해 주세요. ${photoRetryHint}`);
    }finally{
      onSnapshot?.();
    }
    checkAbort(signal);
    const plan=uploadPhotoPlan(bytes);
    const fingerprint=identify?await identify(bytes):undefined;
    checkAbort(signal);
    let upload;
    if(plan.convert){
      try{
        decoded=await decodeNative(new Blob(clipSegments(bytes,plan.strip,plan.end),{type:plan.kind==='heic'?'image/heic':'image/jpeg'}),signal);
      }catch(error){
        if((import.meta.env?.MODE!=='heic-private'&&import.meta.env?.MODE!=='heic-service'&&import.meta.env?.MODE!=='heic-service-validation')||plan.kind!=='heic'||error.message!==decodeError)throw error;
        checkAbort(signal);
        const controller='/_locker-heic/controller.mjs';
        const {decodePrivateHeic}=await import(/* @vite-ignore */ controller);
        try{
          decoded=await decodePrivateHeic(bytes.subarray(0,plan.end),signal);
        }catch(failure){
          checkAbort(signal);
          throw new Error(`${failure.message} ${photoRetryHint}`);
        }
      }
      checkAbort(signal);
      dimensionsAllowed(decoded.width,decoded.height);
      const scale=Math.min(1,2048/Math.max(decoded.width,decoded.height));
      canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(decoded.width*scale));
      canvas.height=Math.max(1,Math.round(decoded.height*scale));
      const context=canvas.getContext('2d',{colorSpace:'srgb',alpha:false});
      if(!context)throw new Error(decodeError);
      context.fillStyle='#fff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(decoded.source??decoded,0,0,canvas.width,canvas.height);
      decoded.close();
      decoded=null;
      let encoded=await encodeCanvas(canvas,.87);
      checkAbort(signal);
      if(encoded?.size>serverBytes)encoded=await encodeCanvas(canvas,.72);
      checkAbort(signal);
      if(!encoded||encoded.type!=='image/jpeg'||encoded.size>serverBytes)throw new Error('사진을 5 MB 이하 JPG로 변환하지 못했습니다.');
      const output=new Uint8Array(await encoded.arrayBuffer());
      const result=jpegInfo(output,true);
      checkAbort(signal);
      if(result.end!==output.length||result.width!==canvas.width||result.height!==canvas.height)throw invalid();
      validatePrimaryJpeg(output,result,invalid);
      // Canvas contains upright sRGB/SDR pixels. Drop every application/comment
      // segment from the encoder output, including any color or device metadata.
      upload=new File(clipSegments(output,result.metadata),'photo.jpg',{type:'image/jpeg'});
    }else{
      upload=new File([bytes],name,{type:'image/png'});
    }
    if(preview)bitmap=await preview(upload);
    checkAbort(signal);
    return {file:upload,converted:plan.convert,fingerprint,bitmap};
  }catch(error){
    bitmap?.close();
    throw error;
  }finally{
    decoded?.close();
    if(canvas){canvas.width=0;canvas.height=0}
    preparing=false;
  }
}
