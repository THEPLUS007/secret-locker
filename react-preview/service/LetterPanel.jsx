import {memberLabel} from './MemberName';
import React,{useLayoutEffect,useRef,useState} from 'react';
import {validLetterText} from './rpc.mjs';

const label={common:'공통 편지',personal:'개인 편지'};
const itemKey=({kind,id})=>kind+':'+id;
const blank=kind=>({kind,id:null,title:'',body:'',recipientId:'',recipientActive:false,publicationRevoked:false,revision:0,publishedRevision:null});
const unavailable='편지를 열 수 없습니다.';
const publicationLabel=(row,editing=false)=>{
  if(row.publicationRevoked)return '발행 취소됨';
  if(row.publishedRevision===null)return editing?'비공개 초안 저장됨':'미발행';
  if(row.publishedRevision===row.revision)return '발행됨';
  return editing?'저장된 미발행 수정 있음':'미발행 수정 있음';
};
const isSameDraft=(a,b)=>['title','body','recipientId'].every(k=>a[k]===b[k]);

export function OwnerLetters({api,lockerId,members,names,onSessionLost}){
  const [open,setOpen]=useState(false);
  return <details className="service-invite" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>편지 관리</summary>
    {open&&<LetterEditor api={api} lockerId={lockerId} members={members} names={names} onSessionLost={onSessionLost}/>}
  </details>;
}

function LetterEditor({api,lockerId,members,names,onSessionLost}){
  const [rows,setRows]=useState([]);
  const [form,setForm]=useState(()=>blank('common'));
  const [saved,setSaved]=useState(()=>blank('common'));
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState('');
  const [error,setError]=useState('');
  const [listError,setListError]=useState(false);
  const alive=useRef(false);
  const pending=useRef(false);

  async function load(){
    try{
      const data=await api.listDrafts(lockerId);
      if(alive.current){setRows(data);setListError(false)}
    }catch(e){
      if(!alive.current)return;
      setRows([]);
      setListError(true);
      if(e.kind==='denied')select(blank(form.kind));
      if(e.kind==='session')onSessionLost();
    }
  }

  async function run(action){
    if(pending.current||!alive.current)return;
    pending.current=true;
    setBusy(true);
    setResult('');
    setError('');
    try{await action()}catch(e){
      if(alive.current){
        if(e.kind==='session')onSessionLost();
        setError(e.kind==='denied'?'편지나 받는 그룹원을 확인할 수 없습니다. 개인 편지는 현재 그룹원을 다시 선택해 저장해 주세요.'
          :e.kind==='conflict'?'다른 곳에서 초안이 바뀌었습니다. 목록에서 다시 열어 주세요.'
          :'편지 요청을 완료할 수 없습니다. 다시 시도해 주세요.');
      }
    }finally{
      pending.current=false;
      if(alive.current)setBusy(false);
    }
  }

  useLayoutEffect(()=>{
    alive.current=true;
    void run(load);
    return()=>{alive.current=false};
  },[api,lockerId]);

  function select(draft){
    setForm(draft.kind==='personal'&&draft.id&&!draft.recipientActive?{...draft,recipientId:''}:draft);
    setSaved(draft);
  }
  function start(kind){
    select(blank(kind));
    setResult('');
    setError('');
  }
  function edit(row){
    run(async()=>{
      const draft=await api.readDraft(lockerId,row.kind,row.id);
      if(alive.current)select(draft);
    });
  }
  function save(e){
    e.preventDefault();
    run(async()=>{
      const record=await api.save(lockerId,form);
      if(!alive.current)return;
      select({...form,...record,recipientActive:form.kind==='personal'});
      setResult('편지 초안을 비공개로 저장했습니다.');
      await load();
    });
  }
  function publish(){
    run(async()=>{
      let record;
      try{record=await api.publish(lockerId,saved)}catch(error){
        if(error.kind==='denied'&&alive.current)await load();
        throw error;
      }
      if(!alive.current)return;
      select({...saved,publishedRevision:record.revision,publicationRevoked:false});
      setResult('저장한 편지를 발행했습니다.');
      await load();
    });
  }

  function deletePersonal(){
    if(!window.confirm('개인 편지를 삭제할까요? 비공개 초안과 발행본이 함께 삭제되며 복구할 수 없습니다.'))return;
    run(async()=>{
      await api.deletePersonal(lockerId,saved);
      if(!alive.current)return;
      select(blank('personal'));
      setResult('개인 편지를 삭제했습니다.');
      await load();
    });
  }

  const memberKey=members.join(',');
  const previousMembers=useRef(memberKey);
  useLayoutEffect(()=>{
    if(previousMembers.current===memberKey||busy)return;
    previousMembers.current=memberKey;
    void run(load);
  },[memberKey,busy]);

  const latest=rows.find(row=>row.kind===saved.kind&&row.id===saved.id&&row.revision===saved.revision)??saved;
  const hasRecipient=form.kind==='common'||members.includes(form.recipientId);
  const staleRecipient=form.kind==='personal'&&!!saved.id&&(!latest.recipientActive||!members.includes(saved.recipientId));
  const priorRecipient=saved.recipientId;
  const dirty=!isSameDraft(staleRecipient&&!form.recipientId?{...form,recipientId:priorRecipient}:form,saved);
  useLayoutEffect(()=>{
    if(staleRecipient)setForm(draft=>draft.recipientId===priorRecipient?{...draft,recipientId:''}:draft);
  },[staleRecipient,priorRecipient]);
  const canSave=hasRecipient&&validLetterText(form.title,120)&&validLetterText(form.body,12000)&&(!form.id||dirty||staleRecipient);
  const canPublish=!!saved.id&&!dirty&&hasRecipient&&!staleRecipient&&saved.publishedRevision!==saved.revision;
  const update=(key,value)=>setForm(draft=>({...draft,[key]:value}));

  return <>
    <p>초안은 주인만 볼 수 있습니다. 저장한 편지는 발행 버튼을 눌러야 수신자에게 보입니다.</p>
    <div className="service-actions">
      <button type="button" className="maker-secondary" disabled={busy} onClick={()=>start('common')}>새 공통 편지</button>
      <button type="button" className="maker-secondary" disabled={busy} onClick={()=>start('personal')}>새 개인 편지</button>
      <button type="button" className="maker-secondary" disabled={busy} onClick={()=>run(load)}>편지 목록 새로고침</button>
    </div>
    {listError&&<p role="alert">편지 목록을 불러오지 못했습니다.</p>}
    <div className="service-list">{rows.map(row=><button type="button" className="maker-secondary" key={itemKey(row)} disabled={busy}
      onClick={()=>edit(row)}>{label[row.kind]} · {row.title} · {publicationLabel(row)}</button>)}</div>
    <form className="letter-form" onSubmit={save} aria-label={label[form.kind]+' 작성'}>
      <strong>{label[form.kind]} 작성</strong>
      {form.kind==='personal'&&<label>받는 그룹원
        <select disabled={busy} value={hasRecipient?form.recipientId:''} onChange={e=>update('recipientId',e.target.value)}>
          <option value="">승인된 그룹원 선택</option>
          {members.map((id,index)=><option key={id} value={id}>{names?.get(id)?.name?memberLabel(id,names.get(id).name):`그룹원 ${index+1} · ${id.slice(-8)}`}</option>)}
        </select></label>}
      <label>편지 제목<input disabled={busy} value={form.title} onChange={e=>update('title',e.target.value)}/></label>
      <label>편지 본문<textarea disabled={busy} rows={5} value={form.body} onChange={e=>update('body',e.target.value)}/></label>
      {staleRecipient&&<p>받는 사람의 가입 상태가 바뀌었습니다. 현재 그룹원을 다시 선택하고 초안을 저장한 뒤 발행해 주세요.</p>}
      {latest.publicationRevoked&&<p>이전 발행본은 받는 사람이 열 수 없습니다. 초안은 보존됩니다.</p>}
      <p>{saved.id?publicationLabel(latest,true):'작성 중'}{dirty?' · 저장 전 변경 있음':''}</p>
      <div className="service-actions">
        <button className="maker-primary" disabled={busy||!canSave}>편지 초안 저장</button>
        <button type="button" className="maker-secondary" disabled={busy||!canPublish} onClick={publish}>저장한 편지 발행</button>
        {saved.kind==='personal'&&saved.id&&<button type="button" className="maker-secondary" disabled={busy} onClick={deletePersonal}>개인 편지 삭제</button>}
      </div>
      {result&&<p role="status">{result}</p>}
      {error&&<p role="alert">{error}</p>}
    </form>
  </>;
}

