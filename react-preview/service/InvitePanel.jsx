import React,{useEffect,useRef,useState} from 'react';
import {isInviteCode,validMemberName} from './rpc.mjs';
import {inviteLink} from './invite-link.mjs';

const statuses={issued:'신청 전',pending:'승인 대기',approved:'승인됨',rejected:'거절됨',revoked:'취소됨',expired:'만료됨'};
const date=value=>new Date(value).toLocaleString('ko-KR');
function inviteError(error){
  if(error.kind==='denied')return '이 초대를 이용할 수 없습니다. 링크 만료·폐기 여부, 신청 상태 또는 그룹 한도를 관물대 주인에게 확인해 주세요.';
  if(error.kind==='input')return '표시 이름 또는 활성 링크와 발급 한도를 확인해 주세요.';
  return error.message||'초대를 확인할 수 없습니다.';
}

export function InviteRequest({api,token,onConsumed,onSessionLost}){
  const [busy,setBusy]=useState(false),[name,setName]=useState(''),[error,setError]=useState('');
  const [receipt,setReceipt]=useState(null);
  const alive=useRef(false),pending=useRef(false),latest=useRef(token);
  latest.current=token;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
  useEffect(()=>{if(token){setName('');setError('');setReceipt(null)}},[token]);
  async function request(event){
    event.preventDefault();
    if(pending.current||!token||!validMemberName(name.trim()))return;
    pending.current=true;setBusy(true);setError('');
    try{
      const result=await api.inviteApply(token,name.trim());
      if(alive.current&&latest.current===token){setReceipt(result);setName('');onConsumed()}
    }catch(failure){
      if(alive.current&&latest.current===token){
        setError(inviteError(failure));
        if(failure.kind==='session')onSessionLost();
      }
    }finally{pending.current=false;if(alive.current)setBusy(false)}
  }
  if(!token&&!receipt)return null;
  return <section className="service-invite records-invitation" aria-label="받은 초대">
    <div className="records-envelope" aria-hidden="true"><span>Secret Locker</span></div>
    <div className="records-invitation-body">
      <ol className="records-steps" aria-label="초대 진행 단계">
        <li aria-current={token?'step':undefined}>가입 신청</li>
        <li aria-current={receipt&&!token?'step':undefined}>승인 대기</li>
        <li>공유본 열기</li>
      </ol>
      <h3>{token?'관물대 초대가 도착했어요':'가입 신청을 보냈어요'}</h3>
      {token&&<form className="service-known" onSubmit={request}>
        <p>현재 Google 로그인으로 신청합니다. 표시 이름은 본인 확인 수단이 아니며 관물대 주인의 승인이 필요합니다.</p>
        <label htmlFor="invite-display-name">표시 이름</label>
        <input id="invite-display-name" value={name} maxLength={48} onChange={event=>setName(event.target.value)} autoComplete="off" disabled={busy} required/>
        <div className="service-actions">
          <button className="maker-primary" disabled={busy||!validMemberName(name.trim())}>가입 신청</button>
          <button type="button" className="maker-secondary" disabled={busy} onClick={()=>{setName('');setError('');onConsumed()}}>초대 닫기</button>
        </div>
      </form>}
      {error&&<p role="alert">{error}</p>}
      {receipt&&!token&&<div role="status">
        <p>주인이 승인하기 전에는 관물대를 열 수 없습니다. 승인 후 목록을 새로고침해 주세요.</p>
        {receipt.code?<p>신청 확인 코드 <strong>{receipt.code}</strong>. 이름이 같은 경우 관물대 주인에게 알려 주세요.</p>:
          <p>이전에 받은 초대입니다. 승인 후 관물대에서 표시 이름을 설정할 수 있습니다.</p>}
      </div>}
    </div>
  </section>;
}

