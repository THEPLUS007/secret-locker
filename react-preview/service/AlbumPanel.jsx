import React,{useLayoutEffect,useRef,useState} from 'react';
import {albumTitleHint,cleanAlbumPhotoTitle} from './rpc.mjs';
import {convertedPhotoNotice,displayPhotoName,photoAccept,photoInputHint,prepareUploadPhoto} from './photo-upload.mjs';

const labels={pending:'승인 대기',approved:'그룹 공개',rejected:'거절됨',deleted:'삭제됨'};
const hexByte=Array.from({length:256},(_,n)=>n.toString(16).padStart(2,'0'));
async function fileFingerprint(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),byte=>hexByte[byte]).join('');
}

const dateFormat=new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short'});

export function OwnerAlbum(props){
  const [open,setOpen]=useState(false);
  return <details className="service-invite" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>사진첩 관리</summary>
    {open&&<AlbumPanel {...props} owner/>}
  </details>;
}

function PhotoNameEditor({photo,busy,onSave}){
  const [name,setName]=useState(photo.title);
  return <form aria-label="사진 이름 편집" onSubmit={event=>{event.preventDefault();onSave(name)}}>
    <label>사진 이름 편집<input type="text" value={name} onChange={event=>setName(event.target.value)}
      disabled={busy} aria-describedby="album-title-edit-hint"/></label>
    <p id="album-title-edit-hint">{albumTitleHint} 비운 채 저장하면 이름이 지워집니다.</p>
    <button disabled={busy||name.trim()===photo.title}>사진 이름 저장</button>
  </form>;
}

