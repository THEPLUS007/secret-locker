import {test} from 'node:test';import assert from 'node:assert/strict';
import {createLockerApi} from '../service/rpc.mjs';import {captureInvite,forgetInvite,inviteLink} from '../service/invite-link.mjs';
const token='a'.repeat(64),id='20000000-0000-4000-8000-000000000001',invite='30000000-0000-4000-8000-000000000001',expiresAt='2099-01-01T00:00:00Z';
test('invite fragment has no query, persists only through same-tab callback, then clears',()=>{const m=new Map(),storage={getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};let replaced='';const link=inviteLink('https://preview.example.invalid/mount/?locker=test#section',token);assert.equal(link,'https://preview.example.invalid/mount/#invite='+token);assert.equal(captureInvite(link,storage,x=>replaced=x),token);assert.equal(replaced,'https://preview.example.invalid/mount/');assert.equal(captureInvite('https://preview.example.invalid/mount/?code=synthetic',storage,()=>{}),token);forgetInvite(storage);assert.equal(captureInvite('https://preview.example.invalid/mount/',storage,()=>{}),null);assert.equal(captureInvite('https://preview.example.invalid/#invite=invalid',storage,x=>replaced=x),null);assert.equal(replaced,'https://preview.example.invalid/');});
test('shared invitation RPCs separate bearer token, owner status, and decision',async()=>{
 const row={id:invite,name:'합성 이름',code:'abcdef0123',requestedAt:expiresAt,expiresAt,legacy:false,status:'pending'};
 const calls=[];
 const api=createLockerApi({rpc:async(name,args)=>{
   calls.push([name,args]);
   return {data:{
     locker_invite_link_create:{id:invite,token,expiresAt},
     locker_invite_queue:{link:{id:invite,expiresAt},rows:[row],next:null},
     locker_invite_apply:{status:'pending',code:row.code},
     locker_invite_application_decide:{status:'approved'},
     locker_invite_link_revoke:{status:'revoked'},
   }[name],error:null};
 }});
 await api.inviteLinkCreate(id);
 assert.equal((await api.inviteQueue(id)).rows[0].name,row.name);
 await api.inviteApply(token,row.name);
 await api.inviteDecide(id,invite,'approve');
 await api.inviteLinkRevoke(id,invite);
 assert.deepEqual(calls,[
   ['locker_invite_link_create',{p_locker_id:id}],
   ['locker_invite_queue',{p_locker_id:id,p_history:false,p_before:null,p_search:null}],
   ['locker_invite_apply',{p_token:token,p_name:row.name}],
   ['locker_invite_application_decide',{p_locker_id:id,p_invite_id:invite,p_decision:'approve'}],
   ['locker_invite_link_revoke',{p_locker_id:id,p_link_id:invite}],
 ]);
 const leaking=createLockerApi({rpc:async()=>({data:{link:null,rows:[{...row,recipientId:id}],next:null},error:null})});
 await assert.rejects(leaking.inviteQueue(id),{kind:'response'});
 await assert.rejects(api.inviteApply(token,'<tag>'),{kind:'input'});
 await assert.rejects(api.inviteQueue(id,true,null,id),{kind:'response'});
});
