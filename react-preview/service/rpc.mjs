// The server, not the UI or the requested locker id, determines access and role.
export const isId=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export const isInviteCode=value=>typeof value==='string'&&/^(?:[a-f0-9]{8}|[a-f0-9]{10})$/i.test(value);
export const isInviteToken=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
export const validMemberName=value=>typeof value==='string'&&value.length>0&&Array.from(value).length<=24&&
 value.trim()===value&&!/[\u0000-\u001f\u007f-\u009f<>\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(value);
const lifecycleDays=[30,90,180,365];
const lifecycleRow=row=>exact(row,['retentionDays','expiresAt','graceEndsAt','state','canExtend'])&&
 lifecycleDays.includes(row.retentionDays)&&dateValue(row.expiresAt)&&dateValue(row.graceEndsAt)&&
 ['active','read_only','expired','deleted'].includes(row.state)&&typeof row.canExtend==='boolean';
const inviteStatuses=['issued','pending','approved','rejected','revoked','expired'];
const inviteMeta=value=>exact(value,['id','expiresAt'])&&isId(value.id)&&dateValue(value.expiresAt);
const inviteRow=row=>exact(row,['id','name','code','requestedAt','expiresAt','legacy','status'])&&
 isId(row.id)&&isInviteCode(row.code)&&typeof row.legacy==='boolean'&&dateValue(row.expiresAt)&&
 inviteStatuses.includes(row.status)&&(row.legacy?row.name===null&&row.requestedAt===null&&row.code.length===8:
   validMemberName(row.name)&&dateValue(row.requestedAt)&&row.code.length===10&&row.status!=='issued');
const dateValue=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const rev=x=>Number.isSafeInteger(x)&&x>=0;
const fields=['title','albumTitle','theme','nameplate','clothes','cap','visibility'];
const items=['letter','album','guest','diary'];
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const text=(s,n,empty=false)=>typeof s==='string'&&Array.from(s).length<=n&&(empty||!!s)&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s);
export function validConfig(d){return exact(d,fields)&&text(d.title,28)&&text(d.albumTitle,16)&&text(d.nameplate,3,true)&&['paper','sage','mist'].includes(d.theme)&&typeof d.clothes==='boolean'&&typeof d.cap==='boolean'&&exact(d.visibility,items)&&items.every(k=>typeof d.visibility[k]==='boolean');}
export function cleanConfig(d){const c=Object.fromEntries(fields.map(k=>[k,d[k]]));if(!validConfig(c))throw new ServiceError('input','제목·이름표·소품 설정을 다시 확인해 주세요. 이름표는 세 문자까지입니다.');return c;}
export const makerConfig=d=>({...d,nameImage:'',photoImage:''});
export const sameConfig=(a,b)=>a===b||!!a&&!!b&&fields.every(k=>k==='visibility'?items.every(i=>a.visibility[i]===b.visibility[i]):a[k]===b[k]);
export class ServiceError extends Error{constructor(kind,message){super(message);this.kind=kind;}}
const invalid=()=>new ServiceError('response','서버 응답을 확인할 수 없어 내용을 열지 않았습니다.');
const diaryDateConflict='diary publication date already exists';
function failure(error,status){if(error?.code==='42501'||status===403||status===404)return new ServiceError('denied','이 관물대에 접근할 수 없거나 아직 공유되지 않았습니다.');if(status===401||error?.code==='PGRST301'||error?.code==='PGRST303')return new ServiceError('session','로그인 확인에 실패했습니다. 다시 로그인해 주세요.');if(error?.code==='40001')return new ServiceError('conflict','저장 버전이 바뀌었습니다. 관물대를 다시 열어 주세요.');if(error?.code==='22023'&&error.message===diaryDateConflict)return new ServiceError('diary-date-conflict','해당 날짜에 이미 공유된 다이어리가 있습니다. 기존 기록의 공유를 취소하거나 날짜를 변경해 주세요.');if(error?.code==='22023')return new ServiceError('input','저장할 설정을 다시 확인해 주세요.');return new ServiceError('network','서버 요청을 완료하지 못했습니다. 다시 시도해 주세요.');}
function record(r,id){if(!r||r.id!==id||!rev(r.revision))throw invalid();if(r.role==='owner'&&exact(r,['id','role','draft','revision','sharedRevision','members'])&&((r.revision===0&&r.draft===null)||(r.revision>0&&validConfig(r.draft)))&&(r.sharedRevision===null||(rev(r.sharedRevision)&&r.sharedRevision>0&&r.sharedRevision<=r.revision))&&Array.isArray(r.members)&&r.members.every(isId))return r;
 if(r.role==='member'&&exact(r,['id','role','draft','revision'])&&r.revision>0&&validConfig(r.draft))return r;throw invalid();}
