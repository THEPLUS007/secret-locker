// In-memory diary RPC responses for the service-test build.
const diaries=new Map();
let failRead=false;
let delayedRead;
let nextDelay=0;
const ok=data=>({data,error:null,status:200});
const deny=()=>({data:null,error:{code:'42501'},status:403});
const conflict=()=>({data:null,error:{code:'40001'},status:409});
const invalid=()=>({data:null,error:{code:'22023'},status:400});
const publicationDateConflict=()=>({data:null,error:{code:'22023',message:'diary publication date already exists'},status:400});
const dateOrder=(a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id);
const entriesFor=locker=>{
  if(!diaries.has(locker.id))diaries.set(locker.id,new Map());
  return diaries.get(locker.id);
};
const draftView=row=>({id:row.id,date:row.date,dateIsMigrationDate:row.dateIsMigrationDate??false,title:row.title,body:row.body,
  revision:row.revision,version:row.version,publishedRevision:row.published?.revision??null});
const legacyView=row=>row?{id:row.id,title:row.title,body:row.body,
  revision:row.revision,version:row.version,publishedRevision:row.published?.revision??null}:null;

export const failDiaryRead=()=>{failRead=true};
export const delayDiaryRead=ms=>{nextDelay=ms};
export const diaryReadPending=()=>!!delayedRead;
export function seedMigratedDiary(locker){
  const row={id:crypto.randomUUID(),date:'2024-04-03',dateIsMigrationDate:true,
    title:'이관된 기존 다이어리',body:'기존 공개 본문',revision:4,version:4,legacy:true,
    published:{date:'2024-04-03',dateIsMigrationDate:true,
      title:'이관된 기존 다이어리',body:'기존 공개 본문',revision:4}};
  entriesFor(locker).set(row.id,row);
}

export async function diaryRpc(name,args,account,locker){
  if(!locker||!account)return deny();
  const entries=entriesFor(locker);
  const legacy=[...entries.values()].find(row=>row.legacy);
  if(name==='locker_diary_list_shared'||name==='locker_diary_read'){
    if(!locker.members.includes(account))return deny();
    if(failRead){failRead=false;return {data:null,error:{code:'synthetic_network_error'},status:500}}
    const result=name==='locker_diary_read'
      ?legacy?.published?{title:legacy.published.title,body:legacy.published.body,revision:legacy.published.revision}:null
      :[...entries.values()].filter(row=>row.published).map(row=>({
        id:row.id,date:row.published.date,dateIsMigrationDate:row.published.dateIsMigrationDate,
        title:row.published.title,body:row.published.body,revision:row.published.revision
      })).sort(dateOrder);
    const response=ok(result);
    if(nextDelay){
      const ms=nextDelay;
      nextDelay=0;
      delayedRead=new Promise(resolve=>setTimeout(resolve,ms));
      await delayedRead;
      delayedRead=null;
    }
    return response;
  }
  if(locker.owner!==account)return deny();
  if(name==='locker_diary_read_draft')return ok(legacyView(legacy));
  if(name==='locker_diary_list_drafts')return ok([...entries.values()].map(draftView).sort(dateOrder));
  if(name==='locker_diary_save_entry'){
    const existing=args.p_entry_id?entries.get(args.p_entry_id):null;
    if(args.p_entry_id&&!existing)return deny();
    if(args.p_expected_version!==(existing?.version??0))return conflict();
    if([...entries.values()].some(row=>row.id!==existing?.id&&row.date===args.p_date))return invalid();
    const row=existing?{
      ...existing,date:args.p_date,
      dateIsMigrationDate:args.p_date===existing.date?existing.dateIsMigrationDate:false,
      title:args.p_title,body:args.p_body,
      revision:existing.revision+1,version:existing.version+1
    }:{
      id:crypto.randomUUID(),date:args.p_date,title:args.p_title,body:args.p_body,
      revision:1,version:1,legacy:false,published:null
    };
    entries.set(row.id,row);
    return ok(draftView(row));
  }
  if(name==='locker_diary_publish_entry'||name==='locker_diary_unpublish_entry'||name==='locker_diary_delete_entry'){
    const row=entries.get(args.p_entry_id);
    if(!row)return deny();
    if(args.p_expected_version!==row.version)return conflict();
    if(name==='locker_diary_delete_entry'){
      entries.delete(row.id);
      return ok({deleted:true});
    }
    if(name==='locker_diary_publish_entry'){
      if([...entries.values()].some(other=>other.id!==row.id&&other.published?.date===row.date))
        return publicationDateConflict();
      row.published={date:row.date,dateIsMigrationDate:row.dateIsMigrationDate??false,
        title:row.title,body:row.body,revision:row.revision};
      row.version++;
    }else if(row.published){
      row.published=null;
      row.version++;
    }
    return ok(draftView(row));
  }
  if(name==='locker_diary_save_draft'){
    if(args.p_expected_version!==(legacy?.version??0))return conflict();
    if(legacy){
      legacy.title=args.p_title;legacy.body=args.p_body;
      legacy.revision++;legacy.version++;
    }else{
      const row={id:crypto.randomUUID(),date:new Date().toISOString().slice(0,10),
        title:args.p_title,body:args.p_body,revision:1,version:1,legacy:true,published:null};
      entries.set(row.id,row);
      return ok(legacyView(row));
    }
    return ok(legacyView(legacy));
  }
  if(name==='locker_diary_publish'){
    if(!legacy||args.p_expected_version!==legacy.version)return conflict();
    if([...entries.values()].some(other=>other.id!==legacy.id&&other.published?.date===legacy.date))
      return publicationDateConflict();
    legacy.published={date:legacy.date,dateIsMigrationDate:legacy.dateIsMigrationDate??false,
      title:legacy.title,body:legacy.body,revision:legacy.revision};
    legacy.version++;
    return ok(legacyView(legacy));
  }
  if(name==='locker_diary_unpublish'){
    if(!legacy||args.p_expected_version!==legacy.version)return conflict();
    if(legacy.published){legacy.published=null;legacy.version++}
    return ok(legacyView(legacy));
  }
  return deny();
}
