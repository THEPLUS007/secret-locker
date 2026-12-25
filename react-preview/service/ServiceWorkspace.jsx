import React,{useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import LockerMaker,{newDraft} from '../LockerMaker';
import {createLockerApi,cleanConfig,makerConfig,sameConfig,isId} from './rpc.mjs';
import {InviteIdentity,InviteRequest,OwnerInvites} from './InvitePanel';
import {OwnerLetters,ReceivedLetters} from './LetterPanel';
import {OwnerDiary,PublishedDiary} from './DiaryPanel';
import {GuestbookPanel} from './GuestbookPanel';
import {AlbumPanel, OwnerAlbum} from './AlbumPanel';
import DoorFrameEditor from './DoorFrameEditor';
import {MemberNameEditor,memberLabel,useMemberNames} from './MemberName';

export default function ServiceWorkspace({client,Locker,accountId,inviteToken,onInviteConsumed,onSessionLost}){
  const api=useMemo(()=>createLockerApi(client),[client]);
  const [list,setList]=useState([]),[record,setRecord]=useState(null),[working,setWorking]=useState(null),[preview,setPreview]=useState(null),[editor,setEditor]=useState(false),[busy,setBusy]=useState(true),[saving,setSaving]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false),[known,setKnown]=useState('');
  const [frameChange,setFrameChange]=useState(null);
  const [frameMedia,setFrameMedia]=useState(null);
  const [frameRefresh,setFrameRefresh]=useState(0);
  const [lifecycle,setLifecycle]=useState(null);
  const [lifecycleBusy,setLifecycleBusy]=useState(false);
  const [newRetentionDays,setNewRetentionDays]=useState(365);
  const frameRecord=preview??(record?.role==='owner'?record:null);
  const frameId=frameRecord?.id,frameRole=frameRecord?.role,frameRevision=frameRecord?.revision;
  const frameKey=frameId?(`${frameId}:${frameRole}:${frameRevision}:${frameRefresh}`):'';
  const currentFrame=frameMedia?.key===frameKey?frameMedia:null;
  const photoChange=frameRole==='owner'&&frameChange?.lockerId===frameId&&frameChange.revision===frameRevision?frameChange:null;
  const displayedFrame=photoChange?(photoChange.kind==='upload'?photoChange.preview:''):currentFrame?.url??'';

  useEffect(()=>{
    if(!frameKey)return;
    let live=true,url;
    api.doorPhoto.read(frameId,frameRevision).then(blob=>{
      if(!live)return;
      url=blob?URL.createObjectURL(blob):'';
      setFrameMedia({key:frameKey,url});
    }).catch(error=>{
      if(!live)return;
      setFrameMedia({key:frameKey,error:error.message});
      if(error.kind==='session')onSessionLost();
    });
    return ()=>{live=false;if(url)URL.revokeObjectURL(url)};
  },[api,frameKey,frameId,frameRevision,onSessionLost]);
  const active=useRef(true),generation=useRef(0),pending=useRef(true),shown=useRef(null),panel=useRef(null);
  // ServiceShell remounts this workspace on each account/session change.
  const guestbookRetries=useMemo(()=>new Map(),[api,accountId]);
  const albumRetries=useMemo(()=>new Map(),[api,accountId]);
  useLayoutEffect(()=>()=>{
    guestbookRetries.clear();
    albumRetries.clear();
  },[guestbookRetries,albumRetries]);
  shown.current=preview;
  function say(s,error=false){if(active.current){setMessage(s);setFailed(error)}}
  function hide(){shown.current=null;setPreview(null);setEditor(false)}
  function clear(){generation.current++;hide();setRecord(null);setWorking(null);setFrameChange(null);setLifecycle(null)}
  function handle(e,lockerId=shown.current?.id??record?.id){
    if(!active.current)return;
    if(e.kind==='session'){
      guestbookRetries.clear();
      albumRetries.clear();
    }
    if(e.kind==='denied'){
      guestbookRetries.delete(lockerId);
      albumRetries.delete(lockerId);
    }
    clear();say(e.message||'서버 확인에 실패했습니다.',true);if(e.kind==='session')onSessionLost();
  }
  function install(r){
    if(r.role==='member'&&r.draft?.visibility.album!==true)albumRetries.delete(r.id);
    setFrameChange(change=>change?.lockerId===r.id&&change.revision===r.revision?change:null);
    setRecord(r);
    setWorking(r.draft);
  }
  async function refresh(){
    const rows=await api.list();
    if(!active.current)return;
    const memberships=new Set(rows.filter(row=>row.role==='member').map(row=>row.id));
    for(const id of guestbookRetries.keys())if(!memberships.has(id))guestbookRetries.delete(id);
    const albumAccess=new Set(rows.filter(row=>row.role==='owner'||row.hasShared).map(row=>row.id));
    for(const id of albumRetries.keys())if(!albumAccess.has(id))albumRetries.delete(id);
    setList(rows);
  }
  useEffect(()=>{active.current=true;pending.current=true;setBusy(true);const epoch=generation.current;
    (async()=>{try{await refresh();const id=new URL(location.href).searchParams.get('locker');if(id&&active.current&&generation.current===epoch){if(!isId(id))throw new Error('올바른 관물대 ID가 아닙니다.');const r=await api.read(id);if(active.current&&generation.current===epoch)install(r)}}catch(e){if(active.current&&generation.current===epoch)handle(e)}finally{if(active.current){pending.current=false;setBusy(false)}}})();
    return()=>{active.current=false;generation.current++;shown.current=null};
  },[api]);
  const memberNames=useMemberNames(api,record,accountId,onSessionLost);
  const names=new Map(memberNames.rows.map(row=>[row.id,row]));
  const nameError=memberNames.error&&<p role="alert">표시 이름을 불러오지 못했습니다. <button className="maker-secondary" onClick={memberNames.reload}>표시 이름 다시 불러오기</button></p>;
  const owner=record?.role==='owner',dirty=!!owner&&!!working&&!sameConfig(working,record.draft);
  const ownerPreview=owner&&preview?.role==='owner'&&preview.id===record.id;
  function discard(){return (!dirty&&!photoChange)||window.confirm('저장하지 않은 서버 초안 변경을 버릴까요?')}
  async function run(action,{clearOnError=true,lockerId}={}){if(pending.current||!active.current)return;pending.current=true;setBusy(true);say('');try{await action()}catch(e){if(active.current){if(clearOnError||e.kind==='denied'||e.kind==='session'||e.kind==='response')handle(e,lockerId);else say(e.message,true)}}finally{if(active.current){pending.current=false;setBusy(false)}}}
  function open(id){if(!discard())return;run(async()=>{clear();const r=await api.read(id);if(active.current){install(r);say('서버 관물대를 열었습니다.')}},{lockerId:id})}
  function create(){if(!discard())return;run(async()=>{clear();const id=await api.create(newRetentionDays);const r=await api.read(id);await refresh();if(active.current){install(r);say('비공개 관물대를 만들었습니다.')}})}
  function show(r,d){const p={id:r.id,role:r.role,revision:r.revision,draft:makerConfig(d)};shown.current=p;setPreview(p);window.scrollTo(0,0)}
  function closePreview(){hide();requestAnimationFrame(()=>panel.current?.focus())}
  function readPreview(){run(async()=>{const previous=record,epoch=generation.current,r=await api.read(previous.id);if(!active.current||generation.current!==epoch)return;if(r.role!==previous.role){hide();install(r);say('관물대 접근 권한이 바뀌었습니다. 다시 열어 주세요.');return}if(r.role==='owner'&&r.revision!==previous.revision){hide();install(r);say('서버 버전이 바뀌었습니다. 다시 열어 주세요.');return}if(r.role==='member'){install(r);show(r,r.draft)}else if(working){setRecord(r);show(r,working)}})}
  const validate=useCallback(async()=>{
    const p=shown.current,epoch=generation.current;if(!p||!active.current||(p.role==='owner'&&pending.current))return false;
    try{const r=await api.read(p.id);if(!active.current||epoch!==generation.current||shown.current!==p||(p.role==='owner'&&pending.current))return false;
      if(r.role!==p.role){guestbookRetries.delete(p.id);albumRetries.delete(p.id)}
      if(r.role!==p.role||r.revision!==p.revision){hide();install(r);say('서버 버전이나 권한이 바뀌었습니다. 다시 열어 주세요.');return false}return true;
    }catch(e){if(active.current&&generation.current===epoch&&shown.current===p&&!(p.role==='owner'&&pending.current)){handle(e,p.id);if(e.kind!=='session')api.list().then(rows=>{if(active.current&&generation.current===epoch+1)setList(rows)}).catch(()=>{})}return false}
  },[api,guestbookRetries,albumRetries,onSessionLost]);
  useEffect(()=>{if(!preview)return;const check=()=>{if(document.visibilityState==='visible')void validate()};const timer=setInterval(check,1800);window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);return()=>{clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)}},[preview,validate]);
  async function save(){if(!owner||!dirty||photoChange||lifecycle?.state==='read_only'||lifecycle?.state==='expired'||pending.current||!active.current)return;setSaving(true);try{await run(async()=>{const epoch=generation.current,r=await api.save(record.id,working,record.revision);if(active.current&&generation.current===epoch){install(r);if(shown.current?.id===r.id)show(r,r.draft);say('비공개 서버 초안을 저장했습니다. 공유본은 이전 상태입니다.')}},{clearOnError:false})}finally{if(active.current)setSaving(false)}}
  function publish(){if(photoChange||lifecycle?.state==='read_only'||lifecycle?.state==='expired')return;run(async()=>{const epoch=generation.current,r=await api.publish(record.id,record.revision);await refresh();if(active.current&&generation.current===epoch){install(r);say('저장된 버전을 그룹에 공유했습니다.')}},{clearOnError:false})}
  function remove(member){run(async()=>{const epoch=generation.current,r=await api.remove(record.id,member);if(active.current&&generation.current===epoch){setRecord(r.removed?old=>old?{...old,members:old.members.filter(id=>id!==member)}:old:r);say('그룹원을 제거했습니다. 이후 서버 접근은 차단됩니다.')}},{clearOnError:false})}
  async function refreshMembers(){const id=record?.id;if(!id)return;try{const r=await api.read(id);if(active.current&&r.role==='owner')setRecord(old=>old?.id===id&&old.role==='owner'?{...old,members:r.members}:old)}catch(e){if(active.current&&e.kind==='session')onSessionLost()}}
  async function refreshLifecycle(id){if(!id)return;const epoch=generation.current;try{const result=await api.lifecycleStatus(id);if(active.current&&generation.current===epoch)setLifecycle(result)}catch(e){if(active.current&&generation.current===epoch&&e.kind==='session')onSessionLost()}}
  useEffect(()=>{if(record?.id)void refreshLifecycle(record.id);else setLifecycle(null)},[record?.id,api]);
  async function changeRetention(days){if(!owner||busy||lifecycleBusy||lifecycle?.state!=='active')return;const epoch=generation.current;setLifecycleBusy(true);try{const requestId=crypto.randomUUID();const result=await api.lifecycleSet(record.id,days,requestId);if(active.current&&generation.current===epoch){setLifecycle({...result,canExtend:owner});say(`유효기간을 ${days}일로 설정했습니다.`)}}catch(e){if(active.current&&generation.current===epoch)say(e.kind==='denied'?'유효기간을 변경할 수 없습니다.':e.message,true)}finally{if(active.current)setLifecycleBusy(false)}}
  async function extendRetention(){if(!owner||busy||lifecycleBusy||!['active','read_only'].includes(lifecycle?.state))return;const epoch=generation.current;setLifecycleBusy(true);try{const requestId=crypto.randomUUID();const result=await api.lifecycleExtend(record.id,requestId);if(active.current&&generation.current===epoch){setLifecycle({...result,canExtend:owner});say('유효기간을 연장했습니다.')}}catch(e){if(active.current&&generation.current===epoch)say(e.kind==='denied'?'유효기간을 연장할 수 없습니다.':e.message,true)}finally{if(active.current)setLifecycleBusy(false)}}
  async function deleteLocker(){if(!owner||busy||lifecycleBusy)return;const id=record?.id;if(!id||!window.confirm('이 관물대와 연결된 사진·편지·방명록·다이어리 및 그룹 접근을 삭제합니다. 계속할까요?'))return;const epoch=generation.current;setLifecycleBusy(true);try{const requestId=crypto.randomUUID();await api.lifecycleDelete(id,requestId);if(!active.current)return;const stillSelected=generation.current===epoch;if(stillSelected)clear();await refresh();if(stillSelected&&active.current&&generation.current===epoch+1)say('관물대 삭제를 완료했습니다.')}catch(e){if(active.current&&generation.current===epoch)say(e.kind==='denied'?'관물대를 삭제할 권한이 없습니다.':e.message,true)}finally{if(active.current)setLifecycleBusy(false)}}
  function editFrame(change){
    if(!owner||dirty||record.revision<1||lifecycle?.state==='read_only'||lifecycle?.state==='expired'||pending.current)return;
    setFrameChange(change?{...change,lockerId:record.id,revision:record.revision}:null);
    if(change&&!ownerPreview)show(record,record.draft);
  }
  function saveFrame(){
    if(!owner||!photoChange||lifecycle?.state==='read_only'||lifecycle?.state==='expired'||pending.current)return;
    run(async()=>{
      const epoch=generation.current;
      const receipt=photoChange.kind==='upload'
        ?await api.doorPhoto.upload(record.id,record.revision,photoChange)
        :await api.doorPhoto.remove(record.id,record.revision);
      const next=await api.read(record.id);
      if(!active.current||epoch!==generation.current)return;
      install(next);
      setFrameChange(null);
      if(shown.current?.id===next.id)show(next,next.draft);
      say(receipt.revision!==next.revision?'저장 뒤에 초안이 변경되어 최신 초안을 열었습니다.':
        '사진틀을 비공개로 저장했습니다. 그룹 공유본은 그대로입니다.');
    },{clearOnError:false});
  }
  const frameEditor=owner&&<DoorFrameEditor key={'door-frame-'+record.id} disabled={dirty||record.revision<1}
    busy={busy} savedImage={currentFrame?.url??''} loading={!currentFrame&&!!frameKey}
    loadError={currentFrame?.error} onReload={()=>setFrameRefresh(n=>n+1)}
    change={photoChange} onChange={editFrame} onSave={saveFrame}/>;
  const sharedPhotoStatus=preview?.role==='member'&&<div>
    <p className="maker-preview-note">그룹 공유본 버전 {preview.revision} · {currentFrame?.error?'사진틀을 불러오지 못했습니다.':
      !currentFrame?'사진틀을 불러오는 중입니다.':currentFrame.url?'문 사진틀을 눌러 사진을 크게 볼 수 있습니다.':'이 버전에 공유된 사진틀 사진이 없습니다.'}</p>
    <button className="maker-secondary" disabled={busy} onClick={readPreview}>최신 공유본 확인</button>
    {currentFrame?.error&&<button className="maker-secondary" onClick={()=>setFrameRefresh(value=>value+1)}>사진틀 다시 불러오기</button>}
  </div>;
  const ownerSave=ownerPreview&&<><div className="service-preview-save" role="group" aria-label="미리보기 비공개 서버 저장">
    <button className="maker-primary" type="button" disabled={busy||saving||!dirty||!!photoChange||lifecycle?.state==='read_only'||lifecycle?.state==='expired'} onClick={save}>{saving?'비공개 서버 저장 중…':'비공개 서버 저장'}</button>
    <p className={failed&&dirty&&!saving?'maker-error':'maker-status'} role={failed&&dirty&&!saving?'alert':'status'}>{saving?'서버에 비공개 초안을 저장하는 중입니다.':failed&&dirty?message:dirty?'저장 전 · 1. 비공개로 저장하면 주인만 볼 수 있습니다.':`비공개 서버 저장 완료 · 버전 ${record.revision} · 공유하려면 목록으로 돌아가 저장본 그룹 공유를 누르세요.`}</p>
  </div>{frameEditor}
    {message&&!dirty&&photoChange&&<p className={failed?'maker-error':'maker-status'} role={failed?'alert':'status'}>{message}</p>}
  </>;
  const serverLetters=preview?.role==='member'
    ? <ReceivedLetters api={api.letters} lockerId={preview.id} onSessionLost={onSessionLost}/>
    : <p>주인 화면의 편지 관리에서 초안을 작성하고 발행할 수 있습니다.</p>;
  const serverDiary=preview?.role==='member'
    ? <PublishedDiary api={api.diary} lockerId={preview.id} onSessionLost={onSessionLost}/>
    : <p>주인 화면의 다이어리 관리에서 글을 저장하고 공개할 수 있습니다.</p>;
  const remoteEnvelopeName=preview?.role==='member'?names.get(accountId)?.name||'편지':'편지';
  const serverGuestbook=preview&&<GuestbookPanel api={api.guestbook} lockerId={preview.id}
    owner={preview.role==='owner'} retryByLocker={guestbookRetries} onSessionLost={onSessionLost}/>;
  const serverAlbum=preview&&(preview.role==='member'
    ? <AlbumPanel api={api.album} lockerId={preview.id} retryByLocker={albumRetries} onSessionLost={onSessionLost}/>
    : <AlbumPanel api={api.album} lockerId={preview.id} sharedOnly onSessionLost={onSessionLost}/>);
  const label=id=>`관물대 ${id.slice(0,8)}`;
  return <>{preview&&<Locker key={`${preview.id}-${preview.role}-${preview.revision}-${JSON.stringify(preview.draft)}`} remoteDraft={preview.draft} remoteRole={preview.role} remoteFrameImage={displayedFrame} remoteEnvelopeName={remoteEnvelopeName} remoteSharedInfo={sharedPhotoStatus} serviceRemote remoteOwnerSave={ownerSave} serverLetters={serverLetters} serverDiary={serverDiary} serverGuestbook={serverGuestbook} serverAlbum={serverAlbum} authorizeRemote={validate} onRemoteReturn={closePreview}/>}
    <section className="service-panel" ref={panel} tabIndex={-1} aria-labelledby="lockerListTitle"><h2 id="lockerListTitle">내 관물대와 공유 관물대</h2>
      <p className="maker-local-note">서버에서 권한을 확인합니다. 브라우저 초안·이미지는 자동 이전하지 않습니다.</p><InviteIdentity id={accountId}/><InviteRequest api={api} token={inviteToken} onConsumed={onInviteConsumed} onSessionLost={onSessionLost}/>
      <div className="service-actions service-list-actions"><label>신규 관물대 유효기간<select aria-label="신규 관물대 유효기간" disabled={busy||lifecycleBusy} value={newRetentionDays} onChange={e=>setNewRetentionDays(Number(e.target.value))}><option value={30}>30일</option><option value={90}>90일</option><option value={180}>180일</option><option value={365}>365일</option></select></label><button className="maker-primary" disabled={busy||lifecycleBusy} onClick={create}>비공개 관물대 만들기</button><button className="maker-secondary" disabled={busy||lifecycleBusy} onClick={()=>run(refresh,{clearOnError:false})}>목록 새로고침</button></div>
      <div className="service-list">{list.map(l=><button className="maker-secondary" key={l.id} disabled={busy||lifecycleBusy} onClick={()=>open(l.id)}>{label(l.id)} · {l.role==='owner'?'주인':l.hasShared?'그룹원 · 공유됨':'그룹원 · 미공유'}</button>)}</div>
      {list.some(item=>item.role==='member'&&!item.hasShared)&&<p className="maker-local-note">미공유 관물대는 주인이 첫 버전을 그룹에 공유한 뒤 열 수 있습니다.</p>}
      <form className="service-known" onSubmit={e=>{e.preventDefault();open(known.trim())}}><label htmlFor="knownLocker">관물대 ID로 접근 확인</label><input id="knownLocker" maxLength={36} value={known} onChange={e=>setKnown(e.target.value)} placeholder="관물대 ID"/><button className="maker-secondary" disabled={busy||lifecycleBusy||!isId(known.trim())}>열기</button></form>
      {record&&<div className="service-detail"><h3>{label(record.id)} · {owner?'주인':'그룹원'}</h3>{owner?<><section className="records-save" aria-labelledby="records-save-heading">
        <div className="records-owner-art" aria-hidden="true"><span/></div>
        <h4 id="records-save-heading">저장과 공유</h4>
        <dl className="records-versions">
          <div><dt>비공개 저장본</dt><dd>버전 {record.revision}</dd></div>
          <div><dt>그룹 공유본</dt><dd>{record.sharedRevision===null?'미공유':`버전 ${record.sharedRevision}`}</dd></div>
        </dl>
        <p className="maker-local-note">{dirty?`저장 버전 ${record.revision} · 저장 전 변경이 있습니다. 먼저 비공개로 저장하세요.`:record.sharedRevision===record.revision?'그룹원에게 현재 저장된 버전이 보입니다.':record.sharedRevision===null?'그룹원에게 아직 공개하지 않았습니다. 저장본을 공유하면 열람할 수 있습니다.':`그룹원은 버전 ${record.sharedRevision}을 보고 있습니다. 저장본을 공유하면 버전 ${record.revision}이 공개됩니다.`}</p>
        <div className="service-actions"><button className="maker-secondary" disabled={busy||!!photoChange} onClick={()=>setEditor(true)}>{working?'서버 초안 수정':'서버 초안 만들기'}</button>{working&&<button className="maker-secondary" disabled={busy} onClick={readPreview}>서버 초안 미리보기</button>}</div>
        <div className="service-actions records-save-actions"><button className="maker-secondary" disabled={busy||!dirty||!!photoChange||lifecycle?.state==='read_only'||lifecycle?.state==='expired'} onClick={save}>{ownerPreview?'비공개 서버 저장 (목록)':'비공개 서버 저장'}</button><button className="maker-primary" disabled={busy||dirty||!!photoChange||lifecycle?.state==='read_only'||lifecycle?.state==='expired'||!record.draft||record.sharedRevision===record.revision} onClick={publish}>저장본 그룹 공유</button></div>
      </section>
      <div className="records-management">
      {!ownerPreview&&frameEditor}
      {lifecycle&&<div className="lifecycle-panel" aria-label="관물대 유효기간">
        <h4>관물대 유효기간</h4>
        <p>{lifecycle.state==='active'?'활성':lifecycle.state==='read_only'?'만료 후 30일 읽기 전용 유예':lifecycle.state==='expired'?'유예 종료':'삭제됨'} · 만료 예정 {new Date(lifecycle.expiresAt).toLocaleString('ko-KR')}</p>
        {lifecycle.state==='read_only'&&<p>유예 중에는 권한 회수·콘텐츠 삭제와 유효기간 연장만 허용하며 새 저장과 공유는 차단됩니다.</p>}
        <label>유효기간<select disabled={busy||lifecycleBusy||lifecycle.state!=='active'} value={lifecycle.retentionDays} onChange={e=>changeRetention(Number(e.target.value))}><option value={30}>30일</option><option value={90}>90일</option><option value={180}>180일</option><option value={365}>365일</option></select></label>
        <div className="service-actions"><button className="maker-secondary" disabled={busy||lifecycleBusy||!['active','read_only'].includes(lifecycle.state)} onClick={extendRetention}>유효기간 연장</button><button className="maker-secondary lifecycle-danger" disabled={busy||lifecycleBusy} onClick={deleteLocker}>관물대 삭제</button></div>
      </div>}
      <section className="records-members" aria-label="그룹원 및 초대"><h4>그룹원 및 초대</h4>{record.members.length?record.members.map((m,i)=><div className="service-actions" key={m}><span><span>그룹원 {i+1}</span> · <bdi>{names.get(m)?.name?memberLabel(m,names.get(m).name):m.slice(-8)}</bdi></span><button className="maker-secondary" disabled={busy} onClick={()=>remove(m)}>그룹원 {i+1} 제거</button>{names.has(m)&&<MemberNameEditor key={names.get(m).instanceId} row={names.get(m)} save={memberNames.save}/>}</div>):<p>등록된 그룹원 없음</p>}{nameError}<OwnerInvites key={'invites-'+record.id} api={api} lockerId={record.id} accountId={accountId} onMembersChanged={refreshMembers} onSessionLost={onSessionLost}/></section></div>
      <section className="records-content" aria-labelledby="records-content-heading"><h4 id="records-content-heading">콘텐츠 관리</h4>
      <OwnerLetters key={'letters-'+record.id} api={api.letters} lockerId={record.id} members={record.members} names={names} onSessionLost={onSessionLost}/>
      <OwnerDiary key={'diary-'+record.id} api={api.diary} lockerId={record.id} onSessionLost={onSessionLost}/>
      <OwnerAlbum key={'album-'+record.id} api={api.album} lockerId={record.id} retryByLocker={albumRetries} onSessionLost={onSessionLost}/></section>
      </>:<section className="records-shared"><h4>그룹 공유본</h4>{nameError}{names.has(accountId)&&<MemberNameEditor key={names.get(accountId).instanceId} row={names.get(accountId)} self save={memberNames.save}/>}<p>공유 버전 {record.revision} · 읽기 전용</p><button className="maker-primary" disabled={busy} onClick={readPreview}>그룹 공유본 열기</button></section>}</div>}
      <p className={failed?'maker-error':'maker-status'} role={failed?'alert':'status'}>{busy?'서버 확인 중…':ownerPreview&&photoChange?'':message}</p>
    </section>
    {editor&&owner&&<LockerMaker serverMode postgresMode seed={makerConfig(working||newDraft)} editing={!!working} onCancel={()=>setEditor(false)} onPreview={d=>{try{const clean=cleanConfig(d);setEditor(false);setWorking(clean);show(record,clean);say('저장 전 서버 초안 미리보기입니다.')}catch(e){say(e.message,true)}}}/>}
  </>;
}
