import {Buffer} from 'node:buffer';
import {ImageInputError, ImageSizeError, isPng, limitedBytes, maxPhotoBytes, previewPng} from './png.mjs';
import {isJpeg, previewJpeg, stripSamsungJpegTrailer} from './jpeg.mjs';

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const imageReasons = new Set(['invalid_data','jpeg_dimensions','jpeg_pixels','jpeg_variant','png_dimensions','png_variant']);
const cors = {
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type, x-locker-id, x-request-id, x-photo-title, x-door-frame',
  'access-control-expose-headers': 'retry-after',
  'cache-control': 'no-store',
};
// Unconfigured deployments retain the existing behavior during rollout.
// Once configured, only canonical HTTPS origins are accepted. The browser's
// Origin is separate from the JWT and RPC checks used for authorization.
function configuredOrigins(value){
  if(value===undefined)return undefined;
  if(typeof value!=='string'||value.length>8192)throw new Error('Invalid media origin configuration');
  const origins=value.split(',').map(origin=>origin.trim());
  if(origins.length>32)throw new Error('Invalid media origin configuration');
  for(const origin of origins){
    let url;
    try{url=new URL(origin)}catch{throw new Error('Invalid media origin configuration')}
    if(url.protocol!=='https:'||url.origin!==origin||url.hostname.includes('*')){
      throw new Error('Invalid media origin configuration');
    }
  }
  return new Set(origins);
}

function doorFrame(header) {
  if (header.length > 160) return null;
  try {
    const value = JSON.parse(header);
    if (!value || Object.keys(value).length !== 4) return null;
    const {x,y,zoom,revision} = value;
    if (![x,y,zoom].every(Number.isFinite) || Math.abs(x)>1 || Math.abs(y)>1 ||
        zoom<1 || zoom>3 || !Number.isSafeInteger(revision) || revision<1) return null;
    return {x,y,zoom,revision};
  } catch { return null; }
}

function doorReceipt(data) {
  return data && Object.keys(data).length===1 && Number.isSafeInteger(data.revision) && data.revision>0;
}