const memberNameRow=row=>exact(row,['id','instanceId','name'])&&isId(row.id)&&isId(row.instanceId)&&
 (row.name===null||validMemberName(row.name));
export function createLockerApi(client){async function call(name,params={}){let response;try{response=await client.rpc(name,params)}catch{throw failure(null)}if(!response||response.error)throw failure(response?.error,response?.status);return response.data;}
 function idParams(id){if(!isId(id))throw new ServiceError('input','올바른 관물대 ID를 입력해 주세요.');return {p_locker_id:id};}
 function revision(n){if(!rev(n))throw invalid();return n;}
 return {doorPhoto:doorPhotoApi(client,call,idParams),album:albumApi(client,call,idParams),guestbook:guestbookApi(call,idParams),diary:diaryApi(call,idParams),letters:letterApi(call,idParams),async list(){const result=await call('locker_list');if(!Array.isArray(result)||!result.every(r=>exact(r,['id','role','hasShared'])&&isId(r.id)&&['owner','member'].includes(r.role)&&typeof r.hasShared==='boolean'))throw invalid();return result;},async create(days=365){if(!lifecycleDays.includes(days))throw new ServiceError('input','유효기간은 30·90·180·365일 중에서 선택해 주세요.');const id=await call('locker_create_with_retention',{p_retention_days:days});if(!isId(id))throw invalid();return id;},async read(id){return record(await call('locker_read',idParams(id)),id);},async save(id,draft,version){return record(await call('locker_save_draft',{...idParams(id),p_config:cleanConfig(draft),p_expected_revision:revision(version)}),id);},async publish(id,version){return record(await call('locker_publish',{...idParams(id),p_expected_revision:revision(version)}),id);},async remove(id,member){if(!isId(member))throw invalid();const result=await call('locker_remove_member',{...idParams(id),p_member_id:member});if(exact(result,['removed'])&&result.removed===true)return result;return record(result,id);},
 async lifecycleStatus(id){const result=await call('locker_lifecycle_status',idParams(id));if(!lifecycleRow(result))throw invalid();return result;},
 async lifecycleSet(id,days,requestId){if(!lifecycleDays.includes(days)||!isId(requestId))throw new ServiceError('input','유효기간은 30·90·180·365일 중에서 선택해 주세요.');const result=await call('locker_lifecycle_set',{...idParams(id),p_retention_days:days,p_request_id:requestId});if(!exact(result,['retentionDays','expiresAt','graceEndsAt','state'])||!lifecycleRow({...result,canExtend:true}))throw invalid();return result;},
 async lifecycleExtend(id,requestId){if(!isId(requestId))throw invalid();const result=await call('locker_lifecycle_extend',{...idParams(id),p_request_id:requestId});if(!exact(result,['retentionDays','expiresAt','graceEndsAt','state'])||!lifecycleRow({...result,canExtend:true}))throw invalid();return result;},
 async lifecycleDelete(id,requestId){if(!isId(requestId))throw invalid();const result=await call('locker_lifecycle_delete',{...idParams(id),p_request_id:requestId});if(!exact(result,['deleted','requestId','idempotent'])||result.deleted!==true||result.requestId!==requestId||typeof result.idempotent!=='boolean')throw invalid();return result;},
 async memberNames(id){const rows=await call('locker_member_names',idParams(id));if(!Array.isArray(rows)||!rows.every(memberNameRow))throw invalid();return rows;},
 async saveMemberName(id,member,instance,name){
   if(!isId(member)||!isId(instance)||!(name===null||validMemberName(name)))throw new ServiceError('input','표시 이름은 24자까지 입력할 수 있습니다. 꺾쇠와 줄바꿈은 사용할 수 없습니다.');
   const r=await call('locker_member_name_save',{...idParams(id),p_member_id:member,p_instance_id:instance,p_name:name});
   if(!memberNameRow(r)||r.id!==member||r.instanceId!==instance||r.name!==name)throw invalid();
   return r;
 },
 async inviteLinkCreate(id){
   const r=await call('locker_invite_link_create',idParams(id));
   if(!exact(r,['id','token','expiresAt'])||!isId(r.id)||!isInviteToken(r.token)||!dateValue(r.expiresAt))throw invalid();
   return r;
 },
 async inviteLinkRevoke(id,link){
   if(!isId(link))throw invalid();
   const r=await call('locker_invite_link_revoke',{...idParams(id),p_link_id:link});
   if(!exact(r,['status'])||r.status!=='revoked')throw invalid();
   return r;
 },
 async inviteQueue(id,history=false,before=null,code=null){
   if(typeof history!=='boolean'||(!history&&(before!==null||code!==null))||
     (before!==null&&!isId(before))||(code!==null&&!isInviteCode(code)))throw invalid();
   const search=code?.toLowerCase()??null;
   const r=await call('locker_invite_queue',{...idParams(id),p_history:history,p_before:before,p_search:search});
   if(!exact(r,['link','rows','next'])||(r.link!==null&&!inviteMeta(r.link))||
     !Array.isArray(r.rows)||r.rows.length>(history?20:60)||!r.rows.every(inviteRow)||
     (r.next!==null&&(!history||r.next!==r.rows.at(-1)?.id))||
     new Set(r.rows.map(row=>row.id)).size!==r.rows.length||
     r.rows.some(row=>['issued','pending'].includes(row.status)===history||
       (search!==null&&row.code!==search)))throw invalid();
   return r;
 },
 async inviteApply(token,name){
   if(!isInviteToken(token)||!validMemberName(name))throw new ServiceError('input','초대 링크와 표시 이름을 확인해 주세요.');
   const r=await call('locker_invite_apply',{p_token:token,p_name:name});
   if(!exact(r,['status','code'])||r.status!=='pending'||
     (r.code!==null&&(!isInviteCode(r.code)||r.code.length!==10)))throw invalid();
   return r;
 },
 async inviteDecide(id,invite,decision){
   const statuses={approve:'approved',reject:'rejected',revoke:'revoked'};
   if(!isId(invite)||!Object.hasOwn(statuses,decision))throw invalid();
   const r=await call('locker_invite_application_decide',{...idParams(id),p_invite_id:invite,p_decision:decision});
   if(!exact(r,['status'])||r.status!==statuses[decision])throw invalid();
   return r;
 }
};
}

