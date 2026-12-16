// In-memory diary RPC responses for the service-test build.
const diaries=new Map();
let failRead=false;
let delayedRead;
let nextDelay=0;
const ok=data=>({data,error:null,status:200});
const deny=()=>({data:null,error:{code:'42501'},status:403});
const conflict=()=>({data:null,error:{code:'40001'},status:409});

export const failDiaryRead=()=>{failRead=true};
export const delayDiaryRead=ms=>{nextDelay=ms};
export const diaryReadPending=()=>!!delayedRead;

export async function diaryRpc(name,args,account,locker){
  if(!locker||!account)return deny();
  const data=diaries.get(locker.id);
  if(name==='locker_diary_read'){
    if(!locker.members.includes(account))return deny();
    if(failRead){failRead=false;return {data:null,error:{code:'synthetic_network_error'},status:500}}
    const response=ok(data?.published??null);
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
  const ownerResult=row=>ok(row?{...row.draft,publishedRevision:row.published?.revision??null}:null);
  if(name==='locker_diary_read_draft')return ownerResult(data);
  const draft=data?.draft;
  if(args.p_expected_version!==(draft?.version??0))return conflict();
  if(name==='locker_diary_save_draft'){
    const row={
      draft:{id:draft?.id??crypto.randomUUID(),title:args.p_title,body:args.p_body,
        revision:(draft?.revision??0)+1,version:(draft?.version??0)+1},
      published:data?.published??null
    };
    diaries.set(locker.id,row);
    return ownerResult(row);
  }
  if(!draft)return conflict();
  if(name==='locker_diary_publish'){
    const {title,body,revision}=draft;
    data.published={title,body,revision};
    draft.version++;
  }else if(name==='locker_diary_unpublish'){
    if(data.published){data.published=null;draft.version++}
  }else return deny();
  return ownerResult(data);
}
