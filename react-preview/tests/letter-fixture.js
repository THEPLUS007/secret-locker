// Synthetic, in-memory data selected only by the service-test provider.
const drafts=new Map();
const publications=new Map();
const membershipPeriods=new WeakMap();
export function periods(locker){
  if(!membershipPeriods.has(locker)){
    membershipPeriods.set(locker,new Map(locker.members.map(id=>[id,crypto.randomUUID()])));
  }
  return membershipPeriods.get(locker);
}
export function setLetterMembers(locker,members){
  const previous=periods(locker);
  membershipPeriods.set(locker,new Map(members.map(id=>[id,previous.get(id)??crypto.randomUUID()])));
  locker.members=members;
}
let readDelay=0;
let delayedReadPending=false;
let failedList=false;
const ok=data=>({data,error:null,status:200});
const denied=()=>({data:null,error:{code:'42501'},status:403});
const conflict=()=>({data:null,error:{code:'40001'},status:409});
const listFields=({id,title,revision})=>({id,title,revision});
const address=(kind,locker,id)=>[kind,locker,id].join(':');

export function delayLetterRead(ms){readDelay=ms}
export function letterReadPending(){return delayedReadPending}
export function failLetterList(){failedList=true}

export async function letterRpc(name,args,account,locker){
  const [,kind,action]=/^locker_(common|personal)_letter_(.+)$/.exec(name);
  if(!locker)return denied();
  const owner=locker.owner===account;
  const member=locker.members.includes(account);
  const key=address(kind,locker.id,args.p_letter_id);
  const draft=drafts.get(key);
  const publication=publications.get(key);
  const active=row=>!!row&&periods(locker).get(row.recipientId)===row.period;
  const inLocker=rows=>[...rows.entries()].filter(([k])=>k.startsWith(address(kind,locker.id,''))).map(([,r])=>r);
  function draftFields(row){
    const sent=publications.get(address(kind,locker.id,row.id));
    return {...listFields(row),publishedRevision:sent?.revision??null,
      ...(kind==='personal'?{recipientId:row.recipientId,recipientActive:active(row),publicationRevoked:!!sent&&!active(sent)}:{})};
  }

  if(action==='draft_list'||action==='draft_list_status')return owner?ok(inLocker(drafts).map(draftFields)):denied();
  if(action==='draft_read'||action==='draft_read_status')return owner&&draft?ok({...draftFields(draft),body:draft.body}):denied();
  if(action==='save_draft'){
    if(!owner||(kind==='personal'&&!locker.members.includes(args.p_recipient_id)))return denied();
    const revision=draft?.revision??0;
    if((args.p_letter_id&&!draft)||revision!==args.p_expected_revision)return conflict();
    const id=args.p_letter_id??crypto.randomUUID();
    drafts.set(address(kind,locker.id,id),{id,title:args.p_title,body:args.p_body,recipientId:args.p_recipient_id,period:kind==='personal'?periods(locker).get(args.p_recipient_id):null,revision:revision+1});
    return ok({id,revision:revision+1});
  }
  if(action==='publish'){
    if(!owner||!draft||(kind==='personal'&&!active(draft)))return denied();
    if(draft.revision!==args.p_expected_revision)return conflict();
    publications.set(key,{...draft});
    return ok({id:draft.id,revision:draft.revision});
  }
  if(action==='delete'){
    if(!owner||kind!=='personal'||!draft)return denied();
    if(draft.revision!==args.p_expected_revision)return conflict();
    drafts.delete(key);
    publications.delete(key);
    return ok({deleted:true});
  }
  if(!member)return denied();
  const visible=row=>row&&(kind==='common'||(row.recipientId===account&&active(row)));
  if(action==='list'){
    if(failedList){failedList=false;return {data:null,error:{code:'synthetic_network_error'},status:500}}
    return ok(inLocker(publications).filter(visible).map(listFields));
  }
  if(action==='read'){
    const response=visible(publication)?ok({...listFields(publication),body:publication.body}):denied();
    const ms=readDelay;
    readDelay=0;
    if(ms){
      delayedReadPending=true;
      await new Promise(resolve=>setTimeout(resolve,ms));
      delayedReadPending=false;
    }
    return response;
  }
  return denied();
}
