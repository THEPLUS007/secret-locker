// Explicit loopback-only L2 laboratory. Do not deploy this synthetic login.
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {readFile, realpath, stat} from 'node:fs/promises';
import {resolve, extname, sep, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const accounts = ['A','B','C'];
const keys = ['title','albumTitle','theme','nameplate','clothes','cap','visibility'];
const items = ['letter','album','guest','diary'];
const segmenter = new Intl.Segmenter('ko',{granularity:'grapheme'});
const exactKeys = (o, expected) => o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).length===expected.length && expected.every(k=>Object.hasOwn(o,k));
const validText=(s,n,empty=false)=>typeof s==='string'&&s.length<=n&&s===s.trim()&&(empty||s.length>0)&&!/[\x00-\x1f\x7f]/.test(s);
function validDraft(d){
  return exactKeys(d,keys)&&validText(d.title,28)&&validText(d.albumTitle,16)&&['paper','sage','mist'].includes(d.theme)&&validText(d.nameplate,48,true)&&Array.from(segmenter.segment(d.nameplate)).length<=3&&typeof d.clothes==='boolean'&&typeof d.cap==='boolean'&&exactKeys(d.visibility,items)&&items.every(k=>typeof d.visibility[k]==='boolean');
}
const fail = (status,message) => Object.assign(new Error(message),{status});
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
async function body(req){
  if(req.headers['content-type']!=='application/json')throw fail(415,'JSON 요청만 허용합니다.');
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>8192)throw fail(413,'요청이 너무 큽니다.');chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw fail(400,'잘못된 요청입니다.');}
}
function openDb(path){
  const db=new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  if(db.prepare('PRAGMA user_version').get().user_version===0){
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE accounts(id TEXT PRIMARY KEY);
      CREATE TABLE lockers(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id), draft TEXT, revision INTEGER NOT NULL DEFAULT 0, shared TEXT, shared_revision INTEGER);
      CREATE TABLE memberships(locker_id TEXT NOT NULL REFERENCES lockers(id), account_id TEXT NOT NULL REFERENCES accounts(id), PRIMARY KEY(locker_id,account_id));
      INSERT INTO accounts VALUES ('A'),('B'),('C');
      INSERT INTO lockers(id,owner) VALUES ('locker-a','A'),('locker-b','B'),('locker-c','C');
      INSERT INTO memberships VALUES ('locker-a','B');
      PRAGMA user_version=1; COMMIT;`);
  }
  if(db.prepare('PRAGMA user_version').get().user_version!==1)throw new Error('지원하지 않는 로컬 DB 버전');
  return db;
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml'};
const dist=fileURLToPath(new URL('../dist-lab/',import.meta.url));
const {values:args}=parseArgs({options:{'test-mode':{type:'boolean'},db:{type:'string'},port:{type:'string',default:'4178'}}});
if(!args['test-mode']||!args.db||!isAbsolute(args.db))throw new Error('명시적 --test-mode 및 절대 경로 --db가 필요합니다. 외부 배포 금지.');
const port=Number(args.port);
if(!Number.isInteger(port)||port<0||port>65535)throw new Error('잘못된 포트');
process.umask(0o077);
const db=openDb(args.db);
const sessions=new Map();
const tokenOf=req=>(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('locker_lab='))?.slice(11);
function identity(req){const t=tokenOf(req);const s=sessions.get(t);if(!s||s.expires<=Date.now()){sessions.delete(t);return null}return s.account;}
function session(req,res,account){
  sessions.delete(tokenOf(req));
  if(!account){res.setHeader('Set-Cookie','locker_lab=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');return}
  const now=Date.now();for(const [token,s] of sessions)if(s.expires<=now)sessions.delete(token);
  const token=randomBytes(32).toString('hex');sessions.set(token,{account,expires:now+3600000});
  res.setHeader('Set-Cookie',`locker_lab=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600`);
}
function allowed(id,account){
  const row=db.prepare('SELECT * FROM lockers WHERE id=? AND (owner=? OR EXISTS (SELECT 1 FROM memberships WHERE locker_id=lockers.id AND account_id=?))').get(id,account,account);
  if(!row)throw fail(404,'관물대에 접근할 수 없습니다.');return row;
}
function ownerOnly(row,account){if(row.owner!==account)throw fail(403,'관물대 주인만 변경할 수 있습니다.');}
function record(row,account){
  if(row.owner===account)return {id:row.id,role:'owner',draft:row.draft?JSON.parse(row.draft):null,revision:row.revision,sharedRevision:row.shared_revision,members:db.prepare('SELECT account_id FROM memberships WHERE locker_id=? ORDER BY account_id').all(row.id).map(r=>r.account_id)};
  if(!row.shared)throw fail(404,'아직 그룹에 공유된 내용이 없습니다.');
  return {id:row.id,role:'member',draft:JSON.parse(row.shared),revision:row.shared_revision};
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
  try{
    const origin=`http://127.0.0.1:${server.address().port}`;
    if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==origin.slice(7)||req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin&&req.headers.origin!==origin))throw fail(403,'로컬 테스트에서만 이용할 수 있습니다.');
    const path=new URL(req.url,origin).pathname, method=req.method;
    if(path.startsWith('/api/')){
      if(method!=='GET'&&req.headers.origin!==origin)throw fail(403,'동일 출처 요청만 허용합니다.');
      const account=identity(req);
      if(path==='/api/status'&&method==='GET')return json(res,200,{testMode:true,account});
      if(path==='/api/session'&&method==='POST'){
        const data=await body(req);
        if(!exactKeys(data,['account'])||!(data.account===null||accounts.includes(data.account)))throw fail(400,'가상 계정을 선택하세요.');
        session(req,res,data.account);return json(res,200,{account:data.account});
      }
      if(!account||(req.headers['x-locker-account']&&req.headers['x-locker-account']!==account))throw fail(401,'가상 계정으로 다시 입장하세요.');
      if(path==='/api/lockers'&&method==='GET'){
        const list=db.prepare('SELECT id,owner,shared_revision FROM lockers WHERE owner=? OR EXISTS (SELECT 1 FROM memberships WHERE locker_id=lockers.id AND account_id=?) ORDER BY id').all(account,account);
        return json(res,200,{lockers:list.map(r=>({id:r.id,role:r.owner===account?'owner':'member',hasShared:r.shared_revision!==null}))});
      }
      const match=/^\/api\/lockers\/(locker-[abc])(?:\/(draft|share|members\/([ABC])))?$/.exec(path);
      if(!match)throw fail(404,'요청을 찾을 수 없습니다.');
      const [,id,action,member]=match;
      if(!action&&method==='GET')return json(res,200,record(allowed(id,account),account));
      // Read body before checking permissions/revision, then perform all DB work synchronously.
      const data=await body(req);
      if(identity(req)!==account)throw fail(401,'세션이 종료되었습니다.');
      const row=allowed(id,account);ownerOnly(row,account);
      if(action==='draft'&&method==='PUT'){
        if(!exactKeys(data,['draft','revision'])||!validDraft(data.draft)||!Number.isSafeInteger(data.revision))throw fail(400,'사진 없는 가상 초안 설정만 저장할 수 있습니다.');
        if(data.revision!==row.revision)throw fail(409,'다른 곳에서 저장했습니다. 다시 열어 주세요.');
        db.prepare('UPDATE lockers SET draft=?, revision=revision+1 WHERE id=?').run(JSON.stringify(data.draft),id);
      }else if(action==='share'&&method==='POST'){
        if(!exactKeys(data,['revision'])||!Number.isSafeInteger(data.revision)||!row.draft||data.revision!==row.revision)throw fail(409,'최신 초안을 먼저 저장하고 다시 공유하세요.');
        db.prepare('UPDATE lockers SET shared=draft,shared_revision=revision WHERE id=?').run(id);
      }else if(member&&method==='DELETE'&&exactKeys(data,[])){
        if(!db.prepare('DELETE FROM memberships WHERE locker_id=? AND account_id=?').run(id,member).changes)throw fail(404,'그룹원을 찾을 수 없습니다.');
      }else throw fail(404,'요청을 찾을 수 없습니다.');
      return json(res,200,record(allowed(id,account),account));
    }
    if(method!=='GET')throw fail(405,'지원하지 않는 요청입니다.');
    const base=await realpath(dist),file=await realpath(resolve(base,'.'+(path==='/'?'/index.html':decodeURIComponent(path)))).catch(()=>null);
    if(!file||!file.startsWith(base+sep)||!mime[extname(file)]||!(await stat(file)).isFile())throw fail(404,'파일을 찾을 수 없습니다.');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.writeHead(200,{'Content-Type':mime[extname(file)]});res.end(await readFile(file));
  }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'로컬 서버 오류가 발생했습니다.'});else res.end();}
});
server.listen(port,'127.0.0.1',()=>console.log(`L2 local test: http://127.0.0.1:${server.address().port}`));