export function AlbumPanel({api,lockerId,owner=false,sharedOnly=false,retryByLocker,onSessionLost}){
  const [list,setList]=useState({phase:'loading',photos:[]});
  const [selection,setSelection]=useState(sharedOnly?undefined:null);
  const [image,setImage]=useState(null);
  const [imageRetry,setImageRetry]=useState(0);
  const [file,setFile]=useState(null);
  const [checking,setChecking]=useState('');
  const [title,setTitle]=useState('');
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const generation=useRef(0);
  const inFlight=useRef(false);
  const input=useRef(null),picker=useRef(null),preparation=useRef(null);
  const row=list.photos.find(photo=>photo.id===selection);

  function deny(phase){
    generation.current++;
    cancelPreparation();
    retryByLocker?.delete(lockerId);
    inFlight.current=false;
    if(input.current)input.current.value='';
    setBusy(false);
    setSelection(null);
    setFile(null);
    setTitle('');
    setNotice('');
    setError('');
    setList({phase,photos:[]});
  }

  useLayoutEffect(()=>()=>{generation.current++;preparation.current?.abort()},[api,lockerId]);
  useLayoutEffect(()=>{
    let active=true,pending=false;
    async function load(){
      if(!active||pending||inFlight.current)return;
      pending=true;
      const epoch=generation.current;
      try{
        const photos=await api.list(lockerId,sharedOnly);
        if(active&&epoch===generation.current){
          setList({phase:'ready',photos});
          setSelection(prev=>{
            // Only the owner's reader opens the first photo. Explicit close stays closed on refresh.
            if(prev===undefined)return photos[0]?.id;
            return photos.some(photo=>photo.id===prev&&['pending','approved'].includes(photo.status))?prev:null;
          });
        }
      }catch(failure){
        if(!active||epoch!==generation.current)return;
        if(failure.kind==='session'||failure.kind==='denied'){
          deny('denied');
          if(failure.kind==='session')onSessionLost();
        }else{
          setSelection(sharedOnly?undefined:null);
          setList({phase:'error',photos:[]});
        }
      }finally{pending=false}
    }
    function check(){if(document.visibilityState==='visible')void load()}
    void load();
    const timer=setInterval(check,1800);
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',check);
    return ()=>{
      active=false;
      clearInterval(timer);
      window.removeEventListener('focus',check);
      document.removeEventListener('visibilitychange',check);
    };
  },[api,lockerId,sharedOnly,onSessionLost,refresh]);

  const selectedId=row?.id,selectedStatus=row?.status;
  useLayoutEffect(()=>{
    setImage(null);
    if(!selectedId)return;
    let active=true,url;
    api.image(lockerId,selectedId,owner&&selectedStatus==='pending').then(blob=>{
      if(!active)return;
      url=URL.createObjectURL(blob);
      setImage({id:selectedId,url});
    }).catch(failure=>{
      if(!active)return;
      setImage({id:selectedId,error:true});
      if(failure.kind==='session')onSessionLost();
    });
    return ()=>{active=false;if(url)URL.revokeObjectURL(url)};
  },[api,lockerId,owner,selectedId,selectedStatus,onSessionLost,imageRetry]);

  async function perform(action,success){
    if(inFlight.current)return;
    inFlight.current=true;
    const epoch=++generation.current;
    setBusy(true);
    setNotice('');
    setError('');
    try{
      const result=await action(epoch);
      if(result!==undefined&&epoch===generation.current){
        success(result);
        setRefresh(n=>n+1);
      }
    }catch(failure){
      if(epoch!==generation.current)return;
      if(failure.kind==='session'||failure.kind==='denied'){
        deny('denied');
        if(failure.kind==='session')onSessionLost();
      }else setError(failure.message||'요청을 완료하지 못했습니다. 다시 시도해 주세요.');
    }finally{
      if(epoch===generation.current){
        inFlight.current=false;
        setBusy(false);
      }
    }
  }

  function cancelPreparation(){
    preparation.current?.abort();
    preparation.current=null;
    if(input.current)input.current.value='';
    setChecking('');
    setFile(null);
  }

  async function selectFile(event){
    const picker=event.currentTarget;
    const value=picker.files?.[0];
    preparation.current?.abort();
    preparation.current=null;
    setChecking('');
    setFile(null);
    setNotice('');
    setError('');
    if(!value)return;
    const controller=new AbortController();
    preparation.current=controller;
    const displayName=displayPhotoName(value.name);
    setChecking(displayName);
    const resetPicker=()=>{if(preparation.current===controller)picker.value=''};
    try{
      const selected=await prepareUploadPhoto(value,{signal:controller.signal,identify:fileFingerprint,onSnapshot:resetPicker});
      if(!controller.signal.aborted)setFile({...selected,displayName});
    }catch(failure){
      if(!controller.signal.aborted)setError(failure.message);
    }finally{
      if(preparation.current===controller){
        resetPicker();
        preparation.current=null;
        setChecking('');
      }
    }
  }

  function submit(event){
    event.preventDefault();
    if(!file||inFlight.current)return;
    let retries=retryByLocker.get(lockerId);
    if(!retries){
      retries=new Map();
      retryByLocker.set(lockerId,retries);
    }
    // Keep unresolved metadata in the existing session-only retry map.
    // An ambiguous receipt must be retried with the original ID and title.
    void perform(async epoch=>{
      const requestedTitle=cleanAlbumPhotoTitle(title);
      const {fingerprint}=file;
      if(epoch!==generation.current||retryByLocker.get(lockerId)!==retries)return;
      const request=retries.get(fingerprint)??{id:crypto.randomUUID(),title:requestedTitle};
      if(request.title!==requestedTitle){
        setTitle(request.title);
        setError('이 사진의 이전 제출을 확인해야 합니다. 원래 사진 이름으로 다시 표시했으니 같은 사진을 다시 제출해 주세요.');
        return;
      }
      retries.set(fingerprint,request);
      try{
        const result=await api.submit(lockerId,request.id,file.file,request.title);
        if(retryByLocker.get(lockerId)!==retries)return;
        if(epoch===generation.current&&retries.get(fingerprint)===request)retries.delete(fingerprint);
        return result;
      }catch(failure){
        if(retryByLocker.get(lockerId)!==retries)return;
        if(epoch===generation.current&&['input','full'].includes(failure.kind)&&retries.get(fingerprint)===request){
          retries.delete(fingerprint);
        }
        throw failure;
      }
    },result=>{
      setFile(null);
      setTitle('');
      if(input.current)input.current.value='';
      if(owner&&result.status==='approved')setNotice('사진을 추가했습니다.');
      else setNotice(result.status==='pending'?'사진을 저장했습니다. 주인 승인 대기 중입니다.':`이 사진의 제출 상태는 ${labels[result.status]}입니다.`);
    });
  }

  function decide(photo,decision){
    if(decision==='delete'&&!window.confirm('이 사진을 사진첩에서 삭제할까요?'))return;
    void perform(()=>api.decide(lockerId,photo.id,decision),()=>{
      setSelection(null);
      setNotice({approve:'그룹에 사진을 공개했습니다.',reject:'사진을 거절하고 파일을 정리했습니다.',delete:'사진을 삭제했습니다.'}[decision]);
    });
  }

  const photoList=list.photos.length>0&&<ul>{list.photos.map(photo=>{
    const viewable=photo.status==='approved'||owner&&photo.status==='pending';
    return <li key={photo.id}>
      {photo.title&&<strong dir="auto">{photo.title}</strong>}{photo.title&&' · '}
      <span>{owner&&photo.status==='approved'?'등록됨':labels[photo.status]} · <time dateTime={photo.createdAt}>{dateFormat.format(new Date(photo.createdAt))}</time></span>
      {viewable&&<button type="button" onClick={()=>setSelection(photo.id)} aria-pressed={selection===photo.id}>
        {photo.status==='pending'?'제출 원본 검토':owner?'등록 사진 보기':'공개 사진 보기'}
      </button>}
    </li>;
  })}</ul>;

  return <section className="server-album" aria-label={owner?'사진 승인 관리':'그룹 사진첩'}>
    <h3>사진첩</h3>
    {list.phase==='loading'&&<p role="status">사진첩을 불러오는 중입니다.</p>}
    {list.phase==='denied'&&<p role="alert">사진첩에 접근할 수 없습니다.</p>}
    {list.phase==='error'&&<><p role="alert">사진첩을 불러오지 못했습니다.</p><button type="button" onClick={()=>setRefresh(n=>n+1)}>다시 불러오기</button></>}
    {list.phase==='ready'&&<>
      {!sharedOnly&&<form aria-label={owner?'사진 추가':'사진 제출'} onSubmit={submit}>
        <p id="album-upload-note">{photoInputHint}
          {' '}{owner?'추가한 사진은 사진첩을 공유한 그룹에만 보입니다.':'주인이 승인한 뒤 그룹에 표시됩니다.'}</p>
        <input type="file" accept={photoAccept} ref={input} hidden aria-label="사진 파일" disabled={busy||!!checking} onChange={selectFile}/>
        <button className="maker-secondary" type="button" ref={picker} disabled={busy||!!checking}
          aria-describedby="album-upload-note album-file-status" onClick={()=>{
            cancelPreparation();
            setNotice('');
            setError('');
            input.current?.click();
          }}>사진 파일 선택</button>
        <p id="album-file-status" className="photo-file-status" role="status">{checking
          ? <>사진 확인 중: <bdi>{checking}</bdi></>
          : file
            ? <>선택한 파일: <bdi>{file.displayName}</bdi> · 제출 준비 완료{file.converted&&<>. {convertedPhotoNotice}</>}</>
            : '선택한 사진이 없습니다.'}</p>
        {checking&&<button type="button" onClick={()=>{
          cancelPreparation();
          requestAnimationFrame(()=>picker.current?.focus());
        }}>사진 확인 취소</button>}
        <label>사진 이름 (선택)<input type="text" value={title} onChange={event=>setTitle(event.target.value)}
          disabled={busy} aria-describedby="album-title-hint"/></label>
        <p id="album-title-hint">{albumTitleHint}</p>
        <button disabled={!file||busy}>{owner?'사진 추가':'사진 제출'}</button>
      </form>}
      {!list.photos.length&&<p>{sharedOnly?'아직 그룹에 공개된 사진이 없습니다.':'사진첩이 비어 있습니다.'}</p>}
      {!sharedOnly&&photoList}
      {row&&<div className="album-photo-view">
        {row.title&&<h4 dir="auto">{row.title}</h4>}
        {image?.id!==row.id?<p role="status">사진을 불러오는 중입니다.</p>:image.error?
          <><p role="alert">이 사진을 불러올 수 없습니다.</p><button type="button" onClick={()=>setImageRetry(n=>n+1)}>사진 다시 불러오기</button></>:
          <img src={image.url} alt={row.status==='pending'?'검토 중인 제출 사진':owner?'등록된 사진':'그룹 공개 사진'}/>}
        <button type="button" onClick={()=>setSelection(null)}>사진 닫기</button>
        {owner&&row.status==='pending'&&<>
          <button type="button" disabled={busy||image?.id!==row.id||!image.url} onClick={()=>decide(row,'approve')}>사진 승인</button>
          <button type="button" disabled={busy} onClick={()=>decide(row,'reject')}>사진 거절</button>
        </>}
        {owner&&row.status==='approved'&&<PhotoNameEditor key={row.id} photo={row} busy={busy} onSave={name=>{
          void perform(()=>api.rename(lockerId,row.id,name),()=>setNotice('사진 이름을 저장했습니다.'));
        }}/>}
        {owner&&row.status==='approved'&&<button type="button" disabled={busy} onClick={()=>decide(row,'delete')}>사진 삭제</button>}
      </div>}
      {sharedOnly&&photoList}
    </>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
