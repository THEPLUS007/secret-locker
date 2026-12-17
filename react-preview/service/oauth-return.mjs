// Use only the browser's current document URL. OAuth returns to the same
// origin and mount path, never to a query-supplied return target or locker ID.
export function oauthReturnUrl(href){
  const url=new URL(href);
  const loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))throw new Error('Google 로그인은 HTTPS 또는 로컬 루프백에서만 가능합니다.');
  if(url.username||url.password||!url.pathname.startsWith('/')||url.pathname.startsWith('//')||/%(?:2f|5c)/i.test(url.pathname))throw new Error('Google 로그인 반환 경로를 확인할 수 없습니다.');
  url.search='';url.hash='';
  return url.href;
}
