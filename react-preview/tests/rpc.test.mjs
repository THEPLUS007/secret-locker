import {test} from 'node:test';import assert from 'node:assert/strict';import {createLockerApi,cleanConfig} from '../service/rpc.mjs';
const id='20000000-0000-4000-8000-000000000001',member='10000000-0000-4000-8000-000000000002';const draft={title:'합성 초안',albumTitle:'표지',theme:'paper',nameplate:'가상',clothes:false,cap:false,visibility:{letter:true,album:true,guest:true,diary:true}};
test('RPC adapter exact server calls and role-specific responses',async()=>{const calls=[];let role='owner';const owner={id,role:'owner',revision:1,sharedRevision:null,members:[member],draft};const shared={id,role:'member',revision:1,draft};const api=createLockerApi({async rpc(name,args){calls.push([name,args]);return {data:name==='locker_list'?[{id,role,hasShared:false}]:name==='locker_create_with_retention'?id:role==='owner'?owner:shared,error:null}}});assert.deepEqual(await api.create(),id);await api.list();await api.read(id);await api.save(id,{...draft,nameImage:'local-only'},0);await api.publish(id,1);await api.remove(id,member);assert.deepEqual(calls.map(c=>c[0]),['locker_create_with_retention','locker_list','locker_read','locker_save_draft','locker_publish','locker_remove_member']);assert.deepEqual(calls[0][1],{p_retention_days:365});assert.deepEqual(calls[3][1],{p_locker_id:id,p_config:draft,p_expected_revision:0});role='member';assert.deepEqual(await api.read(id),shared);assert.throws(()=>cleanConfig({...draft,nameplate:'가나다라'}));});
test('new locker retention is validated and removal accepts the expired-state acknowledgement',async()=>{const calls=[];const api=createLockerApi({async rpc(name,args){calls.push([name,args]);return {data:name==='locker_create_with_retention'?id:{removed:true},error:null}}});await api.create(90);await assert.rejects(api.create(60),e=>e.kind==='input');assert.deepEqual(await api.remove(id,member),{removed:true});assert.deepEqual(calls,[['locker_create_with_retention',{p_retention_days:90}],['locker_remove_member',{p_locker_id:id,p_member_id:member}]]);});
test('denied, conflict, expired and unexpected member private response fail closed',async()=>{for(const [response,kind] of [[{error:{code:'42501'},status:403},'denied'],[{error:{code:'40001'},status:409},'conflict'],[{error:{code:'PGRST301'},status:401},'session'],[{data:{id,role:'member',draft,revision:1,members:[member]},error:null},'response']]){const api=createLockerApi({rpc:async()=>response});await assert.rejects(api.read(id),e=>e.kind===kind)}});
test('lifecycle exact RPC calls, allowed choices and idempotent delete',async()=>{const calls=[];const lifecycle={retentionDays:365,expiresAt:'2027-01-01T00:00:00Z',graceEndsAt:'2027-01-31T00:00:00Z',state:'active',canExtend:true};const request='62000000-0000-4000-8000-000000000001';const api=createLockerApi({rpc:async(name,args)=>{calls.push([name,args]);if(name==='locker_lifecycle_status')return {data:lifecycle,error:null};if(name==='locker_lifecycle_delete')return {data:{deleted:true,requestId:request,idempotent:false},error:null};return {data:{retentionDays:args.p_retention_days??365,expiresAt:lifecycle.expiresAt,graceEndsAt:lifecycle.graceEndsAt,state:'active'},error:null}}});assert.deepEqual(await api.lifecycleStatus(id),lifecycle);assert.equal((await api.lifecycleSet(id,365,request)).retentionDays,365);await assert.rejects(api.lifecycleSet(id,60,request),e=>e.kind==='input');await api.lifecycleExtend(id,request);assert.equal((await api.lifecycleDelete(id,request)).idempotent,false);assert.deepEqual(calls.map(c=>c[0]),['locker_lifecycle_status','locker_lifecycle_set','locker_lifecycle_extend','locker_lifecycle_delete']);});
test('dated diary APIs preserve migration-date metadata, snapshots and strict date shape',async()=>{
 const calls=[],entryId='70000000-0000-4000-8000-000000000001';
 let saved={id:entryId,date:'2026-12-20',dateIsMigrationDate:true,title:'첫 날짜',body:'첫 본문',
  revision:1,version:1,publishedRevision:null};
 const api=createLockerApi({async rpc(name,args){
  calls.push([name,args]);
  if(name==='locker_diary_list_drafts')return {data:[saved],error:null};
  if(name==='locker_diary_list_shared')return {data:[{id:entryId,date:'2026-12-20',
   dateIsMigrationDate:true,title:'공개 제목',body:'공개 본문',revision:1}],error:null};
  if(name==='locker_diary_save_entry'){saved={...saved,date:args.p_date,dateIsMigrationDate:false,
   title:args.p_title,body:args.p_body,revision:saved.revision+1,version:saved.version+1};return {data:saved,error:null}}
  if(name==='locker_diary_publish_entry'){saved={...saved,version:saved.version+1,
   publishedRevision:saved.revision};return {data:saved,error:null}}
  if(name==='locker_diary_unpublish_entry'){saved={...saved,version:saved.version+1,
   publishedRevision:null};return {data:saved,error:null}}
  return {data:{deleted:true},error:null};
 }});
 assert.deepEqual(await api.diary.listDrafts(id),[saved]);
 assert.throws(()=>api.diary.saveEntry(id,{id:null,date:'2026-02-30',title:'제목',body:'본문'},0),e=>e.kind==='input');
 const created=await api.diary.saveEntry(id,{id:entryId,date:'2026-12-21',title:'수정 제목',body:'수정 본문'},1);
 assert.equal(created.version,2);
 assert.equal(created.dateIsMigrationDate,false);
 const published=await api.diary.publishEntry(id,entryId,2);
 assert.equal(published.publishedRevision,published.revision);
 const withdrawn=await api.diary.unpublishEntry(id,entryId,3);
 assert.equal(withdrawn.publishedRevision,null);
 assert.deepEqual(await api.diary.deleteEntry(id,entryId,4),{deleted:true});
 assert.deepEqual((await api.diary.listShared(id))[0],{id:entryId,date:'2026-12-20',
  dateIsMigrationDate:true,title:'공개 제목',body:'공개 본문',revision:1});
 assert.deepEqual(calls.map(([name])=>name),['locker_diary_list_drafts','locker_diary_save_entry',
  'locker_diary_publish_entry','locker_diary_unpublish_entry','locker_diary_delete_entry','locker_diary_list_shared']);
});
test('diary lists reject duplicate dates and guestbook author labels reject identities',async()=>{
 const entry={id:'70000000-0000-4000-8000-000000000001',date:'2026-12-20',
  dateIsMigrationDate:false,title:'제목',body:'본문',revision:1,version:1,publishedRevision:null};
 let response=[entry,{...entry,id:'70000000-0000-4000-8000-000000000002'}];
 const api=createLockerApi({async rpc(name){
  if(name==='locker_diary_list_drafts')return {data:response,error:null};
  return {data:[{id:'70000000-0000-4000-8000-000000000003',body:'공개 글',
   visibility:'group',createdAt:'2026-12-20T00:00:00Z',canDelete:false,authorName:'그룹원'}],error:null};
 }});
 await assert.rejects(api.diary.listDrafts(id),e=>e.kind==='response');
 response=[entry];
 assert.equal((await api.guestbook.list(id,false))[0].authorName,'그룹원');
 for(const authorName of ['10000000-0000-4000-8000-000000000001','person@example.test']){
  const invalidApi=createLockerApi({async rpc(){return {data:[{id:'70000000-0000-4000-8000-000000000003',
   body:'공개 글',visibility:'group',createdAt:'2026-12-20T00:00:00Z',canDelete:false,authorName}],error:null}}});
  await assert.rejects(invalidApi.guestbook.list(id,false),e=>e.kind==='response');
 }
});
test('diary publication date conflicts return the actionable message',async()=>{
 const api=createLockerApi({async rpc(){return {data:null,
  error:{code:'22023',message:'diary publication date already exists'},status:400}}});
 await assert.rejects(api.diary.publishEntry(id,'70000000-0000-4000-8000-000000000001',1),
  e=>e.kind==='diary-date-conflict'
   &&e.message==='해당 날짜에 이미 공유된 다이어리가 있습니다. 기존 기록의 공유를 취소하거나 날짜를 변경해 주세요.');
});