const letterKinds=['common','personal'];
const positiveRevision=n=>rev(n)&&n>0;
export const validLetterText=(value,max)=>typeof value==='string'&&value.trim().length>0&&Array.from(value).length<=max;

function letterApi(call,idParams){
  function rpc(kind,action,lockerId,params={}){
    if(!letterKinds.includes(kind))throw invalid();
    return call('locker_'+kind+'_letter_'+action,{...idParams(lockerId),...params});
  }
  function letterId(id){
    if(!isId(id))throw invalid();
    return {p_letter_id:id};
  }
  function response(row,{draft=false,detail=false,kind}={}){
    const keys=['id','title','revision'];
    if(detail)keys.push('body');
    if(draft)keys.push('publishedRevision');
    const personal=draft&&kind==='personal';
    if(personal)keys.push('recipientId','recipientActive','publicationRevoked');
    if(!exact(row,keys)||!isId(row.id)||!positiveRevision(row.revision)||!validLetterText(row.title,120)
      ||(detail&&!validLetterText(row.body,12000))
      ||(draft&&row.publishedRevision!==null&&(!positiveRevision(row.publishedRevision)||row.publishedRevision>row.revision))
      ||(personal&&(!isId(row.recipientId)||typeof row.recipientActive!=='boolean'
        ||typeof row.publicationRevoked!=='boolean'||(row.publicationRevoked&&row.publishedRevision===null))))throw invalid();
    return row;
  }
  async function list(lockerId,draft){
    const groups=await Promise.all(letterKinds.map(async kind=>{
      const rows=await rpc(kind,draft?(kind==='personal'?'draft_list_status':'draft_list'):'list',lockerId);
      if(!Array.isArray(rows))throw invalid();
      const ids=new Set();
      return rows.map(value=>{
        const row=response(value,{draft,kind});
        if(ids.has(row.id))throw invalid();
        ids.add(row.id);
        return {...row,kind};
      });
    }));
    return groups.flat();
  }
  async function read(lockerId,kind,id,draft){
    const row=response(await rpc(kind,draft?(kind==='personal'?'draft_read_status':'draft_read'):'read',lockerId,letterId(id)),{draft,detail:true,kind});
    if(row.id!==id)throw invalid();
    return {...row,kind};
  }
  function written(row,id,expectedRevision){
    if(!exact(row,['id','revision'])||!isId(row.id)||(id!==null&&row.id!==id)||row.revision!==expectedRevision)throw invalid();
    return row;
  }
  return {
    list:lockerId=>list(lockerId,false),
    listDrafts:lockerId=>list(lockerId,true),
    read:(lockerId,kind,id)=>read(lockerId,kind,id,false),
    readDraft:(lockerId,kind,id)=>read(lockerId,kind,id,true),
    async save(lockerId,{kind,id,title,body,recipientId,revision}){
      if(!rev(revision)||(id===null?revision!==0:!positiveRevision(revision))||!validLetterText(title,120)
        ||!validLetterText(body,12000)||(kind==='personal'&&!isId(recipientId)))throw new ServiceError('input','편지 제목, 본문과 받는 그룹원을 확인해 주세요.');
      const params=id===null?{p_letter_id:null}:letterId(id);
      const row=await rpc(kind,'save_draft',lockerId,{...params,p_title:title,p_body:body,p_expected_revision:revision,
        ...(kind==='personal'?{p_recipient_id:recipientId}:{})});
      return written(row,id,revision+1);
    },
    async deletePersonal(lockerId,{id,revision}){
      if(!positiveRevision(revision))throw invalid();
      const result=await rpc('personal','delete',lockerId,{...letterId(id),p_expected_revision:revision});
      if(!exact(result,['deleted'])||result.deleted!==true)throw invalid();
      return result;
    },
    async publish(lockerId,{kind,id,revision}){
      if(!positiveRevision(revision))throw invalid();
      return written(await rpc(kind,'publish',lockerId,{...letterId(id),p_expected_revision:revision}),id,revision);
    }
  };
}

