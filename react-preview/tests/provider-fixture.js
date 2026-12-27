import {frameRpc,frameUpload} from './door-frame-fixture.js';
import {albumAckPending,albumRequests,albumRpc,albumUpload,holdAlbumAck,limitAlbumUpload,loseAlbumAck,releaseAlbumAck} from './album-fixture.js';
import {delayGuestbookAck,delayGuestbookList,guestbookAckPending,failGuestbookList,guestbookListPending,guestbookRequests,guestbookRpc,loseGuestbookAck,seedLegacyGuestbook} from './guestbook-fixture.js';
import {delayDiaryRead,diaryReadPending,diaryRpc,failDiaryRead,seedMigratedDiary} from './diary-fixture.js';
import {delayLetterRead,failLetterList,letterReadPending,letterRpc,periods,setLetterMembers} from './letter-fixture.js';
import {memberNames} from './member-name-fixture.js';
// Only selected by the separate service-test Vite alias; not a deployed login.
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002',C='10000000-0000-4000-8000-000000000003',L='20000000-0000-4000-8000-000000000001';
let user=null,delay=0,seq=2;const subscribers=new Set(),data=new Map([[L,{id:L,owner:A,members:[B],draft:null,revision:0,shared:null,sharedRevision:null}]]),lifecycles=new Map([[L,{retentionDays:365,expiresAt:new Date(Date.now()+365*86400000).toISOString(),graceEndsAt:new Date(Date.now()+395*86400000).toISOString(),state:'active',canExtend:true}]]),deletionReceipts=new Map();
const session=()=>user?{user:{id:user}}:null;
function switchTo(id){user=id;for(const cb of subscribers)cb(id?'SIGNED_IN':'SIGNED_OUT',session());}
const ok=data=>({data,error:null,status:200});const deny=()=>({data:null,error:{code:'42501'},status:403});const clone=x=>JSON.parse(JSON.stringify(x));
function memberNameRpc(name,args,id,row){
 if(!id)return {data:null,error:{code:'PGRST301'},status:401};
 if(!row||row.owner!==id&&!row.members.includes(id))return deny();
 const visible=row.owner===id?row.members:[id];
 const rows=visible.map(member=>{const instanceId=periods(row).get(member);return {id:member,instanceId,name:memberNames.get(instanceId)??null}});
 if(name==='locker_member_names')return ok(rows);
 const member=rows.find(row=>row.id===args.p_member_id&&row.instanceId===args.p_instance_id);
 if(!member)return deny();
 memberNames.set(member.instanceId,args.p_name);
 return ok({...member,name:args.p_name});
}
function read(row,id){if(!row)return deny();if(row.owner===id)return ok({id:row.id,role:'owner',draft:row.draft,revision:row.revision,sharedRevision:row.sharedRevision,members:row.members});if(row.members.includes(id)&&row.shared)return ok({id:row.id,role:'member',draft:row.shared,revision:row.sharedRevision});return deny();}
// Synthetic invitation DB only; never selected by the production alias.
const invites=new Map(),links=new Map(),applications=new Map();let inviteSeq=1,revokeCalls=0;
let queueHold,releaseQueue,createHold,releaseCreate;
function holdInviteResponse(kind){
 if(kind==='queue')queueHold=new Promise(resolve=>{releaseQueue=resolve});
 else createHold=new Promise(resolve=>{releaseCreate=resolve});
}
function releaseInviteResponse(kind){
 if(kind==='queue'){releaseQueue?.();releaseQueue=null;}
 else{releaseCreate?.();releaseCreate=null;}
}
async function replaceInviteInOtherSession(){
 const link=[...links.values()].find(value=>value.lockerId===L&&!value.revoked);
 if(link)await inviteRpc('locker_invite_link_revoke',{p_locker_id:L,p_link_id:link.id},A);
 await inviteRpc('locker_invite_link_create',{p_locker_id:L},A);
}

