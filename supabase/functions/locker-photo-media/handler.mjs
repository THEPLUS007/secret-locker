import {Buffer} from 'node:buffer';
import {ImageInputError, ImageSizeError, isPng, limitedBytes, maxPhotoBytes, previewPng} from './png.mjs';
import {isJpeg, previewJpeg} from './jpeg.mjs';

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const imageReasons = new Set(['invalid_data','jpeg_dimensions','jpeg_pixels','jpeg_variant','png_dimensions','png_variant']);
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type, x-locker-id, x-request-id, x-photo-title',
  'access-control-expose-headers': 'retry-after',
  'cache-control': 'no-store',
};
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

export function photoHandler({url, publicKey, serviceKey, decodeJpeg, transport = fetch}) {
  const rpc = (name, apikey, authorization, body) => transport(new URL('/rest/v1/rpc/' + name, url), {
    method: 'POST',
    headers: {apikey, authorization, 'content-type': 'application/json'},
    body,
    ...(typeof body === 'string' ? {} : {duplex:'half'}),
    redirect: 'error',
  });
  const reply = (status, payload, headers = {}) => Response.json(payload, {status, headers:{...cors,...headers}});
  return async request => {
    if (request.method === 'OPTIONS') return new Response(null, {status:204, headers:cors});
    if (request.method !== 'POST') return reply(405,{code:'method'});
    if (!url || !publicKey || !serviceKey) return reply(503,{code:'unconfigured'});
    const auth = request.headers.get('authorization');
    const locker = request.headers.get('x-locker-id');
    const submission = request.headers.get('x-request-id');
    if (!auth?.startsWith('Bearer ')) return reply(401,{code:'session'});
    if (!id.test(locker ?? '') || !id.test(submission ?? '')) return reply(400,{code:'input'});
    if (Number(request.headers.get('content-length')) > maxPhotoBytes) return reply(413,{code:'size'});

    try {
      const check = await rpc('locker_album_upload_scope',publicKey,auth,JSON.stringify({p_locker_id:locker}));
      if (check.status === 401 || check.status === 403) return reply(check.status,{code:'denied'});
      if (!check.ok) return reply(502,{code:'storage'});
      const scope = await check.json();
      if (Number.isInteger(scope?.retryAfter) && scope.retryAfter >= 1 && scope.retryAfter <= 60) {
        return reply(429,{code:'rate_limited'},{'retry-after':String(scope.retryAfter)});
      }
      // Require the matching DB limits and admission contract before decoding.
      if (scope?.admitted !== true || scope.mediaVersion !== 2 || !id.test(scope.authorId ?? '') || !id.test(scope.periodId ?? '')) {
        return reply(502,{code:'storage'});
      }
      const encodedTitle = request.headers.get('x-photo-title');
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
        preview = await (jpeg ? previewJpeg(original,decodeJpeg) : previewPng(original));
      } catch (error) {
        const reason = error instanceof ImageInputError && imageReasons.has(error.reason)
          ? error.reason : 'decode_failed';
        return reply(422,{code:'image',reason});
      }
      const storageRpc = title === undefined ? 'locker_album_store_verified' : 'locker_album_store_named';
      const result = await rpc(storageRpc,serviceKey,'Bearer ' + serviceKey,storageBody({
        p_locker_id:locker,p_author_id:scope.authorId,p_period_id:scope.periodId,p_request_id:submission,
        ...(title === undefined ? {} : {p_title:title}),
      },original,preview));
      const data = await result.json();
      if (result.status === 403) return reply(403,{code:'denied'});
      if (data?.code === 'P0001' && data.message === 'album full') return reply(409,{code:'full'});
      if (!result.ok || !id.test(data?.id ?? '') || !['pending','approved','rejected','deleted'].includes(data.status)) {
        return reply(502,{code:'storage'});
      }
      return reply(200,{id:data.id,status:data.status,...(title === undefined ? {} : {titleAccepted:true})});
    } catch {
      return reply(502,{code:'storage'});
    }
  };
}
