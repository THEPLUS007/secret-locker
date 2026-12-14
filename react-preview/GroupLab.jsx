import React,{useCallback,useEffect,useRef,useState} from 'react';
import LockerMaker,{newDraft} from './LockerMaker';
import './group-lab.css';

// This workspace only appears when the explicit loopback test server answers.
const supported=location.protocol==='http:'&&location.hostname==='127.0.0.1';
const cleanDraft=d=>({title:d.title,albumTitle:d.albumTitle,theme:d.theme,nameplate:d.nameplate,clothes:d.clothes,cap:d.cap,visibility:d.visibility});
const draftForMaker=d=>({...d,nameImage:'',photoImage:''});
// Expected identity is a UI consistency check, never the source of authorization.
let expectedAccount=null;
const endpoint=id=>'/api/lockers/'+encodeURIComponent(id);
const lockerLabel=id=>`가상 관물대 ${id.slice(-1).toUpperCase()}`;
async function api(path,method='GET',data){
  const res=await fetch(path,{method,credentials:'same-origin',cache:'no-store',headers:{...(data!==undefined?{'Content-Type':'application/json'}:{}),...(expectedAccount&&path!=='/api/session'&&path!=='/api/status'?{'X-Locker-Account':expectedAccount}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
  const result=await res.json();
  if(!res.ok)throw Object.assign(new Error(result.error||'서버 요청을 완료하지 못했습니다.'),{status:res.status});
  return result;
}
export default function GroupLab({Locker}){
  const [localPreview,setLocalPreview]=useState(false);
  const [enabled,setEnabled]=useState(false),[account,setAccount]=useState(null),[list,setList]=useState([]);
  const [record,setRecord]=useState(null),[working,setWorking]=useState(null),[editor,setEditor]=useState(false),[preview,setPreview]=useState(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false);
  const panel=useRef(null),generation=useRef(0),previewRef=useRef(null),busyRef=useRef(false);
  previewRef.current=preview;
  const say=(msg,bad=false)=>{setMessage(msg);setError(bad)};
  const reset=()=>{generation.current++;setRecord(null);setWorking(null);setEditor(false);setPreview(null);previewRef.current=null;setList([])};
  const installRecord=r=>{setRecord(r);setWorking(r.draft||null);};
  const refreshList=async()=>{const r=await api('/api/lockers');setList(r.lockers)};
  useEffect(()=>{if(!supported)return;let cancelled=false;
    api('/api/status').then(async s=>{if(cancelled||s.testMode!==true)return;setEnabled(true);expectedAccount=s.account;setAccount(s.account);if(s.account){const result=await api('/api/lockers');if(!cancelled)setList(result.lockers)}}).catch(()=>{});
    return()=>{cancelled=true};
  },[]);
  function leavePreview(){setPreview(null);previewRef.current=null;requestAnimationFrame(()=>panel.current?.focus())}
  const validateRemote=useCallback(async()=>{
    const shown=previewRef.current;
    if(!shown||shown.role!=='member')return !!shown;
    const version=generation.current;
    try{const r=await api(endpoint(shown.id));
      if(generation.current!==version||previewRef.current!==shown)return false;
      if(r.role!=='member'||r.revision!==shown.revision){setPreview(null);previewRef.current=null;installRecord(r);say('공유본이 바뀌었습니다. 다시 열어 주세요.');return false}
      return true;
    }catch(e){
      if(generation.current!==version||previewRef.current!==shown)return false;
      setPreview(null);previewRef.current=null;setRecord(null);setWorking(null);say('공유본 접근을 다시 확인할 수 없어 닫았습니다.',true);
      if(e.status===401){expectedAccount=null;setAccount(null);setList([])}else api('/api/lockers').then(r=>{if(generation.current===version)setList(r.lockers)}).catch(()=>{});
      return false;
    }
  },[]);
  useEffect(()=>{
    if(preview?.role!=='member')return;
    const check=()=>{if(document.visibilityState==='visible')void validateRemote()};
    const timer=setInterval(check,1800);window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);
    return()=>{clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)};
  },[preview,validateRemote]);
  async function run(action){if(busyRef.current)return;busyRef.current=true;setBusy(true);say('');try{await action()}catch(e){say(e.message||'로컬 서버에 연결할 수 없습니다.',true);if(e.status===401){expectedAccount=null;reset();setAccount(null)}}finally{busyRef.current=false;setBusy(false)}}
  function switchAccount(next){if(dirty&&!window.confirm('저장하지 않은 DB 초안 변경을 버릴까요?'))return;run(async()=>{reset();expectedAccount=null;setAccount(null);const r=await api('/api/session','POST',{account:next});expectedAccount=r.account;setAccount(r.account);if(r.account){await refreshList();say('합성 계정으로 입장했습니다.')}else say('가상 세션을 종료했습니다.')})}
  function open(id){if(dirty&&!window.confirm('저장하지 않은 DB 초안 변경을 버릴까요?'))return;run(async()=>{generation.current++;setPreview(null);previewRef.current=null;setRecord(null);setWorking(null);installRecord(await api(endpoint(id)));say('DB 관물대를 열었습니다.')})}
  function show(r,d){setPreview({id:r.id,role:r.role,revision:r.revision,draft:draftForMaker(d)});window.scrollTo(0,0)}
  const owner=record?.role==='owner';
  const dirty=owner&&!!working&&JSON.stringify(working)!==JSON.stringify(record.draft);
  function save(){run(async()=>{const r=await api(endpoint(record.id)+'/draft','PUT',{draft:working,revision:record.revision});installRecord(r);if(preview?.id===r.id)show(r,r.draft);say('비공개 DB 초안을 저장했습니다. 공유본은 바뀌지 않습니다.')})}
  function share(){run(async()=>{const r=await api(endpoint(record.id)+'/share','POST',{revision:record.revision});installRecord(r);await refreshList();say('저장된 버전을 그룹에 공유했습니다.')})}
  function remove(member){run(async()=>{const r=await api(endpoint(record.id)+'/members/'+member,'DELETE',{});setRecord(r);say('그룹원을 제거했습니다. 이후 서버 접근이 차단됩니다.')})}
  function readShared(){run(async()=>{try{const r=await api(endpoint(record.id));installRecord(r);show(r,r.draft)}catch(e){setRecord(null);setWorking(null);leavePreview();if(e.status!==401)await refreshList();throw e}})}
  const lockerKey=preview?`${preview.id}-${preview.role}-${JSON.stringify(preview.draft)}`:'local-sample';
  return <><Locker key={lockerKey} remoteDraft={preview?.draft||null} remoteRole={preview?.role} authorizeRemote={preview?.role==='member'?validateRemote:undefined} onRemoteReturn={leavePreview} onLocalPreview={setLocalPreview}/>
    {enabled&&!localPreview&&<section className="group-lab" ref={panel} tabIndex={-1} aria-labelledby="groupLabTitle">
      <header><p className="maker-kicker">L2 · 루프백 테스트 전용</p><h2 id="groupLabTitle">DB 관물대 · 가상 그룹</h2></header>
      <p className="maker-local-note">실제 로그인이나 초대가 아닙니다. 미리 준비된 합성 계정만 사용합니다. 사진 없는 설정만 서버 DB에 저장하며 브라우저 초안은 이전하지 않습니다.</p>
      <div className="maker-slot-row" aria-label="가상 계정 선택">{['A','B','C'].map(a=><button key={a} className="maker-secondary" aria-pressed={account===a} disabled={busy} onClick={()=>switchAccount(a)}>가상 계정 {a}</button>)}{account&&<button className="maker-secondary" disabled={busy} onClick={()=>switchAccount(null)}>세션 종료</button>}</div>
      {account&&<><p className="maker-local-note">현재 계정: {account} · 관물대별 역할은 서버가 확인합니다.</p>
        <div className="group-locker-list">{list.map(l=><button className="maker-secondary" key={l.id} disabled={busy} onClick={()=>open(l.id)}>{lockerLabel(l.id)} · {l.role==='owner'?'주인':l.hasShared?'그룹원 · 공유됨':'그룹원 · 미공유'}</button>)}</div>
      </>}
      {record&&<div className="group-detail"><h3>{lockerLabel(record.id)} · {owner?'주인':'그룹원'}</h3>
        {owner?<><p className="maker-local-note">{record.draft?`DB 저장 버전 ${record.revision}`:'DB에 저장된 초안 없음'} · {record.sharedRevision===null?'공유 안 함':`공유 버전 ${record.sharedRevision}`}{dirty?' · 저장하지 않은 변경':''}</p>
          <div className="maker-slot-row"><button className="maker-secondary" disabled={busy} onClick={()=>setEditor(true)}>{working?'DB 초안 수정':'DB 초안 만들기'}</button>{working&&<button className="maker-secondary" disabled={busy} onClick={()=>show(record,working)}>DB 초안 미리보기</button>}</div>
          <div className="maker-slot-row"><button className="maker-primary" disabled={busy||!dirty} onClick={save}>비공개 DB 저장</button><button className="maker-secondary" disabled={busy||dirty||!record.draft||record.sharedRevision===record.revision} onClick={share}>저장본 그룹 공유</button></div>
          <p className="maker-local-note">공유한 버전만 그룹원이 읽습니다. 저장 후 다시 공유해야 새 버전이 보입니다.</p>
          <h4>준비된 그룹원</h4>{record.members.length?record.members.map(m=><div className="group-member" key={m}><span>가상 계정 {m}</span><button className="maker-secondary" disabled={busy} onClick={()=>remove(m)}>그룹원 {m} 제거</button></div>):<p className="maker-local-note">그룹원 없음</p>}
        </>:<><p>공유 버전 {record.revision} · 읽기 전용</p><button className="maker-primary" disabled={busy} onClick={readShared}>그룹 공유본 열기</button></>}
      </div>}
      <p className={error?'maker-error':'maker-status'} role="status">{busy?'서버 확인 중…':message}</p>
    </section>}
    {editor&&owner&&<LockerMaker serverMode seed={draftForMaker(working||newDraft)} editing={!!working} onCancel={()=>setEditor(false)} onPreview={d=>{setEditor(false);const clean=cleanDraft(d);setWorking(clean);show(record,clean);say('DB 초안 미리보기입니다. 저장 전에는 서버에 반영되지 않습니다.')}}/>}
  </>;
}