export const validDiaryDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  &&Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
  &&new Date(`${value}T00:00:00.000Z`).toISOString().slice(0,10)===value;

function diaryApi(call,idParams){
  function response(row,owner){
    if(row===null)return null;
    const keys=owner?['id','title','body','revision','version','publishedRevision']:['title','body','revision'];
    if(!exact(row,keys)||!validLetterText(row.title,120)||!validLetterText(row.body,2000)||!positiveRevision(row.revision)
      ||(owner&&(!isId(row.id)||!positiveRevision(row.version)||row.version<row.revision
        ||(row.publishedRevision!==null&&(!positiveRevision(row.publishedRevision)||row.publishedRevision>row.revision)))))throw invalid();
    return row;
  }
  async function write(action,lockerId,version,fields={}){
    if(!rev(version))throw invalid();
    const row=response(await call('locker_diary_'+action,{...idParams(lockerId),p_expected_version:version,...fields}),true);
    if(!row||(action==='unpublish'?row.version!==version&&row.version!==version+1:row.version!==version+1)
      ||(action==='publish'&&row.publishedRevision!==row.revision)
      ||(action==='unpublish'&&row.publishedRevision!==null))throw invalid();
    return row;
  }
  function entry(row,owner=true){
    const keys=owner?['id','date','dateIsMigrationDate','title','body','revision','version','publishedRevision']
      :['id','date','dateIsMigrationDate','title','body','revision'];
    if(!exact(row,keys)||!isId(row.id)||!validDiaryDate(row.date)||!validLetterText(row.title,120)
      ||typeof row.dateIsMigrationDate!=='boolean'||!validLetterText(row.body,2000)||!positiveRevision(row.revision)
      ||(owner&&(!positiveRevision(row.version)||row.version<row.revision
        ||(row.publishedRevision!==null&&(!positiveRevision(row.publishedRevision)||row.publishedRevision>row.revision)))))throw invalid();
    return row;
  }
  function entryList(rows,owner=true){
    if(!Array.isArray(rows)||!rows.every(row=>entry(row,owner))
      ||new Set(rows.map(row=>row.id)).size!==rows.length
      ||new Set(rows.map(row=>row.date)).size!==rows.length)throw invalid();
    return rows;
  }
  async function entryWrite(action,lockerId,id,version,fields={}){
    if(!rev(version)||(id!==null&&!isId(id)))throw invalid();
    const row=entry(await call('locker_diary_'+action,{...idParams(lockerId),
      p_entry_id:id,p_expected_version:version,...fields}),true);
    if(row.version!==version+1
      ||(action==='publish_entry'&&row.publishedRevision!==row.revision)
      ||(action==='unpublish_entry'&&row.publishedRevision!==null))throw invalid();
    return row;
  }
  return {
    async read(lockerId){return response(await call('locker_diary_read',idParams(lockerId)),false)},
    async readDraft(lockerId){return response(await call('locker_diary_read_draft',idParams(lockerId)),true)},
    async listDrafts(lockerId){return entryList(await call('locker_diary_list_drafts',idParams(lockerId)))},
    async listShared(lockerId){return entryList(await call('locker_diary_list_shared',idParams(lockerId)),false)},
    save(lockerId,{title,body},version){
      if(!validLetterText(title,120)||!validLetterText(body,2000))throw new ServiceError('input','다이어리 제목과 본문 길이를 확인해 주세요.');
      return write('save_draft',lockerId,version,{p_title:title,p_body:body});
    },
    publish:(lockerId,version)=>write('publish',lockerId,version),
    unpublish:(lockerId,version)=>write('unpublish',lockerId,version),
    saveEntry(lockerId,{id,date,title,body},version){
      if(!(id===null||isId(id))||!validDiaryDate(date)||!validLetterText(title,120)||!validLetterText(body,2000))
        throw new ServiceError('input','다이어리 날짜, 제목과 본문을 확인해 주세요.');
      return entryWrite('save_entry',lockerId,id,version,{p_date:date,p_title:title,p_body:body});
    },
    publishEntry:(lockerId,id,version)=>entryWrite('publish_entry',lockerId,id,version),
    unpublishEntry:(lockerId,id,version)=>entryWrite('unpublish_entry',lockerId,id,version),
    async deleteEntry(lockerId,id,version){
      if(!isId(id)||!positiveRevision(version))throw invalid();
      const result=await call('locker_diary_delete_entry',{...idParams(lockerId),
        p_entry_id:id,p_expected_version:version});
      if(!exact(result,['deleted'])||result.deleted!==true)throw invalid();
      return result;
    }
  };
}

