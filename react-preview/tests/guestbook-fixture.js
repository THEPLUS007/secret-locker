import {periods} from './letter-fixture.js';
import {memberNames} from './member-name-fixture.js';
// In-memory guestbook RPC responses for the service-test build.
const entries=new Map();
const receipts=new Set();
const requests=[];
let failList=false;
let failSubmit=false;
let listDelay=0;
let delayed=false;
let ackDelay=0;
let ackPending=false;
const ok=data=>({data,error:null,status:200});
const deny=()=>({data:null,error:{code:'42501'},status:403});
const retryable=()=>({data:null,error:{code:'synthetic_network_error'},status:500});
const compare=(a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id);

export const failGuestbookList=()=>{failList=true};
export const loseGuestbookAck=()=>{failSubmit=true};
export const delayGuestbookList=ms=>{listDelay=ms};
export const guestbookListPending=()=>delayed;
export const guestbookRequests=()=>requests.slice();
export const delayGuestbookAck=ms=>{ackDelay=ms};
export const guestbookAckPending=()=>ackPending;
export function seedLegacyGuestbook(locker,body='가상 기존 방명록',visibility='group'){
  const id=crypto.randomUUID();
  entries.set(id,{id,body,visibility,lockerId:locker.id,authorMembership:null,createdAt:new Date().toISOString()});
  return id;
}

export async function guestbookRpc(name,args,account,locker){
  if(!locker||!account)return deny();
  const owner=locker.owner===account;
  const member=locker.members.includes(account);
  const instance=periods(locker).get(account);
  const isOwn=row=>member&&row?.authorMembership===instance;
  const authorName=row=>{
    if(!row.authorMembership)return '기존 작성자';
    if(![...periods(locker).values()].includes(row.authorMembership))return '이전 그룹원';
    return memberNames.get(row.authorMembership)||'그룹원';
  };
  if(name==='locker_guestbook_submit'){
    if(!member)return deny();
    const {p_request_id:requestId,p_visibility:visibility='owner',p_body:body}=args;
    const key=[locker.id,account,requestId].join(':');
    requests.push(requestId);
    if(!receipts.has(key)){
      receipts.add(key);
      const id=crypto.randomUUID();
      entries.set(id,{id,body,visibility,lockerId:locker.id,authorMembership:instance,createdAt:new Date().toISOString()});
    }
    if(failSubmit){failSubmit=false;return retryable()}
    if(ackDelay){
      const delay=ackDelay;
      ackDelay=0;
      ackPending=true;
      await new Promise(resolve=>setTimeout(resolve,delay));
      ackPending=false;
    }
    return ok({ok:true});
  }
  if(name==='locker_guestbook_delete'){
    const entry=entries.get(args.p_entry_id);
    if(entry?.lockerId!==locker.id||(!owner&&!isOwn(entry)))return deny();
    entries.delete(args.p_entry_id);
    return ok({ok:true});
  }
  if(name!=='locker_guestbook_list_v2'||(!owner&&!member))return deny();
  if(failList){failList=false;return retryable()}
  const cursor={id:args.p_before_id,createdAt:args.p_before_created_at};
  const rows=[...entries.values()].filter(row=>row.lockerId===locker.id&&(owner||row.visibility==='group'||isOwn(row))
    &&(!cursor.id||compare(row,cursor)>0)).sort(compare).slice(0,30)
    .map(row=>({id:row.id,body:row.body,visibility:row.visibility,createdAt:row.createdAt,
      canDelete:owner||isOwn(row),authorName:authorName(row)}));
  if(listDelay){
    const delay=listDelay;
    listDelay=0;
    delayed=true;
    await new Promise(resolve=>setTimeout(resolve,delay));
    delayed=false;
  }
  return ok(rows);
}
