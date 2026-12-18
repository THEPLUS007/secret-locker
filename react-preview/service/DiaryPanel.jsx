import React,{useLayoutEffect,useRef,useState} from 'react';
import {validLetterText} from './rpc.mjs';

const blank={title:'',body:''};
const denied='다이어리를 열 수 없습니다.';
const fetchError='다이어리를 불러오지 못했습니다. 다시 시도해 주세요.';

export function OwnerDiary({api,lockerId,onSessionLost}){
  const [open,setOpen]=useState(false);
  return <details className="service-invite" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>다이어리 관리</summary>
    {open&&<DiaryEditor api={api} lockerId={lockerId} onSessionLost={onSessionLost}/>}
  </details>;
}

function DiaryEditor({api,lockerId,onSessionLost}){
  const [saved,setSaved]=useState(undefined);
  const [form,setForm]=useState(blank);
  const [busy,setBusy]=useState(false);
  const [conflict,setConflict]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const alive=useRef(false);
  const pending=useRef(false);

  async function run(action){
    if(!alive.current||pending.current)return;
    pending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    try{await action()}
    catch(e){
      if(!alive.current)return;
      if(e.kind==='session'){onSessionLost();return}
      if(e.kind==='denied'){
        setSaved(undefined);
        setForm(blank);
      }
      if(e.kind==='conflict')setConflict(true);
      setError(e.kind==='denied'?denied:e.kind==='conflict'
        ? '서버의 다이어리가 바뀌었습니다. 목록을 다시 불러와 최신 상태를 확인해 주세요.'
        : fetchError);
    }finally{
      pending.current=false;
      if(alive.current)setBusy(false);
    }
  }
  function reload(){
    return run(async()=>{
      const data=await api.readDraft(lockerId);
      if(!alive.current)return;
      setSaved(data);
      setForm(data?{title:data.title,body:data.body}:blank);
      setConflict(false);
    });
  }
  useLayoutEffect(()=>{
    alive.current=true;
    void reload();
    return()=>{alive.current=false};
  },[api,lockerId]);

  const loaded=saved!==undefined;
  const base=saved??blank;
  const dirty=form.title!==base.title||form.body!==base.body;
  const valid=validLetterText(form.title,120)&&validLetterText(form.body,2000);
  const published=saved?.publishedRevision!=null;
  const actionDisabled=busy||conflict||!loaded;

  function save(e){
    e.preventDefault();
    if(actionDisabled||!dirty||!valid)return;
    run(async()=>{
      const data=await api.save(lockerId,form,saved?.version??0);
      if(!alive.current)return;
      setSaved(data);
      setForm({title:data.title,body:data.body});
      setNotice('다이어리 초안을 저장했습니다.');
    });
  }
  function publication(action){
    if(actionDisabled||!saved||(action==='publish'&&(dirty||saved.publishedRevision===saved.revision))
      ||(action==='unpublish'&&!published))return;
    run(async()=>{
      const data=await api[action](lockerId,saved.version);
      if(!alive.current)return;
      setSaved(data);
      setNotice(action==='publish'?'그룹에 다이어리를 공개했습니다.':'공개를 취소했습니다. 저장한 초안은 보관되어 있습니다.');
    });
  }

  return <>
    {busy&&<p role="status">다이어리를 확인하는 중입니다.</p>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {(!loaded||conflict)&&!busy&&<button type="button" className="maker-secondary" onClick={reload}>다이어리 다시 불러오기</button>}
    {loaded&&<form className="letter-form" aria-label="다이어리 작성" onSubmit={save}>
      <p>초안을 저장한 뒤 그룹에 공개하면 승인된 그룹원이 읽을 수 있습니다.</p>
      <label>다이어리 제목<input disabled={busy} value={form.title}
        onChange={e=>setForm({...form,title:e.target.value})}/></label>
      <label>다이어리 본문<textarea rows={5} disabled={busy} value={form.body}
        onChange={e=>setForm({...form,body:e.target.value})}/></label>
      {!valid&&dirty&&<p>제목은 120자, 본문은 2,000자까지 입력할 수 있습니다.</p>}
      <p>{dirty?'저장 전 변경 있음':published?saved.publishedRevision===saved.revision?'그룹에 공개 중':'저장된 미공개 수정 있음':saved?'비공개 초안 저장됨':'작성 중'}</p>
      <div className="service-actions">
        <button className="maker-primary" disabled={actionDisabled||!dirty||!valid}>다이어리 초안 저장</button>
        <button type="button" className="maker-secondary" disabled={actionDisabled||!saved||dirty||saved.publishedRevision===saved.revision}
          onClick={()=>publication('publish')}>그룹에 공개</button>
        {published&&<button type="button" className="maker-secondary" disabled={actionDisabled}
          onClick={()=>publication('unpublish')}>공개 취소</button>}
      </div>
    </form>}
  </>;
}

export function PublishedDiary({api,lockerId,onSessionLost}){
  const [state,setState]=useState({phase:'loading'});
  const [attempt,setAttempt]=useState(0);

  useLayoutEffect(()=>{
    let active=true;
    let pending=false;
    async function load(){
      if(!active||pending)return;
      pending=true;
      try{
        const data=await api.read(lockerId);
        if(active)setState(data?{phase:'ready',data}:{phase:'empty'});
      }catch(e){
        if(!active)return;
        setState({phase:e.kind==='denied'||e.kind==='session'?'denied':'error'});
        if(e.kind==='session')onSessionLost();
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
  },[api,lockerId,attempt,onSessionLost]);

  if(state.phase==='loading')return <p role="status">다이어리를 불러오는 중입니다.</p>;
  if(state.phase==='empty')return <p>아직 공개된 추억이 없습니다.</p>;
  if(state.phase==='denied')return <p role="alert">{denied}</p>;
  if(state.phase==='error')return <div className="letter-reader"><p role="alert">{fetchError}</p>
    <button type="button" className="maker-secondary" onClick={()=>{setState({phase:'loading'});setAttempt(n=>n+1)}}>다시 시도</button>
  </div>;
  return <div className="letter-reader"><h3>{state.data.title}</h3><p className="letter-body">{state.data.body}</p></div>;
}