const guestbookVisibility=value=>value==='owner'||value==='group';
const guestbookAuthorName=value=>typeof value==='string'&&validMemberName(value)&&!isId(value)
  &&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
export const guestbookPageSize=30;
export const normalizeGuestbookBody=value=>value.replace(/^ +| +$/g,'');
export const validGuestbookBody=value=>typeof value==='string'&&validLetterText(value,80)
  &&!/\p{Cc}|\u2028|\u2029/u.test(value);

function guestbookApi(call,idParams){
  function ack(result){
    if(!exact(result,['ok'])||result.ok!==true)throw invalid();
  }
  return {
    async list(lockerId,owner,cursor=null){
      if(cursor&&(!isId(cursor.id)||!dateValue(cursor.createdAt)))throw invalid();
      const rows=await call('locker_guestbook_list_v2',{...idParams(lockerId),
        ...(cursor?{p_before_id:cursor.id,p_before_created_at:cursor.createdAt}:{})});
      if(!Array.isArray(rows)||rows.length>guestbookPageSize||!rows.every(row=>
        exact(row,['id','body','visibility','createdAt','canDelete','authorName'])&&isId(row.id)&&dateValue(row.createdAt)
        &&validGuestbookBody(row.body)&&guestbookVisibility(row.visibility)&&typeof row.canDelete==='boolean'
        &&guestbookAuthorName(row.authorName)&&(owner?row.canDelete:row.visibility==='group'||row.canDelete))
        ||new Set(rows.map(row=>row.id)).size!==rows.length)throw invalid();
      return rows;
    },
    async submit(lockerId,{id,body,visibility}){
      if(!isId(id)||!validGuestbookBody(body)||!guestbookVisibility(visibility))
        throw new ServiceError('input','한 줄과 공개 범위를 확인해 주세요.');
      ack(await call('locker_guestbook_submit',{...idParams(lockerId),
        p_request_id:id,p_body:body,p_visibility:visibility}));
    },
    async remove(lockerId,id){
      if(!isId(id))throw invalid();
      ack(await call('locker_guestbook_delete',{...idParams(lockerId),p_entry_id:id}));
    }
  };
}