function Application({row,children}){
  return <div className="service-invite-row">
    <p><strong><bdi>{row.name??'이전에 발급한 계정 초대'}</bdi></strong> · {row.legacy?'짧은 계정 표시':'신청 확인 코드'} {row.code}</p>
    <p>{row.requestedAt&&<>신청 {date(row.requestedAt)} · </>}{statuses[row.status]} · 만료 {date(row.expiresAt)}</p>
    {children}
  </div>;
}

export function OwnerInvites({api,lockerId,onMembersChanged,onSessionLost}){
  const [queue,setQueue]=useState(null),[rawLink,setRawLink]=useState(null),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState(''),[error,setError]=useState('');
  const [history,setHistory]=useState(null),[historyError,setHistoryError]=useState(false),[search,setSearch]=useState('');
  const revokeDialog=useRef(null),revokeTarget=useRef(null);
  const alive=useRef(false),open=useRef(false),historyOpen=useRef(false),historyVersion=useRef(0),queueVersion=useRef(0),filter=useRef(null),pending=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
  async function loadHistory(before=null){
    const version=++historyVersion.current;
    setHistory(null);setHistoryError(false);
    try{
      const result=await api.inviteQueue(lockerId,true,before,filter.current);
      if(alive.current&&historyOpen.current&&version===historyVersion.current)setHistory(result);
    }catch(failure){
      if(!alive.current||!historyOpen.current||version!==historyVersion.current)return;
      setHistoryError(true);
      if(failure.kind==='session')onSessionLost();
    }
  }
  const activeLink=queue?.link&&Date.parse(queue.link.expiresAt)>Date.now()?queue.link:null;
  const link=rawLink?.id===activeLink?.id?rawLink?.url:null;
  useEffect(()=>{
    if(!rawLink)return;
    const timer=setTimeout(()=>setRawLink(current=>current===rawLink?null:current),
      Math.max(0,Date.parse(rawLink.expiresAt)-Date.now()));
    return()=>clearTimeout(timer);
  },[rawLink]);

  async function refresh({withHistory=true}={}){
    if(!open.current)return null;
    const version=++queueVersion.current;
    try{
      const result=await api.inviteQueue(lockerId);
      if(!alive.current||!open.current||version!==queueVersion.current)return null;
      setQueue(result);
      setRawLink(current=>current&&result.link?.id===current.id&&Date.parse(result.link.expiresAt)>Date.now()?current:null);
      if(withHistory&&historyOpen.current)await loadHistory();
      return result;
    }catch(failure){
      if(!alive.current||!open.current||version!==queueVersion.current)return null;
      setQueue(null);
      throw failure;
    }
  }
  async function recheck(){
    try{await refresh({withHistory:false})}
    catch(failure){
      if(!alive.current||!open.current)return;
      setError(inviteError(failure));
      if(failure.kind==='session')onSessionLost();
    }
  }
  useEffect(()=>{
    function verify(){if(open.current&&!pending.current)void recheck()}
    const timer=setInterval(verify,15_000);
    window.addEventListener('focus',verify);
    return()=>{clearInterval(timer);window.removeEventListener('focus',verify)};
  },[api,lockerId,onSessionLost]);

  async function run(action,{keepResult=false}={}){
    if(pending.current||!alive.current)return;
    pending.current=true;setBusy(true);setError('');if(!keepResult)setMessage('');
    try{await action()}
    catch(failure){if(alive.current){setError(inviteError(failure));if(failure.kind==='session')onSessionLost()}}
    finally{pending.current=false;if(alive.current)setBusy(false)}
  }
  function issue(){
    void run(async()=>{
      const result=await api.inviteLinkCreate(lockerId);
      if(!alive.current)return;
      setRawLink({id:result.id,url:inviteLink(location.href,result.token),expiresAt:result.expiresAt});
      setMessage('공유 초대 링크를 만들었습니다. 24시간 동안 신청을 받을 수 있습니다.');
      await refresh();
    });
  }
  function closeRevokeDialog(){
    revokeTarget.current=null;
    revokeDialog.current?.close();
  }
  function requestRevoke(){
    if(!activeLink||pending.current||revokeDialog.current.open)return;
    revokeTarget.current=activeLink.id;
    revokeDialog.current.showModal();
  }
  function revoke(){
    const target=revokeTarget.current;
    if(!target||pending.current)return;
    void run(async()=>{
      // Take the action lock before closing the dialog can restore focus.
      closeRevokeDialog();
      const current=await refresh({withHistory:false});
      if(!current||!alive.current||!open.current)return;
      if(current.link?.id!==target||!(Date.parse(current.link.expiresAt)>Date.now())){
        setError('초대 링크가 바뀌었거나 만료되었습니다. 현재 링크를 확인해 주세요.');
        return;
      }
      await api.inviteLinkRevoke(lockerId,target);
      if(!alive.current)return;
      setRawLink(null);setMessage('초대 링크를 폐기했습니다.');
      await refresh();
    });
  }
  function decide(row,decision){
    void run(async()=>{
      await api.inviteDecide(lockerId,row.id,decision);
      if(!alive.current)return;
      setMessage(decision==='approve'?'가입을 승인했습니다.':decision==='reject'?'가입 신청을 거절했습니다.':'초대를 취소했습니다.');
      if(decision==='approve')onMembersChanged();
      await refresh();
    });
  }
  const searchInvalid=!!search.trim()&&!isInviteCode(search.trim());

  return <details className="service-invite" onToggle={event=>{
    // React can deliver a child dialog or history toggle to this handler.
    if(event.target!==event.currentTarget)return;
    open.current=event.currentTarget.open;
    if(open.current){
      void recheck();
      if(historyOpen.current)void loadHistory();
      return;
    }
    if(revokeDialog.current?.open)closeRevokeDialog();
    queueVersion.current++;setQueue(null);historyVersion.current++;
    setHistory(null);setHistoryError(false);
  }}><summary>그룹원 초대 · 가입 신청 관리</summary>
    <p>같은 링크를 여러 사람에게 보낼 수 있습니다. 상대가 Google로 로그인해 표시 이름을 제출하면 주인이 승인합니다. 승인된 그룹원은 그룹 공유본만 열 수 있습니다.</p>
    <p>이름만으로 사람을 확인하기 어려우면 신청 시각과 확인 코드를 상대에게 직접 확인하세요.</p>
    {activeLink?<div>
      <p>활성 링크 · {date(activeLink.expiresAt)} 만료</p>
      {!link&&<p>원문은 발급한 화면에서만 다시 복사할 수 있습니다. 새로고침했거나 다른 기기라면 이미 복사한 링크를 사용하세요. 링크를 잃어버렸다면 폐기하고 새로 만들 수 있습니다.</p>}
      <p>폐기하면 이 링크의 새 신청과 아직 승인하지 않은 신청이 취소됩니다.</p>
      <button type="button" className="maker-secondary" disabled={busy} onClick={requestRevoke}>초대 링크 폐기</button>
    </div>:<button type="button" className="maker-primary" disabled={busy||!queue} onClick={issue}>초대 링크 만들기</button>}
    {link&&<div>
      <label htmlFor="inviteLink">공유 초대 링크</label>
      <input id="inviteLink" value={link} readOnly onFocus={event=>event.currentTarget.select()}/>
      <div className="service-actions">
        <button type="button" className="maker-secondary" disabled={busy} onClick={()=>run(async()=>{
          const current=await refresh({withHistory:false});
          if(!current||!alive.current||!open.current)return;
          if(current.link?.id!==activeLink.id||!(Date.parse(current.link.expiresAt)>Date.now())){
            setError('초대 링크가 바뀌었거나 만료되었습니다. 현재 링크를 확인해 주세요.');
            return;
          }
          try{await navigator.clipboard.writeText(link);if(alive.current)setMessage('링크를 복사했습니다.')}
          catch{if(alive.current)setMessage('위 링크를 직접 선택하고 복사해 주세요.')}
        })}>링크 복사</button>
      </div>
    </div>}
    <dialog ref={revokeDialog} className="maker-dialog" aria-labelledby="invite-revoke-title"
      aria-describedby="invite-revoke-description" onCancel={event=>{event.preventDefault();closeRevokeDialog()}}>
      <h2 id="invite-revoke-title">초대 링크를 폐기할까요?</h2>
      <p id="invite-revoke-description">링크를 폐기하면 새 신청을 받을 수 없고, 이 링크의 유효한 대기 신청이 모두 취소됩니다. 이미 승인된 그룹원은 유지됩니다. 링크를 자연 만료되도록 두면 새 신청만 막히며, 기존 대기 신청은 각자 신청 만료 시각까지 유지됩니다.</p>
      <div className="service-actions">
        <button type="button" className="maker-secondary" autoFocus onClick={closeRevokeDialog}>돌아가기</button>
        <button type="button" className="maker-primary" onClick={revoke}>링크 폐기 및 대기 신청 취소</button>
      </div>
    </dialog>
    <button type="button" className="maker-secondary" disabled={busy} onClick={()=>run(refresh,{keepResult:true})}>초대 목록 새로고침</button>
    <h4>진행 중인 초대</h4>
    {queue?.rows.length===0&&<p>진행 중인 초대 없음</p>}
    {queue?.rows.map(row=><Application key={row.id} row={row}>
      <div className="service-actions">
        {row.status==='pending'&&<>
          <button type="button" className="maker-primary" disabled={busy} onClick={()=>decide(row,'approve')}>가입 승인</button>
          <button type="button" className="maker-secondary" disabled={busy} onClick={()=>decide(row,'reject')}>가입 거절</button>
        </>}
        <button type="button" className="maker-secondary" disabled={busy} onClick={()=>decide(row,'revoke')}>초대 취소</button>
      </div>
    </Application>)}
    <details onToggle={event=>{
      if(event.target!==event.currentTarget)return;
      historyOpen.current=event.currentTarget.open;
      if(historyOpen.current)void loadHistory();
      else{historyVersion.current++;setHistory(null);setHistoryError(false)}
    }}>
      <summary>종료된 초대 기록</summary>
      <p>공유 링크 신청은 처리되거나 만료된 뒤 30일 동안 확인할 수 있습니다.</p>
      <form className="service-known" onSubmit={event=>{
        event.preventDefault();
        if(searchInvalid||!search.trim())return;
        filter.current=search.trim();void loadHistory();
      }}>
        <label htmlFor="inviteHistorySearch">종료 기록에서 확인 코드 검색</label>
        <input id="inviteHistorySearch" type="search" value={search} onChange={event=>setSearch(event.target.value)} autoComplete="off" maxLength={10}/>
        <button className="maker-secondary" disabled={searchInvalid||!search.trim()}>검색</button>
        {filter.current&&<button type="button" className="maker-secondary" onClick={()=>{
          setSearch('');filter.current=null;void loadHistory();
        }}>전체 기록 보기</button>}
      </form>
      {historyError?<p role="alert">기록을 불러오지 못했습니다.</p>:history?
        history.rows.length?history.rows.map(row=><Application key={row.id} row={row}/>):
          <p>{filter.current?'일치하는 초대 기록 없음':'종료된 초대 기록 없음'}</p>:
        <p role="status">기록을 불러오는 중입니다.</p>}
      {history&&<div className="service-actions">
        <button type="button" className="maker-secondary" onClick={()=>loadHistory()}>최신 기록</button>
        {history.next&&<button type="button" className="maker-secondary" onClick={()=>loadHistory(history.next)}>이전 기록</button>}
      </div>}
    </details>
    {busy&&<p role="status">서버 확인 중…</p>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
