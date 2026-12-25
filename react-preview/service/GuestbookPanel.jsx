import React,{useLayoutEffect,useRef,useState} from 'react';
import {guestbookPageSize,normalizeGuestbookBody,validGuestbookBody} from './rpc.mjs';

const unavailable='방명록을 열 수 없습니다.';
const listError='방명록을 불러오지 못했습니다. 다시 시도해 주세요.';
const uncertain='제출 결과를 확인하지 못했습니다. 같은 글을 다시 제출해도 중복으로 남지 않습니다.';

export function GuestbookPanel({api,lockerId,owner,retryByLocker,onSessionLost}){
  const [page,setPage]=useState({phase:'loading'});
  const [cursor,setCursor]=useState(null);
  const [reload,setReload]=useState(0);
  const [body,setBody]=useState('');
  const [visibility,setVisibility]=useState('owner');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [canWrite,setCanWrite]=useState(false);
  const lifecycle=useRef(0);
  const writePending=useRef(false);
  const restorePending=useRef(true);

  function revoke(){
    lifecycle.current++;
    retryByLocker.delete(lockerId);
    restorePending.current=true;
    writePending.current=false;
    setPage({phase:'denied'});
    setCanWrite(false);
    setBody('');
    setVisibility('owner');
    setNotice('');
    setError('');
    setBusy(false);
  }

  useLayoutEffect(()=>{
    return()=>{lifecycle.current++};
  },[api,lockerId,owner,retryByLocker]);

  useLayoutEffect(()=>{
    let active=true;
    let pending=false;
    async function load(){
      if(!active||pending||writePending.current)return;
      pending=true;
      const epoch=lifecycle.current;
      try{
        const rows=await api.list(lockerId,owner,cursor);
        if(!active||epoch!==lifecycle.current)return;
        setPage({phase:'ready',rows});
        if(restorePending.current){
          restorePending.current=false;
          const request=retryByLocker.get(lockerId);
          if(!owner&&request){
            setBody(request.input);
            setVisibility(request.visibility);
            setError(uncertain);
          }
          setCanWrite(!owner);
        }
      }catch(e){
        if(!active||epoch!==lifecycle.current)return;
        if(e.kind==='session'||e.kind==='denied'){
          revoke();
          if(e.kind==='session')onSessionLost();
        }else setPage({phase:'error'});
      }finally{pending=false}
    }
    const check=()=>{if(document.visibilityState==='visible')void load()};
    void load();
    const timer=setInterval(check,1800);
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',check);
    return()=>{
      active=false;
      clearInterval(timer);
      window.removeEventListener('focus',check);
      document.removeEventListener('visibilitychange',check);
    };
  },[api,lockerId,owner,cursor,reload,retryByLocker,onSessionLost]);

  function openPage(next){
    setPage({phase:'loading'});
    setCursor(next);
    setReload(n=>n+1);
  }

  async function write(operation,onSuccess,failure){
    if(writePending.current)return;
    writePending.current=true;
    const epoch=++lifecycle.current;
    setBusy(true);
    setError('');
    setNotice('');
    try{
      await operation();
      if(epoch===lifecycle.current)onSuccess();
    }catch(e){
      if(epoch!==lifecycle.current)return;
      if(e.kind==='session'||e.kind==='denied'){
        revoke();
        if(e.kind==='session')onSessionLost();
      }else setError(failure);
    }finally{
      if(epoch===lifecycle.current){
        writePending.current=false;
        setBusy(false);
      }
    }
  }

  const message=normalizeGuestbookBody(body);
  function submit(e){
    e.preventDefault();
    if(!canWrite||writePending.current||!validGuestbookBody(message))return;
    const previous=retryByLocker.get(lockerId);
    const sameRequest=previous?.body===message&&previous.visibility===visibility;
    const request={id:sameRequest?previous.id:crypto.randomUUID(),body:message,visibility,input:body};
    retryByLocker.set(lockerId,request);
    void write(()=>api.submit(lockerId,request),()=>{
      if(retryByLocker.get(lockerId)===request)retryByLocker.delete(lockerId);
      setNotice(request.visibility==='owner'?'주인에게만 글을 남겼습니다.':'그룹에 공개해 글을 남겼습니다.');
      setBody('');
      setVisibility('owner');
      openPage(null);
    },uncertain);
  }

  function startNew(){
    retryByLocker.delete(lockerId);
    setBody('');
    setVisibility('owner');
    setError('');
  }

  function remove(row){
    if(!row.canDelete||writePending.current||!window.confirm('이 방명록 글을 삭제할까요?'))return;
    void write(()=>api.remove(lockerId,row.id),()=>{
      setNotice('글을 삭제했습니다.');
      openPage(cursor);
    },'글을 삭제하지 못했습니다. 다시 시도해 주세요.');
  }

  const rows=page.phase==='ready'?page.rows:[];
  return <section className="server-guestbook" aria-label="서버 방명록">
    <h3>방명록</h3>
    {page.phase==='denied'?<p role="alert">{unavailable}</p>:<>
      {canWrite&&<form onSubmit={submit} aria-label="방명록 작성">
        <label>한 줄 남기기<input disabled={busy} value={body} onChange={e=>setBody(e.target.value)}/></label>
        <label>공개 범위<select disabled={busy} value={visibility} aria-describedby="guestbook-audience"
          onChange={e=>setVisibility(e.target.value)}>
          <option value="owner">주인에게만</option>
          <option value="group">그룹에 공개</option>
        </select></label>
        <p id="guestbook-audience">{visibility==='owner'
          ?'작성자 본인과 이 관물대 주인만 읽을 수 있습니다.'
          :'이 관물대 주인과 승인된 그룹원이 읽을 수 있습니다.'}</p>
        {body&&!validGuestbookBody(message)&&<p>1~80자 한 줄을 입력해 주세요.</p>}
        <button disabled={busy||!validGuestbookBody(message)}>{visibility==='owner'?'주인에게만 남기기':'그룹에 공개하고 남기기'}</button>
        {error===uncertain&&<button type="button" disabled={busy} onClick={startNew}>새 글 작성</button>}
      </form>}
      {notice&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
      {page.phase==='loading'&&<p role="status">방명록을 불러오는 중입니다.</p>}
      {page.phase==='error'&&<><p role="alert">{listError}</p>
        <button type="button" disabled={busy} onClick={()=>openPage(cursor)}>다시 불러오기</button></>}
      {page.phase==='ready'&&rows.length===0&&<p>{cursor?'더 불러올 글이 없습니다.':'아직 남겨진 글이 없습니다.'}</p>}
      {rows.length>0&&<ul>{rows.map(row=><li key={row.id}>
        <small className="guestbook-author">{row.authorName}</small>
        {(owner||row.canDelete)&&<small>{row.visibility==='owner'?(owner?'주인에게 보낸 글':'나와 주인만 보기'):'그룹 공개'}</small>}
        <p>{row.body}</p>
        {row.canDelete&&<button type="button" disabled={busy} onClick={()=>remove(row)}>글 삭제</button>}
      </li>)}</ul>}
      {rows.length===guestbookPageSize&&<button type="button" disabled={busy} onClick={()=>openPage(rows.at(-1))}>이전 글 보기</button>}
      {cursor&&<button type="button" disabled={busy} onClick={()=>openPage(null)}>최신 글로 돌아가기</button>}
    </>}
  </section>;
}
