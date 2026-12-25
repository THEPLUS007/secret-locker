import React,{useEffect,useRef,useState} from 'react';
import {isId,isInviteRecipientSearch} from './rpc.mjs';
import {inviteLink} from './invite-link.mjs';
const statusLabel={issued:'신청 전',pending:'승인 대기',approved:'승인됨',rejected:'거절됨',revoked:'취소됨',expired:'만료됨'};
function inviteError(e){return e.kind==='denied'?'이 초대를 이용할 수 없습니다. 받은 계정과 유효 기간을 확인해 주세요.':e.kind==='input'?'초대 대상 ID 또는 기존 초대·한도를 확인해 주세요.':e.message||'초대를 확인할 수 없습니다.';}
export function InviteIdentity({id}){const field=useRef(null),[note,setNote]=useState('');return <details className="service-invite"><summary>내 초대용 ID</summary><p>나를 초대할 관물대 주인에게 이 ID만 전달하세요.</p><input ref={field} aria-label="내 초대용 ID" readOnly value={id} onFocus={e=>e.currentTarget.select()}/><button className="maker-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(id);setNote('ID를 복사했습니다.')}catch{field.current?.focus();field.current?.select();setNote('선택된 ID를 직접 복사해 주세요.')}}}>ID 복사</button>{note&&<p role="status">{note}</p>}</details>}
export function InviteRequest({api,token,onConsumed,onSessionLost}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);const alive=useRef(true),pending=useRef(false),latest=useRef(token);latest.current=token;
  useEffect(()=>()=>{alive.current=false},[]);
  useEffect(()=>{if(token){setMessage('');setFailed(false)}},[token]);
  async function request(){if(pending.current||!token)return;pending.current=true;setBusy(true);setMessage('');setFailed(false);try{await api.inviteRequest(token);if(alive.current&&latest.current===token){onConsumed();setMessage('가입 신청을 보냈습니다. 주인이 승인하기 전에는 관물대를 열 수 없습니다. 승인 후 목록을 새로고침해 주세요.')}}catch(e){if(alive.current&&latest.current===token){setFailed(true);setMessage(e.kind==='denied'
    ? '이 초대를 이용할 수 없습니다. 다른 계정으로 로그인했다면 로그아웃하고 원래 초대 링크를 다시 열어 초대받은 Google 계정으로 로그인해 주세요. 계정이 맞다면 링크의 유효 기간을 확인해 주세요.'
    : inviteError(e));if(e.kind==='session')onSessionLost()}}finally{pending.current=false;if(alive.current)setBusy(false)}}
  if(!token&&!message)return null;
  return <section className="service-invite records-invitation" aria-label="받은 초대">
    <div className="records-envelope" aria-hidden="true"><span>Secret Locker</span></div>
    <div className="records-invitation-body">
      <ol className="records-steps" aria-label="초대 진행 단계">
        <li aria-current={token?'step':undefined}>가입 신청</li>
        <li aria-current={!token&&!failed?'step':undefined}>승인 대기</li>
        <li>공유본 열기</li>
      </ol>
      <h3>{token?'관물대 초대가 도착했어요':'가입 신청을 보냈어요'}</h3>{token&&<><p>현재 로그인 계정으로 신청합니다. 주인의 별도 승인이 필요합니다.</p><div className="service-actions"><button className="maker-primary" disabled={busy} onClick={request}>가입 신청</button><button className="maker-secondary" disabled={busy} onClick={()=>{onConsumed();setMessage('');setFailed(false)}}>초대 닫기</button></div></>}{message&&<p role={failed?'alert':'status'}>{message}</p>}</div></section>;
}
function InviteRecipient({id}){
  return <details><summary>받는 계정 · {id.slice(-8)}</summary>
    <input aria-label="받는 계정 초대용 ID" value={id} readOnly onFocus={event=>event.currentTarget.select()}/>
  </details>;
}

