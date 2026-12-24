import { decodeAlbumJpeg } from './jpeg-codec.ts';
import { photoHandler } from './handler.mjs';

Deno.serve(photoHandler({
  allowedOrigins: Deno.env.get('LOCKER_MEDIA_ALLOWED_ORIGINS'),
  decodeJpeg: decodeAlbumJpeg,
  url: Deno.env.get('SUPABASE_URL'),
  publicKey: Deno.env.get('SUPABASE_ANON_KEY'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
