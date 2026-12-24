import React,{useEffect,useRef,useState} from 'react';

export function memberLabel(id,name){
  return name ? `${name} · ${id.slice(-8)}` : `그룹원 · ${id.slice(-8)}`;
}

export function useMemberNames(api,record,accountId,onSessionLost){
  const id=record?.id,role=record?.role;
  const membership=role==='owner'?record.members.join(','):accountId;
  const scope=id?`${id}:${role}:${membership}`:'';
  const [view,setView]=useState(null),[retry,setRetry]=useState(0);
  const request=useRef(null);
  useEffect(()=>{
    if(!scope)return;
    const current={};
    request.current=current;
    api.memberNames(id).then(rows=>{
      if(request.current!==current)return;
      const allowed=new Set(membership.split(','));
      setView({scope,retry,rows:rows.filter(row=>allowed.has(row.id))});
    }).catch(error=>{
      if(request.current!==current)return;
      setView({scope,retry,error:true});
      if(error.kind==='session')onSessionLost();
    });
    return ()=>{request.current=null};
  },[api,id,membership,scope,retry,onSessionLost]);
  const active=view?.scope===scope&&view?.retry===retry?view:null;
  const reload=()=>setRetry(value=>value+1);
  async function save(row,name){
    const current=request.current;
    if(!active||!current)return false;
    let saved;
    try{saved=await api.saveMemberName(id,row.id,row.instanceId,name)}
    catch(error){
      if(request.current===current&&error.kind==='session')onSessionLost();
      if(request.current!==current)return false;
      throw error;
    }
    if(request.current!==current)return false;
    setView(prev=>prev?.scope===scope&&prev.retry===retry
      ?{...prev,rows:prev.rows.map(item=>item.instanceId===saved.instanceId?saved:item)}:prev);
    return true;
  }
  return {rows:active?.rows??[],error:active?.error,reload,save};
}

export function MemberNameEditor({row,self=false,save}){
  const [editing,setEditing]=useState(self&&!row.name),[value,setValue]=useState(row.name??'');
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
  const open=useRef(null);
  function close(){setEditing(false);requestAnimationFrame(()=>open.current?.focus())}
  async function submit(event){
    event.preventDefault();
    if(busy)return;
    setBusy(true);setMessage('');setFailed(false);
    try{
      if(await save(row,value.trim()||null)){
        setMessage(value.trim()?'표시 이름을 저장했습니다.':'표시 이름을 지웠습니다.');close();
      }
    }catch(error){setFailed(true);setMessage(error.kind==='denied'?'현재 그룹원에게만 이름을 설정할 수 있습니다. 관물대를 다시 열어 주세요.':error.message)}
    finally{setBusy(false)}
  }
  return <div>
    {self&&<p>내 표시 이름 <bdi>{row.name??row.id.slice(-8)}</bdi></p>}
    {editing?<form className="service-known" aria-label={self?'내 표시 이름 설정':'그룹원 표시 이름 설정'} onSubmit={submit}>
      <label htmlFor={`member-name-${row.instanceId}`}>표시 이름 (선택)</label>
      <input id={`member-name-${row.instanceId}`} value={value} maxLength={48} autoComplete="off" disabled={busy} onChange={event=>setValue(event.target.value)}/>
      <button className="maker-primary" disabled={busy}>표시 이름 저장</button>
      <p className="maker-local-note">이 관물대에서 사용할 이름을 24자까지 입력하세요. 비워 두면 짧은 초대용 ID가 표시됩니다.</p>
      <button type="button" className="maker-secondary" disabled={busy} onClick={close}>{self&&!row.name?'나중에':'취소'}</button>
    </form>:<button ref={open} type="button" className="maker-secondary" onClick={()=>{setValue(row.name??'');setMessage('');setEditing(true)}}>{self?'내 표시 이름 편집':'그룹원 이름 편집'}</button>}
    {message&&<p role={failed?'alert':'status'}>{message}</p>}
  </div>;
}
