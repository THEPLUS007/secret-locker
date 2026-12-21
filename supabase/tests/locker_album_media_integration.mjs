// Disposable DB only. Usage: node locker_album_media_integration.mjs psql <local options>
import {strict as assert} from 'node:assert';
import {spawnSync} from 'node:child_process';
import {crc32,deflateSync} from 'node:zlib';
import {photoHandler} from '../functions/locker-photo-media/handler.mjs';
import {previewPng} from '../functions/locker-photo-media/png.mjs';

const [psql,...options]=process.argv.slice(2);
if(!psql)throw new Error('a disposable local psql command is required');
const locker='20000000-0000-4000-8000-000000000081';
const owner='10000000-0000-4000-8000-000000000081';
const member='10000000-0000-4000-8000-000000000082';
const period='30000000-0000-4000-8000-000000000082';
const submission='40000000-0000-4000-8000-000000000082';
const config='{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';

function run(statement){
  const result=spawnSync(psql,[...options,'-XqAt','-v','ON_ERROR_STOP=1'],{input:statement,encoding:'utf8'});
  if(result.status!==0)throw new Error(result.stderr||'local psql failed');
  return result.stdout.trim();
}
function rpc(sql, role, account){
  const subject=account?`set local request.jwt.claim.sub='${account}';`:'';
  return JSON.parse(run(`begin; set local role ${role}; ${subject} select ${sql}; commit;`));
}
function chunk(name,bytes){
  const tagged=Buffer.concat([Buffer.from(name),bytes]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
  head.writeUInt32BE(bytes.length);
  tail.writeUInt32BE(crc32(tagged));
  return Buffer.concat([head,tagged,tail]);
}
const original=Buffer.concat([
  Buffer.of(137,80,78,71,13,10,26,10),
  chunk('IHDR',Buffer.of(0,0,0,1,0,0,0,1,8,2,0,0,0)),
  chunk('tEXt',Buffer.from('Comment\0synthetic local integration')),
  chunk('IDAT',deflateSync(Buffer.of(0,31,63,127))),
  chunk('IEND',Buffer.alloc(0)),
]);

run(`begin;
insert into auth.users(id,aud,role) values ('${owner}','authenticated','authenticated'),('${member}','authenticated','authenticated');
insert into locker_private.lockers(id,owner_id) values ('${locker}','${owner}');
insert into locker_private.shared_snapshots values ('${locker}',1,'${config}');
insert into locker_private.memberships(locker_id,user_id,membership_instance_id) values ('${locker}','${member}','${period}');
commit;`);

try{
  const handle=photoHandler({url:'https://example.invalid',publicKey:'synthetic-public',serviceKey:'synthetic-server',transport:async (url,options)=>{
    const data=await new Response(options.body).json();
    assert.equal(data.p_locker_id,locker);
    if(url.pathname.endsWith('/locker_album_upload_scope')){
      assert.equal(options.headers.authorization,'Bearer synthetic-user');
      return Response.json(rpc(`public.locker_album_upload_scope('${locker}')`,'authenticated',member));
    }
    assert.ok(url.pathname.endsWith('/locker_album_store_verified'));
    assert.equal(options.headers.authorization,'Bearer synthetic-server');
    assert.deepEqual([data.p_author_id,data.p_period_id,data.p_request_id],[member,period,submission]);
    const decode=hex=>{
      assert.match(hex,/^\\x(?:[a-f0-9]{2})+$/);
      return `decode('${hex.slice(2)}','hex')`;
    };
    return Response.json(rpc(
      `public.locker_album_store_verified('${locker}','${member}','${period}','${submission}',${decode(data.p_original)},${decode(data.p_preview)})`,
      'service_role',
    ));
  }});
  async function upload(expectedStatus=200){
    const response=await handle(new Request('http://127.0.0.1/',{method:'POST',body:original,headers:{
      authorization:'Bearer synthetic-user','x-locker-id':locker,'x-request-id':submission,
    }}));
    assert.equal(response.status,expectedStatus);
    if(expectedStatus===429)assert.match(response.headers.get('retry-after'),/^(?:[1-9]|[1-5][0-9]|60)$/);
    return response.json();
  }
  const first=await upload();
  assert.equal(first.status,'pending');
  assert.match(first.id,/^[a-f0-9-]{36}$/);
  assert.deepEqual(await upload(),first);
  const image=useOriginal=>`public.locker_album_image('${locker}','${first.id}',${useOriginal})`;
  assert.equal(rpc(image(true),'authenticated',owner).png,original.toString('base64'));
  const decide=decision=>rpc(`public.locker_album_decide('${locker}','${first.id}','${decision}')`,'authenticated',owner);
  assert.equal(decide('approve').status,'approved');
  assert.equal(rpc(image(true),'authenticated',owner).png,original.toString('base64'));
  const preview=Buffer.from(rpc(image(false),'authenticated',member).png,'base64');
  assert.deepEqual(preview,Buffer.from(await previewPng(original)));
  assert.ok(!preview.includes('synthetic local integration'));
  assert.equal(decide('delete').status,'deleted');
  assert.equal((await upload()).status,'deleted');
  assert.deepEqual(await upload(429),{code:'rate_limited'});
  assert.equal(run(`select count(*) from locker_private.album_photos where locker_id='${locker}' and original is not null;`),'0');
  console.log('PASS: validated PNG → real PostgreSQL storage → verified original/preview → deletion; duplicate retry does not recreate bytes and fourth attempt is rate limited');
}finally{
  run(`delete from locker_private.lockers where id='${locker}'; delete from auth.users where id in ('${owner}','${member}');`);
}