function seedInviteHistory(){
 for(let i=0;i<26;i++){
   const id=`31000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
   invites.set(id,{id,lockerId:L,recipientId:i===0?C:A,status:'revoked',expiresAt:new Date(Date.now()-86400000).toISOString()});
 }
}
const hashToken=async token=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
async function inviteRpc(name,args,id){
 if(!id)return {data:null,error:{code:'PGRST301'},status:401};
 if(name==='locker_invite_request'){const h=await hashToken(args.p_token),v=[...invites.values()].find(i=>i.hash===h&&i.recipientId===id);if(!v||!['issued','pending'].includes(v.status)||Date.parse(v.expiresAt)<=Date.now()||data.get(v.lockerId).members.includes(id))return deny();v.status='pending';return ok({status:'pending'})}
 if(name==='locker_invite_apply'){
   const hash=await hashToken(args.p_token);
   const link=[...links.values()].find(value=>value.hash===hash);
   if(!link){const legacy=await inviteRpc('locker_invite_request',args,id);return legacy.error?legacy:ok({status:'pending',code:null});}
   const locker=data.get(link.lockerId);
   if(!locker||locker.owner===id||locker.members.includes(id)||link.revoked||Date.parse(link.expiresAt)<=Date.now())return deny();
   const previous=[...applications.values()].find(item=>item.lockerId===locker.id&&item.user===id&&item.status==='pending');
   if(previous)return ok({status:'pending',code:previous.code});
   if([...applications.values()].some(item=>item.link===link.id&&item.user===id&&['rejected','revoked'].includes(item.status)))return deny();
   const application={id:crypto.randomUUID(),lockerId:locker.id,link:link.id,user:id,name:args.p_name,
     code:crypto.randomUUID().replaceAll('-','').slice(0,10),requestedAt:new Date().toISOString(),
     expiresAt:new Date(Date.now()+86400000).toISOString(),status:'pending'};
   applications.set(application.id,application);return ok({status:'pending',code:application.code});
 }
 const row=data.get(args.p_locker_id);if(!row||row.owner!==id)return deny();
 const current=()=>[...links.values()].find(link=>link.lockerId===row.id&&!link.revoked&&Date.parse(link.expiresAt)>Date.now());
 if(name==='locker_invite_link_create'){
   if(current())return {error:{code:'22023'},status:400};
   const token=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''),linkId=crypto.randomUUID(),expiresAt=new Date(Date.now()+86400000).toISOString();
   links.set(linkId,{id:linkId,lockerId:row.id,expiresAt,hash:await hashToken(token)});
   if(createHold){const held=createHold;createHold=null;await held}
   return ok({id:linkId,expiresAt,token});
 }
 if(name==='locker_invite_link_revoke'){
   revokeCalls++;
   const link=current();if(link?.id!==args.p_link_id)return deny();
   link.revoked=true;
   const now=Date.now();
   for(const item of applications.values())if(item.link===link.id&&item.status==='pending'&&Date.parse(item.expiresAt)>now){
     item.status='revoked';item.endedAt=now;
   }
   return ok({status:'revoked'});
 }
 if(name==='locker_invite_queue'){
   const link=current();
   const cutoff=Date.now()-30*86400000;
   const all=[...invites.values(),...applications.values()].reverse()
     .filter(item=>item.lockerId===row.id&&(item.recipientId||(item.endedAt??Date.parse(item.expiresAt))>cutoff))
     .map(item=>({id:item.id,legacy:!!item.recipientId,code:item.code??item.recipientId.slice(-8),
       status:['issued','pending'].includes(item.status)&&Date.parse(item.expiresAt)<=Date.now()?'expired':item.status,
       requestedAt:item.requestedAt??null,expiresAt:item.expiresAt,name:item.name??null}))
     .filter(item=>['issued','pending'].includes(item.status)!==args.p_history&&(!args.p_search||item.code===args.p_search));
   const cursor=args.p_before?all.findIndex(item=>item.id===args.p_before):-1;
   const page=all.slice(cursor+1),limit=args.p_history?20:60;
   const response=ok({link:link?{id:link.id,expiresAt:link.expiresAt}:null,rows:page.slice(0,limit),
     next:args.p_history&&page.length>limit?page[limit-1].id:null});
   if(queueHold&&!args.p_history){const held=queueHold;queueHold=null;await held}
   return response;
 }
 if(name==='locker_invite_application_decide'){
   const item=applications.get(args.p_invite_id),decision=args.p_decision;
   if(!item)return inviteRpc(decision==='revoke'?'locker_invite_revoke':'locker_invite_decide',args,id);
   if(item.lockerId!==row.id||item.status!=='pending')return deny();
   if(decision==='approve'){
     setLetterMembers(row,[...row.members,item.user]);memberNames.set(periods(row).get(item.user),item.name);
   }
   item.status={approve:'approved',reject:'rejected',revoke:'revoked'}[decision];item.endedAt=Date.now();
   return ok({status:item.status});
 }
 if(name==='locker_invite_create'){const recipientId=args.p_recipient_id;if(![A,B,C].includes(recipientId)||recipientId===id||row.members.includes(recipientId))return deny();if([...invites.values()].some(i=>i.lockerId===row.id&&i.recipientId===recipientId&&['issued','pending'].includes(i.status)))return {error:{code:'22023'},status:400};const inviteId=`30000000-0000-4000-8000-${String(inviteSeq++).padStart(12,'0')}`,token=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''),expiresAt=new Date(Date.now()+86400000).toISOString();invites.set(inviteId,{id:inviteId,lockerId:row.id,recipientId,hash:await hashToken(token),status:'issued',expiresAt});return ok({id:inviteId,token,expiresAt})}
 if(name==='locker_invite_list')return ok([...invites.values()].filter(i=>i.lockerId===row.id).map(({id,recipientId,status,expiresAt})=>({id,recipientId,status,expiresAt})));
 if(name==='locker_invite_page'){
   const search=args.p_recipient_search;
   const all=[...invites.values()].reverse()
     .filter(i=>i.lockerId===row.id&&(['issued','pending'].includes(i.status))!==args.p_history)
     .filter(i=>!search||(search.length===8?i.recipientId.slice(-8):i.recipientId)===search);
   const cursor=all.findIndex(i=>i.id===args.p_before);
   if(args.p_before&&cursor<0)return deny();
   const rows=all.slice(cursor+1)
     .sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending'))
     .map(({id,recipientId,status,expiresAt})=>({id,recipientId,status,expiresAt}));
   return ok({rows:rows.slice(0,20),next:args.p_history&&rows.length>20?rows[19].id:null});
 }
 const invite=invites.get(args.p_invite_id);if(!invite||invite.lockerId!==row.id)return deny();
 if(name==='locker_invite_revoke'){if(!['issued','pending'].includes(invite.status))return deny();invite.status='revoked';return ok({status:'revoked'})}
 if(name==='locker_invite_decide'){if(invite.status!=='pending'||Date.parse(invite.expiresAt)<=Date.now())return deny();if(args.p_decision==='approve'){setLetterMembers(row,[...row.members,invite.recipientId]);invite.status='approved'}else if(args.p_decision==='reject')invite.status='rejected';else return deny();return ok({status:invite.status})}
 return deny();
}
export const client={functions:{invoke(name,options){
 if(name!=='locker-photo-media')return deny();
 const row=data.get(options.headers['x-locker-id']);
 return options.headers['x-door-frame']?frameUpload(options,user,row):albumUpload(options,user,row);
}},auth:{getSession:async()=>({data:{session:session()},error:null}),onAuthStateChange(cb){subscribers.add(cb);queueMicrotask(()=>cb('INITIAL_SESSION',session()));return {data:{subscription:{unsubscribe:()=>subscribers.delete(cb)}}}},signInWithOAuth:async(options)=>{if(options.provider!=='google')throw Error('wrong provider');switchTo(A);return {error:null}},signOut:async()=>{switchTo(null);return {error:null}}},async rpc(name,args){const id=user;if(name.startsWith('locker_lifecycle_')){const row=data.get(args.p_locker_id);if(!id||!row||row.owner!==id&&!row.members.includes(id))return deny();if(name==='locker_lifecycle_status')return ok(lifecycles.get(args.p_locker_id)??lifecycles.get(L));if(row.owner!==id)return deny();if(name==='locker_lifecycle_set'||name==='locker_lifecycle_extend'){const previous=lifecycles.get(args.p_locker_id)??lifecycles.get(L);const days=name==='locker_lifecycle_set'?args.p_retention_days:previous.retentionDays;const expires=new Date(Date.now()+days*86400000).toISOString(),graceEnds=new Date(Date.now()+days*86400000+30*86400000).toISOString();const next={retentionDays:days,expiresAt:expires,graceEndsAt:graceEnds,state:'active'};lifecycles.set(args.p_locker_id,{...next,canExtend:true});return ok(next)}if(name==='locker_lifecycle_delete'){const key=args.p_request_id;if(deletionReceipts.has(key))return ok({deleted:true,requestId:key,idempotent:true});deletionReceipts.set(key,args.p_locker_id);data.delete(args.p_locker_id);lifecycles.delete(args.p_locker_id);return ok({deleted:true,requestId:key,idempotent:false})}return deny()}if(name.startsWith('locker_invite_'))return inviteRpc(name,args,id);const row=data.get(args.p_locker_id);if(name.startsWith('locker_member_name'))return memberNameRpc(name,args,id,row);if(name.startsWith('locker_door_photo_'))return frameRpc(name,args,id,row);if(name.startsWith('locker_album_'))return albumRpc(name,args,id,row);if(name.startsWith('locker_guestbook_'))return guestbookRpc(name,args,id,row);if(name.startsWith('locker_diary_'))return diaryRpc(name,args,id,row);if(/^locker_(common|personal)_letter_/.test(name))return letterRpc(name,args,id,row);let result;if(!id)result={data:null,error:{code:'PGRST301'},status:401};else if(name==='locker_list')result=ok([...data.values()].filter(r=>r.owner===id||r.members.includes(id)).map(r=>({id:r.id,role:r.owner===id?'owner':'member',hasShared:!!r.shared})));else if(name==='locker_create_with_retention'){const newId=`20000000-0000-4000-8000-${String(seq++).padStart(12,'0')}`,days=args.p_retention_days;const expires=new Date(Date.now()+days*86400000).toISOString(),graceEnds=new Date(Date.now()+(days+30)*86400000).toISOString();data.set(newId,{id:newId,owner:id,members:[],draft:null,revision:0,shared:null,sharedRevision:null});lifecycles.set(newId,{retentionDays:days,expiresAt:expires,graceEndsAt:graceEnds,state:'active',canExtend:true});result=ok(newId)}else if(name==='locker_create'){const newId=`20000000-0000-4000-8000-${String(seq++).padStart(12,'0')}`;data.set(newId,{id:newId,owner:id,members:[],draft:null,revision:0,shared:null,sharedRevision:null});result=ok(newId)}else if(name==='locker_read')result=read(row,id);else if(!row||row.owner!==id)result=deny();else if(name==='locker_save_draft'){if(args.p_expected_revision!==row.revision)result={error:{code:'40001'},status:409};else{row.draft=clone(args.p_config);row.revision++;result=read(row,id)}}else if(name==='locker_publish'){if(args.p_expected_revision!==row.revision||!row.draft)result={error:{code:'40001'},status:409};else{row.shared=clone(row.draft);row.frameShared=row.frameDraft??null;row.sharedRevision=row.revision;result=read(row,id)}}else if(name==='locker_remove_member'){setLetterMembers(row,row.members.filter(m=>m!==args.p_member_id));result=read(row,id)}else result=deny();const snapshot=clone(result),wait=delay;delay=0;if(wait)await new Promise(r=>setTimeout(r,wait));return snapshot}};
function ageClosedInvite(code){
 const item=[...applications.values()].find(request=>request.code===code&&request.endedAt);
 if(!item)throw Error('Expected a closed fixture application');
 item.endedAt=Date.now()-31*86400000;
}
window.__LOCKER_SERVICE_FIXTURE__={ageClosedInvite,inviteRevokeCalls:()=>revokeCalls,expireInviteInOtherSession(){
 const link=[...links.values()].find(value=>value.lockerId===L&&!value.revoked&&Date.parse(value.expiresAt)>Date.now());
 if(!link)throw Error('Expected an active synthetic link');
 link.expiresAt=new Date(Date.now()-1000).toISOString();
},A,B,C,L,switchTo,exportLocker(){return clone(data.get(L))},restoreLocker(row){data.set(L,clone(row))},setLifecycleReadOnly(){lifecycles.set(L,{retentionDays:365,expiresAt:new Date(Date.now()-86400000).toISOString(),graceEndsAt:new Date(Date.now()+29*86400000).toISOString(),state:'read_only',canExtend:true})},restoreLifecycle(){lifecycles.set(L,{retentionDays:365,expiresAt:new Date(Date.now()+365*86400000).toISOString(),graceEndsAt:new Date(Date.now()+395*86400000).toISOString(),state:'active',canExtend:true})},albumAckPending,albumRequests,holdAlbumAck,limitAlbumUpload,loseAlbumAck,releaseAlbumAck,delayGuestbookAck,guestbookAckPending,delayGuestbookList,failGuestbookList,guestbookListPending,guestbookRequests,loseGuestbookAck,delayDiaryRead,diaryReadPending,failDiaryRead,delayLetterRead,failLetterList,letterReadPending,addMember(id){const row=data.get(L);setLetterMembers(row,[...row.members,id])},delayNext(ms){delay=ms},revoke(){setLetterMembers(data.get(L),[])},restore(){setLetterMembers(data.get(L),[B])},seedInviteHistory,holdInviteResponse,releaseInviteResponse,replaceInviteInOtherSession,inviteResponseWaiting(kind){return kind==='queue'?!!releaseQueue&&!queueHold:!!releaseCreate&&!createHold},async seedLegacyInvite(){return (await inviteRpc('locker_invite_create',{p_locker_id:L,p_recipient_id:B},A)).data.token},resetInvites(){setLetterMembers(data.get(L),[]);invites.clear();links.clear();applications.clear()}};
window.__LOCKER_SERVICE_FIXTURE__.seedLegacyGuestbook=(body,visibility='group')=>seedLegacyGuestbook(data.get(L),body,visibility);
window.__LOCKER_SERVICE_FIXTURE__.seedMigratedDiary=()=>seedMigratedDiary(data.get(L));
window.__LOCKER_SERVICE_FIXTURE__.setMemberName=(id,name)=>{
  const instance=periods(data.get(L)).get(id);
  if(!instance)throw new Error('member has no active synthetic membership');
  memberNames.set(instance,name);
};
