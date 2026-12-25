import React,{useLayoutEffect,useRef,useState} from 'react';
import {validDiaryDate,validLetterText} from './rpc.mjs';

const blank=date=>({date,title:'',body:''});
const denied='다이어리를 열 수 없습니다.';
const fetchError='다이어리를 불러오지 못했습니다. 다시 시도해 주세요.';
const today=()=>{
  const date=new Date();
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
};
const ordered=rows=>[...rows].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));

export function OwnerDiary({api,lockerId,onSessionLost}){
  const [open,setOpen]=useState(false);
  return <details className="service-invite" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>다이어리 관리</summary>
    {open&&<DiaryEditor api={api} lockerId={lockerId} onSessionLost={onSessionLost}/>}
  </details>;
}

function DiaryEditor({api,lockerId,onSessionLost}){
  const [entries,setEntries]=useState(undefined);
  const [selected,setSelected]=useState(null);
  const [form,setForm]=useState(()=>blank(today()));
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
        setEntries(undefined);
        setSelected(null);
        setForm(blank(today()));
      }
      if(e.kind==='conflict')setConflict(true);
      setError(e.kind==='diary-date-conflict'?e.message:e.kind==='denied'?denied:e.kind==='conflict'
        ?'서버의 다이어리 기록이 바뀌었습니다. 목록을 다시 불러와 최신 상태를 확인해 주세요.'
        :fetchError);
    }finally{
      pending.current=false;
      if(alive.current)setBusy(false);
    }
  }
  function reload(){
    return run(async()=>{
      const rows=await api.listDrafts(lockerId);
      if(!alive.current)return;
      const current=rows.find(row=>row.id===selected?.id)??rows[0]??null;
      setEntries(rows);
      setSelected(current);
      setForm(current?{date:current.date,title:current.title,body:current.body}:blank(today()));
      setConflict(false);
    });
  }
  useLayoutEffect(()=>{
    alive.current=true;
    void reload();
    return()=>{alive.current=false};
  },[api,lockerId]);

  const loaded=entries!==undefined;
  const dirty=selected
    ?form.date!==selected.date||form.title!==selected.title||form.body!==selected.body
    :!!form.title||!!form.body;
  const valid=validDiaryDate(form.date)&&validLetterText(form.title,120)&&validLetterText(form.body,2000);
  const published=selected?.publishedRevision!=null;
  const actionDisabled=busy||conflict||!loaded;

  function choose(entry){
    if(dirty&&!window.confirm('저장하지 않은 다이어리 기록 변경을 버릴까요?'))return;
    setSelected(entry);
    setForm({date:entry.date,title:entry.title,body:entry.body});
    setError('');
    setNotice('');
  }
  function newEntry(){
    if(dirty&&!window.confirm('저장하지 않은 다이어리 기록 변경을 버릴까요?'))return;
    setSelected(null);
    setForm(blank(today()));
    setConflict(false);
    setError('');
    setNotice('');
  }
  function save(event){
    event.preventDefault();
    if(actionDisabled||!dirty||!valid)return;
    run(async()=>{
      const data=await api.saveEntry(lockerId,{
        id:selected?.id??null,date:form.date,title:form.title,body:form.body
      },selected?.version??0);
      if(!alive.current)return;
      setEntries(rows=>ordered([...rows.filter(row=>row.id!==data.id),data]));
      setSelected(data);
      setForm({date:data.date,title:data.title,body:data.body});
      setNotice('다이어리 기록을 저장했습니다.');
    });
  }
  function publication(action){
    if(actionDisabled||!selected||(action==='publish'&&(dirty||selected.publishedRevision===selected.revision))
      ||(action==='unpublish'&&!published))return;
    run(async()=>{
      const data=await api[action==='publish'?'publishEntry':'unpublishEntry'](
        lockerId,selected.id,selected.version
      );
      if(!alive.current)return;
      setEntries(rows=>ordered(rows.map(row=>row.id===data.id?data:row)));
      setSelected(data);
      setForm({date:data.date,title:data.title,body:data.body});
      setNotice(action==='publish'?'그룹에 다이어리를 공개했습니다.':'공개를 취소했습니다. 저장한 기록은 보관되어 있습니다.');
    });
  }
  function remove(){
    if(actionDisabled||!selected||!window.confirm('이 날짜의 다이어리 기록과 공개본을 삭제할까요? 복구할 수 없습니다.'))return;
    run(async()=>{
      await api.deleteEntry(lockerId,selected.id,selected.version);
      if(!alive.current)return;
      setEntries(rows=>rows.filter(row=>row.id!==selected.id));
      setSelected(null);
      setForm(blank(today()));
      setNotice('다이어리 기록을 삭제했습니다.');
    });
  }

  return <section className="diary-manager" aria-label="다이어리 기록 관리">
    {busy&&<p role="status">다이어리 기록을 확인하는 중입니다.</p>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {(!loaded||conflict)&&!busy&&<button type="button" className="maker-secondary" onClick={reload}>다이어리 목록 다시 불러오기</button>}
    {loaded&&<>
      <div className="diary-entry-list" role="group" aria-label="저장한 다이어리 기록">
        <h4>저장한 기록</h4>
        {entries.length===0?<p>저장한 다이어리 기록이 없습니다.</p>:entries.map(entry=>
          <button key={entry.id} type="button" className="maker-secondary"
            aria-pressed={selected?.id===entry.id} disabled={busy}
            onClick={()=>choose(entry)}>
            {entry.dateIsMigrationDate?'이전 기록 · 작성일 미상 · ':''}{entry.date} · {entry.title} · {entry.publishedRevision===entry.revision?'공개 중':entry.publishedRevision?'공개본 있음':'비공개'}
          </button>)}
      </div>
      <button type="button" className="maker-secondary" disabled={busy||conflict} onClick={newEntry}>새 날짜의 다이어리 작성</button>
      <form className="letter-form" aria-label="다이어리 작성" onSubmit={save}>
        <p>날짜별로 초안을 저장하고, 선택한 기록만 그룹에 공개하거나 공개 취소할 수 있습니다.</p>
        <label>기록 날짜<input type="date" disabled={busy} value={form.date}
          onChange={event=>setForm({...form,date:event.target.value})}/></label>
        <label>다이어리 제목<input aria-label="다이어리 제목" disabled={busy} value={form.title}
          onChange={event=>setForm({...form,title:event.target.value})}/></label>
        <label>다이어리 본문<textarea aria-label="다이어리 본문" rows={5} disabled={busy} value={form.body}
          onChange={event=>setForm({...form,body:event.target.value})}/></label>
        {!valid&&dirty&&<p>날짜를 선택하고 제목은 120자, 본문은 2,000자까지 입력해 주세요.</p>}
        <p>{dirty?'저장 전 변경 있음':published?selected.publishedRevision===selected.revision?'그룹에 공개 중':'저장된 수정본이 공개되지 않음':selected?'비공개 초안 저장됨':'새 날짜의 기록 작성 중'}</p>
        <div className="service-actions">
          <button className="maker-primary" disabled={actionDisabled||!dirty||!valid}>다이어리 기록 저장</button>
          {selected&&<button type="button" className="maker-secondary"
            disabled={actionDisabled||dirty||selected.publishedRevision===selected.revision}
            onClick={()=>publication('publish')}>그룹에 공개</button>}
          {published&&<button type="button" className="maker-secondary" disabled={actionDisabled}
            onClick={()=>publication('unpublish')}>공개 취소</button>}
          {selected&&<button type="button" className="maker-secondary" disabled={actionDisabled}
            onClick={remove}>기록 삭제</button>}
        </div>
      </form>
    </>}
  </section>;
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
        const rows=await api.listShared(lockerId);
        if(active)setState(rows.length?{phase:'ready',rows}:{phase:'empty'});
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
  return <div className="letter-reader diary-reader">{state.rows.map(entry=><article key={entry.id}>
    <p className="diary-entry-date">{entry.dateIsMigrationDate
      ?`이전 기록 · 작성일 미상 · 이관일 ${entry.date}`:entry.date}</p><h3>{entry.title}</h3>
    <p className="letter-body">{entry.body}</p>
  </article>)}</div>;
}
