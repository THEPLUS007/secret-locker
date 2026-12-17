import {isInviteToken} from './rpc.mjs';
import {oauthReturnUrl} from './oauth-return.mjs';
const key='locker-pending-invite-v1';
// The fragment is never sent by navigation. Keep only a same-tab transient
// copy across PKCE's redirect; do not put it in localStorage or query strings.
export function captureInvite(href,storage,replace){
  const url=new URL(href);
  if(url.hash.startsWith('#invite=')){
    const token=url.hash.slice(8);url.hash='';replace(url.href);
    try{if(isInviteToken(token))storage.setItem(key,token);else storage.removeItem(key)}catch{}
    return isInviteToken(token)?token:null;
  }
  try{const token=storage.getItem(key);return isInviteToken(token)?token:null}catch{return null}
}
export function forgetInvite(storage){try{storage.removeItem(key)}catch{}}
export function inviteLink(href,token){if(!isInviteToken(token))throw new Error('유효한 초대 링크가 아닙니다.');const url=new URL(oauthReturnUrl(href));url.hash='invite='+token;return url.href;}