export function ReceivedLetters({api,lockerId,onSessionLost}){
  const [selection,setSelection]=useState(null);
  const [attempt,setAttempt]=useState(0);
  const [state,setState]=useState(null);
  const [focusList,setFocusList]=useState(false);
  const heading=useRef(null);
  const requestKey=(selection?itemKey(selection):'list')+':'+attempt;
  const current=state?.key===requestKey?state:null;

  useLayoutEffect(()=>{
    if(focusList&&heading.current){heading.current.focus();setFocusList(false)}
  },[focusList,current]);

  useLayoutEffect(()=>{
    let active=true;
    let pending=false;
    async function load(){
      if(!active||pending)return;
      pending=true;
      try{
        const data=selection?await api.read(lockerId,selection.kind,selection.id):await api.list(lockerId);
        if(active)setState({key:requestKey,data});
      }catch(e){
        if(active){
          setState({key:requestKey,error:e.kind==='denied'?unavailable:'편지를 불러오지 못했습니다. 다시 시도해 주세요.'});
          if(e.kind==='session')onSessionLost();
        }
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
  },[api,lockerId,requestKey,selection,onSessionLost]);

  function navigate(next){
    setState(null);
    setSelection(next);
    if(!next)setFocusList(true);
  }

  return <div className="letter-reader">
    {selection&&<button type="button" className="return-action" onClick={()=>navigate(null)}>편지 목록으로 돌아가기</button>}
    {!selection&&<h3 ref={heading} tabIndex={-1}>받은 편지</h3>}
    {!current?<p role="status">편지를 불러오는 중입니다.</p>
      :current.error?<><p role="alert">{current.error}</p><button type="button" className="maker-secondary" onClick={()=>{setState(null);setAttempt(n=>n+1)}}>다시 시도</button></>
      :selection?<><h3>{current.data.title}</h3><p className="letter-body">{current.data.body}</p></>
      :current.data.length===0?<p>받은 편지가 없습니다.</p>
      :<ul className="service-list">{current.data.map(row=><li key={itemKey(row)}>
        <button type="button" className="maker-secondary" onClick={()=>navigate({kind:row.kind,id:row.id})}>{label[row.kind]} · {row.title}</button>
      </li>)}</ul>}
  </div>;
}