const photoStates=['pending','approved','rejected','deleted'];
export const maxAlbumPhotoBytes=5_000_000;
export const maxAlbumPhotoTitle = 40;
export const albumTitleHint = '사진 이름은 줄바꿈 없이 40자까지 입력할 수 있습니다.';
export function cleanAlbumPhotoTitle(value) {
  if(typeof value!=='string')throw new ServiceError('input',albumTitleHint);
  const title=value.trim();
  if(Array.from(title).length>maxAlbumPhotoTitle || /[\p{Cc}\p{Cs}\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(value)){
    throw new ServiceError('input',albumTitleHint);
  }
  return title;
}
const maxAlbumPreviewBytes=1024*1024;

const albumImageErrors = new Map([
  ['unsupported_format', '지원되는 JPG 또는 PNG 파일을 선택해 주세요.'],
  ['jpeg_dimensions', 'JPG의 가로와 세로는 각각 8192px 이하여야 합니다. 사진을 줄여 다시 선택해 주세요.'],
  ['jpeg_pixels', 'JPG는 1300만 픽셀(13MP) 이하여야 합니다. 사진을 줄여 다시 선택해 주세요.'],
  ['png_dimensions', 'PNG의 가로와 세로는 각각 2048px 이하여야 합니다. 사진을 줄여 다시 선택해 주세요.'],
  ['jpeg_variant', '이 JPG 인코딩은 지원되지 않습니다. 이미지 편집기에서 일반 RGB JPG로 다시 저장해 주세요.'],
  ['png_variant', '이 PNG 형식은 지원되지 않습니다. 이미지 편집기에서 일반 RGB JPG 또는 비인터레이스 8비트 RGB/RGBA PNG로 다시 저장해 주세요.'],
  ['invalid_data', '사진 파일이 비어 있거나 구조가 올바르지 않습니다. 이미지 편집기에서 열어 새 파일로 저장해 주세요.'],
  ['read_failed', '업로드 중 사진 파일을 끝까지 받지 못했습니다. 같은 사진을 다시 제출해 주세요.'],
  ['decode_failed', '서버에서 사진을 변환하지 못했습니다. 이미지 편집기에서 JPG로 다시 저장한 뒤 제출해 주세요.'],
]);
async function albumImageError(response) {
  let reason;
  try {
    const payload = await response.json();
    if (payload?.code === 'image') reason = payload.reason;
  } catch {}
  return new ServiceError(reason === 'read_failed' ? 'network' : 'input',
    albumImageErrors.get(reason) ?? '서버에서 이 사진을 처리하지 못했습니다. JPG 또는 PNG로 다시 저장해 제출해 주세요.');
}

function validPhotoTitle(title){
  try{return cleanAlbumPhotoTitle(title)===title}catch{return false}
}

function doorPhotoApi(client,call,idParams){
  function params(locker,revision){
    if(!rev(revision))throw invalid();
    return {...idParams(locker),p_expected_revision:revision};
  }
  function receipt(data){
    if(!exact(data,['revision'])||!positiveRevision(data.revision))throw invalid();
    return data;
  }
  return {
    async read(locker,revision){
      const data=await call('locker_door_photo_read',params(locker,revision));
      if(!exact(data,['revision','png'])||data.revision!==revision)throw invalid();
      if(data.png===null)return null;
      if(typeof data.png!=='string'||!data.png||data.png.length>Math.ceil(maxAlbumPreviewBytes/3)*4)throw invalid();
      let bytes;
      try{bytes=Uint8Array.from(atob(data.png),character=>character.charCodeAt(0));}catch{throw invalid()}
      if(bytes.length>maxAlbumPreviewBytes||![
        137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,1,128,0,0,1,176,
      ].every((value,index)=>bytes[index]===value))throw invalid();
      return new Blob([bytes],{type:'image/png'});
    },
    async upload(locker,revision,{id,file,crop}){
      if(!isId(locker)||!isId(id)||!positiveRevision(revision)||!file?.size||file.size>maxAlbumPhotoBytes||
        !exact(crop,['x','y','zoom'])||![crop.x,crop.y,crop.zoom].every(Number.isFinite)||
        Math.abs(crop.x)>1||Math.abs(crop.y)>1||crop.zoom<1||crop.zoom>3)throw invalid();
      let result;
      try{
        result=await client.functions.invoke('locker-photo-media',{body:file,headers:{
          'content-type':'application/octet-stream','x-locker-id':locker,'x-request-id':id,
          'x-door-frame':JSON.stringify({...crop,revision}),
        }});
      }catch{throw failure(null)}
      if(result.error){
        const response=result.response??result.error.context;
        const status=response?.status;
        if(status===409){
          let code;
          try{code=(await response.json())?.code}catch{}
          if(code==='full')throw new ServiceError('full','사진틀과 사진첩을 합쳐 50장까지 저장할 수 있습니다.');
          throw failure({code:'40001'});
        }
        if(status===429){
          const seconds=Number(response.headers?.get('retry-after'));
          const wait=Number.isInteger(seconds)&&seconds>=1&&seconds<=60?seconds:60;
          throw new ServiceError('rate',`업로드가 잠시 제한됐습니다. ${wait}초 후 다시 저장해 주세요.`);
        }
        if(status===413)throw new ServiceError('input','사진틀에는 5 MB 이하 파일을 선택해 주세요.');
        if(status===422)throw await albumImageError(response);
        throw failure(null,status);
      }
      return receipt(result.data);
    },
    async remove(locker,revision){
      return receipt(await call('locker_door_photo_remove',params(locker,revision)));
    },
  };
}

function albumApi(client,call,idParams){
  function params(locker,id){
    if(!isId(id))throw invalid();
    return {...idParams(locker),p_photo_id:id};
  }
  function receipt(result){
    if(!exact(result,['id','status'])||!isId(result.id)||!photoStates.includes(result.status))throw invalid();
    return result;
  }
  return {
    async list(locker,sharedOnly=false){
      const result=await call('locker_album_named_list',{...idParams(locker),p_shared_only:sharedOnly});
      if(!exact(result,['photos'])||!Array.isArray(result.photos)||result.photos.length>100||
        !result.photos.every(row=>exact(row,['id','status','createdAt','title'])&&isId(row.id)&&
          typeof row.title==='string'&&validPhotoTitle(row.title)&&
          (sharedOnly?row.status==='approved':photoStates.includes(row.status))&&dateValue(row.createdAt)))throw invalid();
      return result.photos;
    },
    async image(locker,id,original){
      const result=await call('locker_album_image',{...params(locker,id),p_original:original});
      const jpeg=original===true&&exact(result,['jpeg']);
      const encoded=jpeg?result.jpeg:result?.png;
      const limit=original===true?maxAlbumPhotoBytes:maxAlbumPreviewBytes;
      if((!jpeg&&!exact(result,['png']))||typeof encoded!=='string'||!encoded.length||
        encoded.length>Math.ceil(limit/3)*4)throw invalid();
      try{
        const decoded=atob(encoded);
        if(!decoded.length||decoded.length>limit)throw invalid();
        return new Blob([Uint8Array.from(decoded,character=>character.charCodeAt(0))],{type:jpeg?'image/jpeg':'image/png'});
      }catch{throw invalid()}
    },
    async submit(locker,requestId,file,rawTitle=''){
      if(!isId(locker)||!isId(requestId)||!file?.size||file.size>maxAlbumPhotoBytes)throw invalid();
      const title=cleanAlbumPhotoTitle(rawTitle);
      let result;
      try{
        result=await client.functions.invoke('locker-photo-media',{
          body:file,headers:{'content-type':'application/octet-stream','x-locker-id':locker,'x-request-id':requestId,...(title?{'x-photo-title':encodeURIComponent(title)}:{})},
        });
      }catch{throw failure(null)}
      if(result.error){
        const response=result.response??result.error.context;
        const status=response?.status;
        if(status===429){
          const seconds=Number(response.headers?.get('retry-after'));
          const wait=Number.isInteger(seconds)&&seconds>=1&&seconds<=60?seconds:60;
          throw new ServiceError('rate',`사진 제출이 잠시 제한됐습니다. ${wait}초 후 같은 사진을 다시 제출해 주세요.`);
        }
        if(status===409)throw new ServiceError('full','사진첩이 50장으로 가득 찼습니다.');
        if(status===400&&title)throw new ServiceError('input',albumTitleHint);
        if(status===413)throw new ServiceError('input','사진 용량은 최대 5 MB(5,000,000바이트)입니다. 파일 크기를 줄여 다시 선택해 주세요.');
        if(status===422)throw await albumImageError(response);
        throw failure(null,status);
      }
      if(title){
        if(!exact(result.data,['id','status','titleAccepted'])||result.data.titleAccepted!==true)throw invalid();
        return receipt({id:result.data.id,status:result.data.status});
      }
      return receipt(result.data);
    },
    async rename(locker,id,title){
      const result=await call('locker_album_rename',{...params(locker,id),p_title:cleanAlbumPhotoTitle(title)});
      if(!exact(result,['updated'])||result.updated!==true)throw invalid();
      return result;
    },
    async decide(locker,id,decision){
      if(!['approve','reject','delete'].includes(decision))throw invalid();
      return receipt(await call('locker_album_decide',{...params(locker,id),p_decision:decision}));
    },
  };
}