export function OwnerInvites({api,lockerId,accountId,onMembersChanged,onSessionLost}){
  const [opened,setOpened]=useState(false),[rows,setRows]=useState([]),[recipient,setRecipient]=useState(''),[link,setLink]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
  const [listError,setListError]=useState(false);
  const [historyOpen,setHistoryOpen]=useState(false),[history,setHistory]=useState(null),[historyError,setHistoryError]=useState(false);
  const [search,setSearch]=useState('');
  const historyFilter=useRef(null),historyVisible=useRef(false),historyRequest=useRef(0);
  const searchValue=search.trim();
  const searchInvalid=searchValue!==''&&!isInviteRecipientSearch(searchValue);
  async function loadHistory(before=null){
    const request=++historyRequest.current;
    setHistoryError(false);
    setHistory(null);
    try{
      const page=await api.invitePage(lockerId,true,before,historyFilter.current);
      if(alive.current&&historyVisible.current&&request===historyRequest.current)setHistory(page);
    }catch(error){
      if(!alive.current||!historyVisible.current||request!==historyRequest.current)return;
      setHistoryError(true);
      if(error.kind==='session')onSessionLost();
    }
  }
  function searchHistory(event){
    event.preventDefault();
    if(searchInvalid||!searchValue)return;
    historyFilter.current=searchValue;
    void loadHistory();
  }
  function clearSearch(){
    setSearch('');
    historyFilter.current=null;
    void loadHistory();
  }
  const pending=useRef(false),alive=useRef(true),visible=useRef(false);useEffect(()=>()=>{alive.current=false},[]);
  async function load(){
    if(!alive.current||!visible.current)return;
    try{
      const {rows}=await api.invitePage(lockerId);
      if(alive.current){setRows(rows);setListError(false)}
      if(historyVisible.current)await loadHistory();
    }catch(e){
      if(!alive.current)return;
      setListError(true);
      if(e.kind==='session')onSessionLost();
    }
  }
  async function run(action,{keepResult=false}={}){
    if(pending.current||!alive.current)return;
    pending.current=true;
    setBusy(true);
    if(!keepResult){setMessage('');setFailed(false)}
    try{await action()}
    catch(e){
      if(alive.current){setFailed(true);setMessage(inviteError(e));if(e.kind==='session')onSessionLost()}
    }finally{
      pending.current=false;
      if(alive.current)setBusy(false);
    }
  }
  function issue(e){
    e.preventDefault();
    run(async()=>{
      setLink('');
      const result=await api.inviteCreate(lockerId,recipient.trim());
      if(!alive.current)return;
      if(visible.current)setLink(inviteLink(location.href,result.token));
      setRecipient('');
      setMessage('초대 링크를 만들었습니다. 24시간 동안 유효합니다.');
      await load();
    });
  }
  function decide(id,decision){
    run(async()=>{
      await api.inviteDecide(lockerId,id,decision);
      if(!alive.current)return;
      setMessage(decision==='approve'?'가입을 승인했습니다. 공유한 버전만 열람할 수 있습니다.':'가입 신청을 거절했습니다.');
      if(decision==='approve')onMembersChanged();
      await load();
    });
  }
  function revoke(id){
    run(async()=>{
      await api.inviteRevoke(lockerId,id);
      if(!alive.current)return;
      setLink('');
      setMessage('초대를 취소했습니다.');
      await load();
    });
  }
  const refresh=()=>run(load,{keepResult:true});
  return <details className="service-invite" open={opened} onToggle={e=>{const next=e.currentTarget.open;visible.current=next;setOpened(next);if(next)void refresh();else{setLink('');historyVisible.current=false;historyRequest.current++;setHistoryOpen(false);setHistory(null)}}}><summary>그룹원 초대 · 가입 신청 관리</summary>
    <p>받는 사람의 초대용 ID를 확인해 링크를 전달하세요. 전달된 링크만으로는 열 수 없으며 지정 계정의 신청을 주인이 승인해야 합니다.</p>
    <form className="service-known" onSubmit={issue}><label htmlFor="inviteRecipient">받는 사람 초대용 ID</label><input id="inviteRecipient" maxLength={36} value={recipient} onChange={e=>setRecipient(e.target.value)} autoComplete="off"/><button className="maker-primary" disabled={busy||!isId(recipient.trim())||recipient.trim().toLowerCase()===accountId.toLowerCase()}>초대 링크 만들기</button></form>
    {link&&<div><label htmlFor="inviteLink">초대 링크 (한 번만 표시)</label><input id="inviteLink" value={link} readOnly onFocus={e=>e.currentTarget.select()}/><div className="service-actions"><button className="maker-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(link);setMessage('링크를 복사했습니다.')}catch{setMessage('위 링크를 직접 선택하고 복사해 주세요.')}}}>링크 복사</button><button className="maker-secondary" onClick={()=>setLink('')}>링크 숨기기</button></div></div>}
    <div className="service-actions"><button className="maker-secondary" disabled={busy} onClick={refresh}>초대 목록 새로고침</button></div>
    <h4>진행 중인 초대</h4>
    {listError?<p role="alert">초대 목록을 새로고침하지 못했습니다. 목록을 다시 불러와 주세요.</p>:rows.length===0?<p>진행 중인 초대 없음</p>:rows.map(row=><div className="service-invite-row" key={row.id}><InviteRecipient id={row.recipientId}/><p>{statusLabel[row.status]} · 만료 {new Date(row.expiresAt).toLocaleString('ko-KR')}</p><div className="service-actions">{row.status==='pending'&&<><button className="maker-primary" disabled={busy} onClick={()=>decide(row.id,'approve')}>가입 승인</button><button className="maker-secondary" disabled={busy} onClick={()=>decide(row.id,'reject')}>가입 거절</button></>}{['issued','pending'].includes(row.status)&&<button className="maker-secondary" disabled={busy} onClick={()=>revoke(row.id)}>초대 취소</button>}</div></div>)}
    <details open={historyOpen} onToggle={event=>{
      const open=event.currentTarget.open;
      if(open===historyVisible.current)return;
      historyVisible.current=open;setHistoryOpen(open);
      if(open)void loadHistory();
      else{historyRequest.current++;setHistory(null);setHistoryError(false)}
    }}>
      <summary>종료된 초대 기록</summary>
      <p>승인·거절·취소·만료 기록입니다. 현재 그룹원과는 별도입니다.</p>
      <form className="service-known" onSubmit={searchHistory}>
        <label htmlFor="inviteHistorySearch">종료 기록에서 받는 계정 검색</label>
        <input id="inviteHistorySearch" type="search" value={search} onChange={event=>setSearch(event.target.value)}
          autoComplete="off" maxLength={36} aria-describedby="inviteHistorySearchHelp"
          aria-invalid={searchInvalid} />
        <button className="maker-secondary" disabled={searchInvalid||!searchValue}>검색</button>
      </form>
      <p id="inviteHistorySearchHelp">짧은 ID 8자리 또는 전체 초대용 ID를 입력하세요.</p>
      {historyFilter.current&&<div className="service-actions">
        <p>받는 계정 ID 검색 결과</p>
        <button type="button" className="maker-secondary" onClick={clearSearch}>전체 기록 보기</button>
      </div>}
      {historyError?<p role="alert">기록을 불러오지 못했습니다. <button className="maker-secondary" onClick={()=>loadHistory()}>최신 기록 다시 불러오기</button></p>:
        !history?<p role="status">기록을 불러오는 중입니다.</p>:history.rows.length===0?<p>{historyFilter.current?'일치하는 초대 기록 없음':'종료된 초대 기록 없음'}</p>:
          <ul>{history.rows.map(row=><li key={row.id}><InviteRecipient id={row.recipientId}/>{statusLabel[row.status]} · 만료 {new Date(row.expiresAt).toLocaleString('ko-KR')}</li>)}</ul>}
      {history&&<div className="service-actions">
        <button className="maker-secondary" onClick={()=>loadHistory()}>최신 기록</button>
        {history.next&&<button className="maker-secondary" onClick={()=>loadHistory(history.next)}>이전 기록</button>}
      </div>}
    </details>
    <p className="maker-local-note">이미 승인된 그룹원의 접근을 끊으려면 위 그룹원 제거 버튼을 이용하세요.</p>
    {busy&&<p role="status">서버 확인 중…</p>}
    {message&&<p role={failed?'alert':'status'}>{message}</p>}
  </details>;
}