// Stream hex bytea as JSON without retaining multiple copies of a payload
// that can exceed 10 MB after hex encoding.
function storageBody(ids,original,preview) {
  const prefix = JSON.stringify(ids).slice(0,-1);
  function* chunks() {
    yield Buffer.from(prefix);
    for (const [key,bytes] of [['p_original',original],['p_preview',preview]]) {
      yield Buffer.from(`,"${key}":"\\\\x`);
      for (let offset = 0; offset < bytes.byteLength; offset += 32768) {
        const chunk = bytes.subarray(offset,offset+32768);
        yield Buffer.from(Buffer.from(chunk.buffer,chunk.byteOffset,chunk.byteLength).toString('hex'));
      }
      yield Buffer.from('"');
    }
    yield Buffer.from('}');
  }
  const parts = chunks();
  return new ReadableStream({
    pull(controller) {
      const {done,value} = parts.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
}

export function photoHandler({url, publicKey, serviceKey, decodeJpeg, allowedOrigins, transport = fetch}) {
  const rpc = (name, apikey, authorization, body) => transport(new URL('/rest/v1/rpc/' + name, url), {
    method: 'POST',
    headers: {apikey, authorization, 'content-type': 'application/json'},
    body,
    ...(typeof body === 'string' ? {} : {duplex:'half'}),
    redirect: 'error',
  });
  const allowed=configuredOrigins(allowedOrigins);
  return async request => {
    const origin=request.headers.get('origin');
    const headers={...cors,vary:'Origin'};
    if(allowed===undefined)headers['access-control-allow-origin']='*';
    else if(allowed.has(origin))headers['access-control-allow-origin']=origin;
    const reply=(status,payload,extra={})=>Response.json(payload,{status,headers:{...headers,...extra}});
    if(allowed!==undefined&&origin!==null&&!allowed.has(origin))return reply(403,{code:'origin'});
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (request.method !== 'POST') return reply(405,{code:'method'});
    if (!url || !publicKey || !serviceKey) return reply(503,{code:'unconfigured'});
    const auth = request.headers.get('authorization');
    const locker = request.headers.get('x-locker-id');
    const submission = request.headers.get('x-request-id');
    if (!auth?.startsWith('Bearer ')) return reply(401,{code:'session'});
    if (!id.test(locker ?? '') || !id.test(submission ?? '')) return reply(400,{code:'input'});
    if (Number(request.headers.get('content-length')) > maxPhotoBytes) return reply(413,{code:'size'});

    const frameHeader = request.headers.get('x-door-frame');
    const encodedTitle = request.headers.get('x-photo-title');
    const frame = frameHeader === null ? null : doorFrame(frameHeader);
    if (frameHeader !== null && (!frame || encodedTitle !== null)) return reply(400,{code:'frame'});

    try {
      if (frame) {
        const prior = await rpc('locker_door_photo_receipt',publicKey,auth,JSON.stringify({
          p_locker_id:locker,p_request_id:submission,
        }));
        if ([401,403].includes(prior.status)) return reply(prior.status,{code:'denied'});
        if (!prior.ok) return reply(502,{code:'storage'});
        const receipt = await prior.json();
        if (doorReceipt(receipt)) return reply(200,receipt);
        if (receipt !== null) return reply(502,{code:'storage'});
      }
      const check = await rpc(frame ? 'locker_door_photo_scope' : 'locker_album_upload_scope',publicKey,auth,JSON.stringify({
        p_locker_id:locker,...(frame ? {p_expected_revision:frame.revision} : {}),
      }));
      if (check.status === 401 || check.status === 403) return reply(check.status,{code:'denied'});
      if (frame && (check.status===409 || check.status===400)) {
        const failure=await check.json();
        if (failure?.code==='40001') return reply(409,{code:'revision'});
      }
      if (!check.ok) return reply(502,{code:'storage'});
      const scope = await check.json();
      if (Number.isInteger(scope?.retryAfter) && scope.retryAfter >= 1 && scope.retryAfter <= 60) {
        return reply(429,{code:'rate_limited'},{'retry-after':String(scope.retryAfter)});
      }
      // Require the matching DB limits and admission contract before decoding.
      if (scope?.admitted !== true || scope.mediaVersion !== 2 || !id.test(scope.authorId ?? '') || !id.test(scope.periodId ?? '') || (frame && scope.periodId.toLowerCase()!==locker.toLowerCase())) {
        return reply(502,{code:'storage'});
      }
      let title;
      if (encodedTitle !== null) {
        try {
          if (encodedTitle.length > 480) return reply(400,{code:'title'});
          const suppliedTitle = decodeURIComponent(encodedTitle);
          title = suppliedTitle.trim();
          if (Array.from(title).length > 40 || /[\p{Cc}\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(suppliedTitle)) {
            return reply(400,{code:'title'});
          }
        } catch {
          return reply(400,{code:'title'});
        }
      }
      let original, preview;
      try {
        original = await limitedBytes(request.body,maxPhotoBytes);
      } catch (error) {
        return error instanceof ImageSizeError ? reply(413,{code:'size'}) : reply(422,{code:'image',reason:'read_failed'});
      }
      if (!original.length) return reply(422,{code:'image',reason:'invalid_data'});
      const jpeg = isJpeg(original);
      if (!jpeg && !isPng(original)) return reply(422,{code:'image',reason:'unsupported_format'});
      try {
        // Keep the primary JPEG for private review, without a Samsung trailer or its gain map.
        if (jpeg) original = stripSamsungJpegTrailer(original);
        preview = await (jpeg ? previewJpeg(original,decodeJpeg,frame) : previewPng(original,frame));
      } catch (error) {
        const reason = error instanceof ImageInputError && imageReasons.has(error.reason)
          ? error.reason : 'decode_failed';
        return reply(422,{code:'image',reason});
      }
      const storageRpc = frame ? 'locker_door_photo_store'
        : title === undefined ? 'locker_album_store_verified' : 'locker_album_store_named';
      const result = await rpc(storageRpc,serviceKey,'Bearer ' + serviceKey,storageBody({
        p_locker_id:locker,p_author_id:scope.authorId,p_request_id:submission,
        ...(frame ? {p_expected_revision:frame.revision} : {p_period_id:scope.periodId}),
        ...(title === undefined ? {} : {p_title:title}),
      },original,preview));
      const data = await result.json();
      if (result.status === 403) return reply(403,{code:'denied'});
      if (data?.code === 'P0001' && data.message === 'album full') return reply(409,{code:'full'});
      if (frame) {
        if (data?.code === '40001') return reply(409,{code:'revision'});
        return result.ok && doorReceipt(data) ? reply(200,data) : reply(502,{code:'storage'});
      }
      if (!result.ok || !id.test(data?.id ?? '') || !['pending','approved','rejected','deleted'].includes(data.status)) {
        return reply(502,{code:'storage'});
      }
      return reply(200,{id:data.id,status:data.status,...(title === undefined ? {} : {titleAccepted:true})});
    } catch {
      return reply(502,{code:'storage'});
    }
  };
}
