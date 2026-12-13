import React, {useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {samples, pages, photoLabels} from './sample-data';
import './styles.css';
import Shelf, {DrawerScene, FrontBayFinish, FrontGuestArt} from './Shelf';

const compartments = [
  {id:'letters', label:'편지·사진첩 문', style:'door-a', items:[['letter','편지 꺼내기','mini-envelope'],['album','사진첩 펼치기','mini-album']]},
  {id:'diaryDrawer', label:'다이어리 서랍', style:'drawer diary-drawer', items:[['diary','다이어리 펼치기','mini-field']]},
  {id:'keepsakes', label:'하단 서랍', style:'drawer', items:[['keepsake','추억 물건 보기','']]}
];
const headings = {letter:'편지 펼쳐보기',album:'사진첩',diary:'다이어리',guest:'방명록 · 클립보드'};
const defaults = {room:'2생활관과 함께',dev:'개발병들과 함께'};
const titleKey = 'locker-album-titles-v1';
const routeKey = 'locker-shelf-camera-v1';
const frontRoute = {view:'front',reader:null};
const comparisonEnabled = window.__LOCKER_COMPARISON__===true;
// In the chosen visitor layout each object belongs to exactly one scene.
function canReadChoice(view,item){
  return (view==='front'&&item==='guest')||
    (view==='shelf'&&(item==='letter'||item==='album'))||
    (view==='drawer'&&item==='diary');
}
function readRoute(){
  const r=history.state?.[routeKey];
  if(r && ['front','shelf','drawer'].includes(r.view) && (r.reader===null || Object.hasOwn(headings,r.reader))){
    if(!comparisonEnabled&&r.mode!=='C')return frontRoute;
    if(r.mode==='C' && r.reader && !canReadChoice(r.view,r.reader)) return {...r,reader:null};
    return r;
  }
  return frontRoute;
}
function putRoute(route, replace=false){
  history[replace?'replaceState':'pushState']({...history.state,[routeKey]:route},'');
}

function loadTitles() {
  const result = {...defaults};
  try {
    const saved = JSON.parse(localStorage.getItem(titleKey));
    for (const key of Object.keys(result)) if (typeof saved?.[key] === 'string') result[key] = saved[key].slice(0,30);
  } catch {}
  return result;
}
function Compartment({part, open, toggle, pick, enter, passive}) {
  return <div className={`mech ${part.style} ${open?'open':''}`}>
    <button className="cover-hit" aria-label={part.label} aria-controls={part.id} aria-expanded={open} onClick={e=>toggle(e.currentTarget)}/>
    {open&&enter&&<button className="shelf-entry" onClick={e=>enter(e.currentTarget)}>{part.id==='diaryDrawer'?'서랍 안쪽 보기':'안쪽 보기'} <span aria-hidden="true">→</span></button>}
    <div id={part.id} className={'inside'+(part.id==='letters'?' duo':'')} inert={!open||passive} aria-hidden={!open}>
      {part.id==='diaryDrawer' && <span className="drawer-pencil" aria-hidden="true"/>}
      {part.items.map(([kind,label,style])=><button key={kind} data-content={kind} className={style && 'mini-prop '+style}
        disabled={passive} aria-hidden={passive||undefined} tabIndex={open&&!passive?0:-1} aria-label={passive?undefined:label} title={passive?undefined:label} onClick={e=>pick(kind,e.currentTarget)}>{label}</button>)}
    </div>
    <span className="cover" aria-hidden="true"/>
  </div>;
}
function Picture({page}) {
  const [sky,hill,land]=[['#e8c38e','#7b8b71','#3a574d'],['#aec7c8','#799c8d','#395f5b'],['#dfb8a0','#a38e7d','#596951']][page];
  return <div className="photo-page"><svg viewBox="0 0 500 280" role="img" aria-label="가상 풍경 이미지">
    <rect width="500" height="280" fill={sky}/><circle cx={110+page*120} cy="72" r="34" fill="#f8e3aa"/>
    <path d="M0 199 70 151 140 179 233 98 312 164 387 113 500 166V280H0Z" fill={hill}/>
    <path d="M0 219Q100 170 186 225T370 207Q422 170 500 216V280H0Z" fill={land}/>
    <path d="M260 280Q322 222 292 195Q361 229 361 280Z" fill="#ead6ab" opacity=".75"/>
  </svg></div>;
}
function Reader({kind,group,title,notes,addNote,onClose,backLabel}) {
  const dialog=useRef(null);
  const [page,setPage]=useState(0);
  const [draft,setDraft]=useState('');
  useLayoutEffect(()=>{dialog.current.showModal()},[]);
  const close=()=>dialog.current.close();
  const isAlbum=kind==='album';
  return <dialog ref={dialog} className="focus-dialog" aria-labelledby="viewTitle" onClose={onClose} onClick={e=>{if(e.target===dialog.current) close()}}>
    <section className="focus-shell"><div className="focus-bar"><h2 id="viewTitle">{headings[kind]}</h2><button onClick={close}>{backLabel}</button></div>
    <div id="scene">{kind==='guest' ?
      <article className="guest-sheet"><div className="guest-ink"><h3>{samples[group].guest[0]}</h3><p>{samples[group].guest[1]}</p>
        {notes.map((note,i)=><p key={i}>{note}</p>)}
        <form onSubmit={e=>{e.preventDefault();if(draft.trim()){addNote(draft.trim());setDraft('')}}}>
          <input aria-label="방명록 예시 한 줄" placeholder="여기에 한 줄 남기기" maxLength={80} value={draft} onChange={e=>setDraft(e.target.value)}/><button>남기기</button>
        </form></div></article> :
      <article className="focus-paper" data-sheet={kind}>
        {kind==='letter'? <><h3>{samples[group].letter[0]}</h3><p>{samples[group].letter[1]}</p><p className="small">가상 편지 · 개인 열람 기능은 연결하지 않았어요.</p></> :
          isAlbum ? <><h3>{title}</h3><Picture page={page}/><p>{photoLabels[group][page]} · 가상 예시</p></> :
          <><h3>{pages[group][page][0]}</h3><p>{pages[group][page][1]}</p></>}
        <div className="focus-actions">{kind!=='letter' && <>
          <button disabled={page===0} onClick={()=>setPage(page-1)}>이전</button><span aria-live="polite">{page+1} / 3</span>
          <button disabled={page===2} onClick={()=>setPage(page+1)}>다음</button></>}
          <button onClick={close}>{kind==='letter'?'봉투에 넣기':'덮기'}</button></div>
      </article>}</div></section>
  </dialog>;
}
function Locker(){
  const [group,setGroup]=useState('room');
  const [mode,setMode]=useState(()=>comparisonEnabled&&['A','B','C'].includes(readRoute().mode)?readRoute().mode:'C');
  const modeRef=useRef(mode);
  const pendingMode=useRef(null);
  const [route,setRoute]=useState(readRoute);
  const [doors,setDoors]=useState(()=>{const r=readRoute();return {letters:r.view==='shelf'||['letter','album'].includes(r.reader),diaryDrawer:r.view==='drawer'||r.reader==='diary'}});
  const [approaching,setApproaching]=useState(false);
  const [returning,setReturning]=useState(false);
  const kind=route.reader;
  const [summary,setSummary]=useState(null);
  const [status,setStatus]=useState('');
  const [titles,setTitles]=useState(loadTitles);
  const [notes,setNotes]=useState({room:[],dev:[]});
  const trigger=useRef(null);
  const frontTrigger=useRef(null);
  const shelfBack=useRef(null);
  const frontLayout=useRef(null);
  const timer=useRef(null);
  const frontScroll=useRef(0);
  const previous=useRef(route);
  const cancelledApproach=useRef(false);
  // A managed entry is created only per deliberate navigation. The base page
  // keeps ordinary browser Back behavior; readers add one entry of their own.
  useLayoutEffect(()=>{
    if(!readRoute().mode) putRoute({...frontRoute,mode:modeRef.current},true);
    const oldScrollRestoration=history.scrollRestoration;
    history.scrollRestoration="manual";
    function onPop(){
      const next=readRoute();
      if(pendingMode.current){
        const chosen=pendingMode.current;pendingMode.current=null;applyMode(chosen);return;
      }
      if(next.mode&&next.mode!==modeRef.current){
        putRoute({...frontRoute,mode:modeRef.current},true);
        clearTimeout(timer.current);timer.current=null;
        setApproaching(false);setReturning(false);setDoors({});setRoute(frontRoute);return;
      }
      if(timer.current && next.view==="front")cancelledApproach.current=true;
      clearTimeout(timer.current);timer.current=null;
      setApproaching(false);
      setReturning(previous.current.view!=="front"&&next.view==="front"&&!matchMedia("(prefers-reduced-motion: reduce)").matches);
      if(next.view==="shelf"||["letter","album"].includes(next.reader))setDoors(d=>({...d,letters:true}));
      if(next.view==="drawer"||next.reader==="diary")setDoors(d=>({...d,diaryDrawer:true}));
      setRoute(next);
    }
    function onEscape(e){
      const current=readRoute();
      if(e.key==='Escape' && !current.reader && current.view!=='front'){
        e.preventDefault();history.back();
      }
    }
    window.addEventListener('popstate',onPop);
    window.addEventListener('keydown',onEscape);
    return ()=>{clearTimeout(timer.current);history.scrollRestoration=oldScrollRestoration;window.removeEventListener('popstate',onPop);window.removeEventListener('keydown',onEscape)};
  },[]);
  useLayoutEffect(()=>{
    const old=previous.current;
    previous.current=route;
    if(route.reader)return;
    if(old.view!==route.view || cancelledApproach.current){
      cancelledApproach.current=false;
      if(route.view!=='front'){
        window.scrollTo(0,0);
        shelfBack.current?.focus({preventScroll:true});
      }else{
        window.scrollTo(0,frontScroll.current);
        const compartment=frontLayout.current?.querySelector(old.view==='drawer'?'.diary-drawer':'.door-a');
        const fallback=compartment?.querySelector('.shelf-entry')||compartment?.querySelector('.cover-hit');
        const button=frontTrigger.current?.isConnected&&frontTrigger.current.getClientRects().length?frontTrigger.current:fallback;
        button?.focus({preventScroll:true});
      }
    }else if(old.reader){
      const fallback=route.view!=='front'?document.querySelector('[data-shelf-content="'+old.reader+'"]'):frontLayout.current?.querySelector('[data-content="'+old.reader+'"]');
      const candidate=trigger.current;
      const matches=route.view!=="front"?candidate?.dataset.shelfContent===old.reader:candidate?.dataset.content===old.reader;
      const button=candidate?.isConnected&&matches&&candidate.getClientRects().length?candidate:fallback;
      button?.focus({preventScroll:true});
    }
  },[route]);
  function startScene(view,button){
    if(approaching || readRoute().view!=='front')return;
    frontTrigger.current=button;
    frontScroll.current=window.scrollY;
    const next={view,reader:null,mode:modeRef.current};
    putRoute(next);
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){setRoute(next);return}
    setReturning(false);setApproaching(view);
    timer.current=setTimeout(()=>{
      timer.current=null;
      // Back during the swing cancels this transition rather than reopening it.
      if(readRoute().view!==view)return;
      setApproaching(false);setRoute(next);
    },modeRef.current==="C"?230:450);
  }
  function toggle(part,button){
    const opening=!doors[part.id];
    setDoors(d=>({...d,[part.id]:opening}));
    setStatus(part.label+(opening?' 열림':' 닫힘'));
    if(part.id==='letters' && opening && mode==='B')startScene('shelf',button);
  }
  function pick(item,button){
    if(headings[item]){
      if(modeRef.current==='C' && !canReadChoice(route.view,item))return;
      setSummary(null);trigger.current=button;
      const next={view:route.view,reader:item,mode:modeRef.current};
      if(modeRef.current!=='A')putRoute(next);
      setRoute(next);
    }else setSummary(item);
  }
  function backToFront(){if(readRoute().view!=='front'&&!readRoute().reader)history.back()}
  function closeReader(){
    if(modeRef.current==='A')setRoute(frontRoute);
    else if(readRoute().reader)history.back();
  }
  function applyMode(next){
    clearTimeout(timer.current);timer.current=null;
    modeRef.current=next;setMode(next);setApproaching(false);setReturning(false);
    setDoors({});setSummary(null);setRoute({...frontRoute,mode:next});
    putRoute({...frontRoute,mode:next},true);
    frontTrigger.current=null;trigger.current=null;frontScroll.current=0;
    window.scrollTo(0,0);
  }
  function changeMode(next){
    if(!comparisonEnabled||next===modeRef.current||pendingMode.current)return;
    const current=readRoute();
    const depth=(current.view!=='front'?1:0)+(current.reader?1:0);
    if(depth){pendingMode.current=next;history.go(-depth)}
    else applyMode(next);
  }
  function changeTitle(value){
    const next={...titles,[group]:value};
    setTitles(next);
    try{localStorage.setItem(titleKey,JSON.stringify(next))}catch{}
  }
  const guestButton=<button className="object diary" data-content="guest" aria-label="방명록" title="방명록 열기" onClick={e=>pick('guest',e.currentTarget)}>{mode==="C"?<FrontGuestArt/>:"방명록"}</button>;
  return <>
    {comparisonEnabled&&<nav className="comparison-controls" aria-label="가상 시안 비교">
      <span className="comparison-label">비교 시안 · 가상 데이터</span>
      <div className="comparison-options">
        {[['A','정면형'],['B','자동 전환'],['C','선택형']].map(([key,label])=><button key={key} aria-pressed={mode===key} onClick={()=>changeMode(key)}><b>{key}</b> {label}</button>)}
      </div>
    </nav>}
    <main className="page visitor-page"><header><div className="head"><div className="eyebrow">MEMORY LOCKER</div><h1>ㅇㅇㅇ의 은밀한 <span>관물대</span></h1><p className="farewell">전출을 앞두고, 함께한 시간을 작은 관물대에 담았어요.</p></div></header>
    <div ref={frontLayout} className={"layout front-layout"+(mode!=="A"?" camera-mode":"")+(mode==="C"?" choice-mode":"")+(approaching?" approaching"+(mode==="C"?" approach-choice":"")+(approaching==="drawer"?" approach-drawer":""):"")+(returning?" returning":"")} onAnimationEnd={e=>{if(e.target===frontLayout.current&&e.animationName==="front-return")setReturning(false)}} hidden={route.view!=="front"} inert={!!approaching||route.view!=="front"}><div className="stage"><div className="cab" aria-label="철제 관물대">
      {mode==="C"&&<FrontBayFinish/>}
      <button className="object snack" onClick={()=>setSummary('snack')}>간식</button>
      {mode!=="C"&&guestButton}
      {compartments.map(part=><React.Fragment key={part.id}>
        <Compartment part={part} open={!!doors[part.id]} toggle={button=>toggle(part,button)} pick={pick} passive={mode==="C"&&part.id!=="keepsakes"} enter={mode==="C"&&part.id!=="keepsakes"?button=>startScene(part.id==="letters"?"shelf":"drawer",button):null}/>
        {mode==="C"&&part.id==="letters"&&guestButton}
      </React.Fragment>)}
    </div><p className="first-cue">{mode==="C"?"방명록을 누르거나 문·서랍 안쪽을 살펴보세요.":"문과 서랍을 열고, 안에 놓인 소품을 눌러보세요."}</p></div>
    <aside className="visitor-support">
      <details className="opening-help">
        <summary>열기 도움</summary>
        <div className="tools">{compartments.filter(part=>part.id!=='keepsakes').map(part=><button key={part.id} data-toggle={part.id} aria-controls={part.id} aria-expanded={!!doors[part.id]} onClick={e=>toggle(part,e.currentTarget)}>{part.label}</button>)}</div>
        <p className="small">{mode==="C"?"방명록은 바로 누르고, 문이나 서랍은 연 뒤 안쪽 보기를 눌러주세요.":"문이나 서랍을 연 뒤 관물대 안의 소품을 직접 눌러주세요."}</p>
      </details>
      <details className="preview-settings">
        <summary>시안용 편집 패널</summary>
        <p className="small">가상 그룹과 사진첩 표지만 바꾸는 미리보기입니다. 로그인이나 접근 제어 기능이 아닙니다.</p>
        <label className="label" htmlFor="group">그룹 미리보기</label><select className="group" id="group" value={group} onChange={e=>{setGroup(e.target.value);setStatus('그룹 콘텐츠를 변경했어요.')}}><option value="room">2생활관</option><option value="dev">개발병</option></select>
        <div className="album-settings"><label htmlFor="albumTitleSetting">이 그룹의 사진첩 표지</label><input id="albumTitleSetting" maxLength={30} value={titles[group]} onChange={e=>changeTitle(e.target.value)}/></div>
      </details>
      <div className="visually-hidden" role="status">{status}</div>
      {summary && <div className="sample" aria-live="polite"><h3>{samples[group][summary][0]}</h3><p>{samples[group][summary][1]}</p></div>}
    </aside></div>
    {route.view==="shelf" && <Shelf group={group} includeGuest={mode!=="C"} pick={pick} onBack={backToFront} backRef={shelfBack}/>}
    {route.view==="drawer" && <DrawerScene pick={pick} onBack={backToFront} backRef={shelfBack}/>}
    {kind && <Reader kind={kind} group={group} title={titles[group].trim()||defaults[group]} notes={notes[group]} addNote={note=>setNotes(prev=>({...prev,[group]:[...prev[group],note]}))}
      onClose={closeReader} backLabel={route.view==="shelf"?"선반으로 돌아가기":route.view==="drawer"?"서랍으로 돌아가기":"관물대로 돌아가기"}/>}
  </main></>;
}
createRoot(document.getElementById('root')).render(<Locker/>);
