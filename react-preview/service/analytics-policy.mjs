export function isPublicEntryUrl(value) {
  try {
    const url=new URL(value,'https://secret-locker.invalid');
    return url.pathname==='/'&&!url.search&&!url.hash;
  } catch {
    return false;
  }
}

export function sanitizePublicEntryEvent(event,{eligible,currentUrl,referrer}) {
  if(!eligible||event?.type!=='pageview'||!isPublicEntryUrl(currentUrl))return null;
  try {
    const current=new URL(currentUrl);
    if(referrer&&new URL(referrer).origin!==current.origin)return null;
    const eventUrl=new URL(event.url,current.origin);
    if(eventUrl.origin!==current.origin||!isPublicEntryUrl(eventUrl.href))return null;
    return {type:'pageview',url:`${current.origin}/`};
  } catch {
    return null;
  }
}
