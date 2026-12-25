import React,{useCallback,useLayoutEffect,useRef} from 'react';
import {Analytics} from '@vercel/analytics/react';
import {sanitizePublicEntryEvent} from './analytics-policy.mjs';

export default function PublicEntryAnalytics({enabled,eligible}){
  const active=useRef(false);
  useLayoutEffect(()=>{
    active.current=enabled&&eligible;
    return ()=>{active.current=false};
  },[enabled,eligible]);
  const beforeSend=useCallback(event=>sanitizePublicEntryEvent(event,{
    eligible:active.current,
    currentUrl:window.location.href,
    referrer:document.referrer,
  }),[]);
  if(!enabled||!eligible)return null;
  return <Analytics mode="production" beforeSend={beforeSend}/>;
}
