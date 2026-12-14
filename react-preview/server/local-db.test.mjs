import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('./local-db.mjs',import.meta.url));
const a='/api/lockers/locker-a',b='/api/lockers/locker-b';
const draft={title:'가상 초안 1',albumTitle:'가상 표지',theme:'sage',nameplate:'가상',clothes:true,cap:false,visibility:{letter:true,album:true,guest:true,diary:true}};
async function launch(db){
  const child=spawn(process.execPath,[script,'--test-mode','--db',db,'--port','0'],{stdio:['ignore','pipe','pipe']});
  const origin=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill();reject(new Error('server startup timeout'))},5000);
    child.once('exit',code=>{clearTimeout(timer);reject(new Error(`server exited ${code}`))});
    child.stdout.once('data',c=>{clearTimeout(timer);const m=/http:\/\/127\.0\.0\.1:\d+/.exec(c.toString());if(m)resolve(m[0]);else reject(new Error('server URL missing'))});
  });
  return {origin,stop:async()=>{child.kill();await once(child,'exit')}};
}
function client(origin){let cookie='';return async(path,method='GET',data,expect=200,extra={})=>{
  const headers={...(cookie?{cookie}:{}),...(data!==undefined?{'Content-Type':'application/json',Origin:origin}:{}),...extra};
  const r=await fetch(origin+path,{method,headers,...(data!==undefined?{body:JSON.stringify(data)}:{})});
  const next=r.headers.get('set-cookie');if(next)cookie=next.split(';')[0];
  assert.equal(r.status,expect,`${method} ${path}`);return r.json();
}}
test('default disabled; explicit loopback DB authorization and persistent snapshot',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'locker-l2-test-')),db=join(dir,'test.sqlite');let s;
  try{
    const disabled=spawn(process.execPath,[script,'--db',db],{stdio:'ignore'});assert.notEqual((await once(disabled,'exit'))[0],0);
    s=await launch(db);let A=client(s.origin),B=client(s.origin),C=client(s.origin),anon=client(s.origin);
    assert.deepEqual(await anon('/api/status'),{testMode:true,account:null});await anon(a,'GET',undefined,401);
    await A('/api/session','POST',{account:'A'});await B('/api/session','POST',{account:'B'});await C('/api/session','POST',{account:'C'});
    await C(a,'GET',undefined,404);await A(b,'GET',undefined,404);await B(a,'GET',undefined,401,{'X-Locker-Account':'A'});
    const Blist=await B('/api/lockers');assert.deepEqual(Blist.lockers,[{id:'locker-a',role:'member',hasShared:false},{id:'locker-b',role:'owner',hasShared:false}]);
    await B(a,'GET',undefined,404);await B(a+'/draft','PUT',{draft,revision:0},403);await B(a+'/share','POST',{revision:0},403);await B(a+'/members/B','DELETE',{},403);
    await A(a+'/draft','PUT',{draft:{...draft,nameImage:'bad'},revision:0},400);await A(a+'/draft','PUT',{draft:{...draft,nameplate:'가나다라'},revision:0},400);
    await A(a+'/draft','PUT',{draft,revision:0},403,{Origin:'http://example.invalid'});
    const saved=await A(a+'/draft','PUT',{draft,revision:0});assert.equal(saved.revision,1);assert.equal(saved.sharedRevision,null);assert.deepEqual(saved.draft,draft);await B(a,'GET',undefined,404);
    const fresh=client(s.origin);await fresh('/api/session','POST',{account:'A'});assert.deepEqual((await fresh(a)).draft,draft);
    await s.stop();s=await launch(db);A=client(s.origin);B=client(s.origin);C=client(s.origin);
    await A('/api/session','POST',{account:'A'});await B('/api/session','POST',{account:'B'});await C('/api/session','POST',{account:'C'});
    assert.deepEqual((await A(a)).draft,draft);await B(a,'GET',undefined,404);
    await A(a+'/share','POST',{revision:1});const shared=await B(a);assert.deepEqual(shared,{id:'locker-a',role:'member',draft,revision:1});await C(a,'GET',undefined,404);
    const next={...draft,title:'가상 초안 2'};await A(a+'/draft','PUT',{draft:next,revision:1});assert.deepEqual((await B(a)).draft,draft);
    await A(a+'/draft','PUT',{draft,revision:1},409);await A(a+'/share','POST',{revision:1},409);await B(a+'/share','POST',{revision:2},403);
    await A(a+'/share','POST',{revision:2});assert.deepEqual((await B(a)).draft,next);
    await A(a+'/members/B','DELETE',{});await B(a,'GET',undefined,404);await B(a+'/draft','PUT',{draft,revision:2},404);assert.deepEqual((await B('/api/lockers')).lockers,[{id:'locker-b',role:'owner',hasShared:false}]);
    await s.stop();s=await launch(db);B=client(s.origin);A=client(s.origin);await B('/api/session','POST',{account:'B'});await A('/api/session','POST',{account:'A'});await B(a,'GET',undefined,404);assert.deepEqual((await A(a)).members,[]);assert.deepEqual((await A(a)).draft,next);
    await B('/api/session','POST',{account:null});await B(b,'GET',undefined,401);
  }finally{if(s)await s.stop();await rm(dir,{recursive:true,force:true})}
});
