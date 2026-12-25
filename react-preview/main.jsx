import React, {useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {samples, pages, photoLabels} from './sample-data';
import './styles.css';
import Shelf, {DrawerScene, FrontBayFinish, FrontGuestArt, MakerFrontDecor, MakerDoorDecor} from './Shelf';
import LockerShell from '@locker-shell';
import LockerMaker, {newDraft, readMakerDraft, writeMakerDraft, sameMakerDraft} from './LockerMaker';

const compartments = [
  {id:'letters', label:'편지·사진첩 문', style:'door-a', items:[['letter','편지 꺼내기','mini-envelope'],['album','사진첩 펼치기','mini-album']]},
  {id:'diaryDrawer', label:'다이어리 서랍', style:'drawer diary-drawer', items:[['diary','다이어리 펼치기','mini-field']]},
  {id:'keepsakes', label:'하단 서랍', style:'drawer', items:[['keepsake','추억 물건 보기','']]}
];
const headings = {letter:'편지 펼쳐보기',album:'사진첩',diary:'다이어리',guest:'방명록'};
const defaults = {room:'2생활관과 함께',dev:'개발병들과 함께'};
const titleKey = 'locker-album-titles-v1';
const routeKey = 'locker-shelf-camera-v1';
const frontRoute = {view:'front',reader:null};
const comparisonEnabled = __LOCKER_LOCAL_LAB__ && window.__LOCKER_COMPARISON__===true;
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
function Compartment({part, open, toggle, pick, enter, passive, custom, frameImage, onFrameOpen}) {
  return <div className={`mech ${part.style} ${open?'open':''}`}>
    <button className="cover-hit" aria-label={part.label} aria-controls={part.id} aria-expanded={open} onClick={e=>toggle(e.currentTarget)}/>
    {part.id==='letters'&&!open&&frameImage&&<button className="maker-door-photo-hit" type="button"
      aria-label="문 사진틀 사진 크게 보기" aria-haspopup="dialog" onClick={event=>onFrameOpen(event.currentTarget)}/>}
    {open&&enter&&<button className="shelf-entry" onClick={e=>enter(e.currentTarget)}>{part.id==='diaryDrawer'?'서랍 안쪽 보기':'안쪽 보기'} <span aria-hidden="true">→</span></button>}
    <div id={part.id} className={'inside'+(part.id==='letters'?' duo':'')} inert={!open||passive} aria-hidden={!open}>
      {part.id==='diaryDrawer' && <span className="drawer-pencil" aria-hidden="true"/>}
      {part.items.filter(([kind])=>!custom||custom.visibility[kind]!==false).map(([kind,label,style])=><button key={kind} data-content={kind} className={style && 'mini-prop '+style}
        disabled={passive} aria-hidden={passive||undefined} tabIndex={open&&!passive?0:-1} aria-label={passive?undefined:label} title={passive?undefined:label} onClick={e=>pick(kind,e.currentTarget)}>{label}</button>)}
    </div>
    <span className="cover" aria-hidden="true">{part.id==='letters'&&<>
      <span className="door-front">{custom&&<MakerDoorDecor draft={{...custom,photoImage:frameImage}}/>}</span>
      <span className="door-back"/>
    </>}</span>
  </div>;
}
function DoorPhotoViewer({image,onClose}){
  const dialog=useRef(null);
  useLayoutEffect(()=>{dialog.current.showModal()},[]);
  return <dialog className="maker-dialog door-photo-viewer" ref={dialog} aria-label="문 사진틀 사진"
    onClose={onClose} onClick={event=>{if(event.target===event.currentTarget)dialog.current.close()}}>
    <figure>
      <img src={image} alt="관물대 문 사진틀에 들어 있는 사진"/>
      <button type="button" className="maker-secondary" autoFocus onClick={()=>dialog.current.close()}>사진 닫기</button>
    </figure>
  </dialog>;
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
function Reader({kind,group,title,notes,addNote,onClose,backLabel,readOnly=false,serverLetters=null,serverDiary=null,serverGuestbook=null,serverAlbum=null}) {
  const dialog=useRef(null);
  const [page,setPage]=useState(0);
  const [draft,setDraft]=useState('');
  useLayoutEffect(()=>{dialog.current.showModal()},[]);
  const close=()=>dialog.current.close();
  const isAlbum=kind==='album';
  return <dialog ref={dialog} className="focus-dialog" aria-labelledby="viewTitle" onClose={onClose} onClick={e=>{if(e.target===dialog.current) close()}}>
    <section className="focus-shell"><div className="focus-bar"><h2 id="viewTitle">{headings[kind]}</h2><button className="return-action" aria-label={backLabel} onClick={close}><span aria-hidden="true">←</span> 돌아가기</button></div>
    <div id="scene">{kind==='guest' ?
      <article className="guest-sheet"><div className="guest-ink">{serverGuestbook??<><h3>{samples[group].guest[0]}</h3><p>{samples[group].guest[1]}</p>
        {notes.map((note,i)=><p key={i}>{note}</p>)}
        {!readOnly&&<form onSubmit={e=>{e.preventDefault();if(draft.trim()){addNote(draft.trim());setDraft('')}}}>
          <input aria-label="방명록 예시 한 줄" placeholder="여기에 한 줄 남기기" maxLength={80} value={draft} onChange={e=>setDraft(e.target.value)}/><button>남기기</button>
        </form>}</>}</div></article> :
      <article className="focus-paper" data-sheet={kind}>
        {kind==='letter'? serverLetters??<><h3>{samples[group].letter[0]}</h3><p>{samples[group].letter[1]}</p><p className="small">가상 편지 · 개인 열람 기능은 연결하지 않았어요.</p></> :
          isAlbum ? serverAlbum??<><h3>{title}</h3><Picture page={page}/><p>{photoLabels[group][page]} · 가상 예시</p></> :
          serverDiary??<><h3>{pages[group][page][0]}</h3><p>{pages[group][page][1]}</p></>}
        {kind!=='letter' && !(kind==='diary'&&serverDiary) && !(isAlbum&&serverAlbum) && <div className="focus-actions" aria-label="페이지 이동">
          <button disabled={page===0} onClick={()=>setPage(page-1)}>← 이전</button><span aria-live="polite">{page+1} / 3</span>
          <button disabled={page===2} onClick={()=>setPage(page+1)}>다음 →</button></div>}
      </article>}</div></section>
  </dialog>;
}
function Locker({remoteDraft=null,remoteRole=null,remoteFrameImage,remoteEnvelopeName='편지',remoteSharedInfo,authorizeRemote,onRemoteReturn,onLocalPreview,serviceDemo=false,serviceRemote=false,remoteOwnerSave=null,serverLetters=null,serverDiary=null,serverGuestbook=null,serverAlbum=null}={}){
  const isRemote=!!remoteDraft;
  const [group,setGroup]=useState('room');
  const [mode,setMode]=useState(()=>comparisonEnabled&&['A','B','C'].includes(readRoute().mode)?readRoute().mode:'C');
  const modeRef=useRef(mode);
  const pendingMode=useRef(null);
  const [route,setRoute]=useState(()=>{const r=readRoute();return isRemote||r.customPreview?frontRoute:r});
  const [doors,setDoors]=useState(()=>{const r=readRoute();if(isRemote||r.customPreview)return {};return {letters:r.view==='shelf'||['letter','album'].includes(r.reader),diaryDrawer:r.view==='drawer'||r.reader==='diary'}});
  const [approaching,setApproaching]=useState(false);
  const [returning,setReturning]=useState(false);
  const [summary,setSummary]=useState(null);
  const [status,setStatus]=useState('');
  const [titles,setTitles]=useState(()=>isRemote||serviceDemo?{...defaults}:loadTitles());
  const [notes,setNotes]=useState({room:[],dev:[]});
  const [storage,setStorage]=useState(()=>isRemote||serviceDemo?{draft:null,error:''}:readMakerDraft());
  const [maker,setMaker]=useState(null);
  const [custom,setCustom]=useState(remoteDraft);
  const [frameOpen,setFrameOpen]=useState(false);
  const frameTrigger=useRef(null);
  const frameImage=remoteFrameImage===undefined?custom?.photoImage:remoteFrameImage;
  async function openFrame(button){
    if(authorizeRemote&&!await authorizeRemote())return;
    if(!button.isConnected)return;
    frameTrigger.current=button;
    setFrameOpen(true);
  }
  function closeFrame(){
    setFrameOpen(false);
    requestAnimationFrame(()=>frameTrigger.current?.focus());
  }
  const customRef=useRef(null);
  customRef.current=custom;
  const itemVisible=item=>!custom||custom.visibility[item]!==false;
  const kind=route.reader&&itemVisible(route.reader)?route.reader:null;
  const [customNotes,setCustomNotes]=useState([]);
  const [makerStatus,setMakerStatus]=useState('');
  const [makerError,setMakerError]=useState(false);
  const makerTrigger=useRef(null);
  const makerFocus=useRef(null);
  const visitorHeading=useRef(null);
  const creatorButton=useRef(null);
  const activeGroup=custom?'room':group;
  const savedCurrent=sameMakerDraft(custom,storage.draft);
  useLayoutEffect(()=>{if(!isRemote)onLocalPreview?.(!!custom);else visitorHeading.current?.focus({preventScroll:true})},[custom,isRemote]);
  // Keep the actual visitor state machine; the maker config changes only presentation.
  useLayoutEffect(()=>{
    if(maker)return;
    if(makerFocus.current==='preview'){
      makerFocus.current=null;
      window.scrollTo(0,0);
      visitorHeading.current?.focus({preventScroll:true});
    }else if(makerFocus.current==='creator'){
      makerFocus.current=null;
      creatorButton.current?.focus();
    }else if(makerFocus.current==='opener'){
      makerFocus.current=null;
      makerTrigger.current?.focus();
    }
  },[maker,custom]);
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
    if(isRemote||!readRoute().mode||readRoute().customPreview) putRoute({...frontRoute,mode:modeRef.current,...(isRemote?{customPreview:true}:{})},true);
    const oldScrollRestoration=history.scrollRestoration;
    history.scrollRestoration="manual";
    async function onPop(){
      let next=readRoute();
      // Browser Forward must not reopen a server reader without a fresh check.
      if(serviceRemote&&authorizeRemote&&(next.reader||(next.view!=='front'&&previous.current.view==='front'))){
        const candidate=next;
        if(!(await authorizeRemote())||readRoute()!==candidate&&JSON.stringify(readRoute())!==JSON.stringify(candidate))return;
        next=readRoute();
      }
      const draft=customRef.current;
      if(!!next.customPreview!==!!draft){
        next={...frontRoute,mode:modeRef.current,...(draft?{customPreview:true}:{})};
        putRoute(next,true);
      }else if(draft&&next.reader&&draft.visibility[next.reader]===false){
        next={...next,reader:null};putRoute(next,true);
      }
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
      const matches=route.view!=="front"?candidate?.dataset.shelfContent===old.reader:(candidate?.dataset.content??candidate?.dataset.recordsContent)===old.reader;
      const button=candidate?.isConnected&&matches&&candidate.getClientRects().length?candidate:fallback;
      button?.focus({preventScroll:true});
    }
  },[route]);
  async function startScene(view,button){
    if(isRemote&&authorizeRemote&&!(await authorizeRemote()))return;
    if(approaching || readRoute().view!=='front')return;
    frontTrigger.current=button;
    frontScroll.current=window.scrollY;
    const next={view,reader:null,mode:modeRef.current,...(custom?{customPreview:true}:{})};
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
  async function pick(item,button){
    if(isRemote&&authorizeRemote&&!(await authorizeRemote()))return;
    if(headings[item]){
      if(!itemVisible(item)||(modeRef.current==='C' && !canReadChoice(route.view,item)))return;
      setSummary(null);trigger.current=button;
      const next={view:route.view,reader:item,mode:modeRef.current,...(custom?{customPreview:true}:{})};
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
  function openMaker(seed,editing,button){
    makerTrigger.current=button;
    setMaker({seed,editing});
  }
  function cancelMaker(){
    makerFocus.current='opener';
    setMaker(null);
  }
  function showDraft(draft,resetNotes=false){
    makerFocus.current='preview';
    setMaker(null);
    setCustom(draft);
    const next={...frontRoute,mode:modeRef.current,customPreview:true};putRoute(next,true);setRoute(next);
    if(resetNotes)setCustomNotes([]);
    setMakerStatus(sameMakerDraft(draft,storage.draft)?'이 브라우저에 저장된 초안입니다.':'아직 저장하지 않은 미리보기입니다.');
    setMakerError(false);
    setDoors({});setSummary(null);
  }
  function previewMaker(draft){
    showDraft(draft,!maker?.editing);
  }
  function saveDraft(){
    const result=writeMakerDraft(custom);
    if(result.ok){
      setStorage({draft:result.draft,error:''});
      setMakerStatus('이 브라우저에 초안을 저장했습니다.');
      setMakerError(false);
    }else{
      setMakerStatus(result.error);
      setMakerError(true);
    }
  }
  function leaveDraft(){
    if(!savedCurrent&&!window.confirm('저장하지 않은 변경을 버리고 예시 관물대로 돌아갈까요?'))return;
    makerFocus.current='creator';
    setCustom(null);setCustomNotes([]);setMakerStatus('');setMakerError(false);
    const next={...frontRoute,mode:modeRef.current};putRoute(next,true);setRoute(next);
    setDoors({});setSummary(null);
  }
  const guestButton=<button className="object diary" data-content="guest" aria-label="방명록" title="방명록 열기" onClick={e=>pick('guest',e.currentTarget)}>{mode==="C"?<FrontGuestArt/>:"방명록"}</button>;
  return <div className="locker-app" data-locker-theme={custom?.theme||'paper'}>
    {frameOpen&&frameImage&&<DoorPhotoViewer image={frameImage} onClose={closeFrame}/>}
    {comparisonEnabled&&<nav className="comparison-controls" aria-label="가상 시안 비교">
      <span className="comparison-label">비교 시안 · 가상 데이터</span>
      <div className="comparison-options">
        {[['A','정면형'],['B','자동 전환'],['C','선택형']].map(([key,label])=><button key={key} aria-pressed={mode===key} onClick={()=>changeMode(key)}><b>{key}</b> {label}</button>)}
      </div>
    </nav>}
    <main className={`page visitor-page${serviceRemote?' records-visitor':''}`}><header className="visitor-header"><div className="head"><h1 ref={visitorHeading} tabIndex={custom?-1:undefined} className={custom?"custom-locker-title":undefined}>{custom?custom.title:<>ㅇㅇㅇ의 은밀한 <span>관물대</span></>}</h1><p className="farewell">전출 전 남긴 물건을 하나씩 열어보세요.</p></div></header>
    <div ref={frontLayout} className={"layout front-layout"+(mode!=="A"?" camera-mode":"")+(mode==="C"?" choice-mode":"")+(approaching?" approaching"+(mode==="C"?" approach-choice":"")+(approaching==="drawer"?" approach-drawer":""):"")+(returning?" returning":"")} onAnimationEnd={e=>{if(e.target===frontLayout.current&&e.animationName==="front-return")setReturning(false)}} hidden={route.view!=="front"} inert={!!approaching||route.view!=="front"}>
      {isRemote&&<section className="maker-preview-toolbar" aria-label="DB 관물대 미리보기"><div className="maker-preview-top"><strong>{remoteRole==='owner'?'주인 DB 미리보기':'그룹 공유본'}</strong><span>{serviceRemote?'서버 관물대':'로컬 테스트'}</span></div>{serviceRemote&&remoteRole==='member'?remoteSharedInfo:
        <p className="maker-preview-note">{serviceRemote?'비공개 미리보기입니다. 그룹에는 마지막으로 공유한 버전이 보입니다.':'가상 예시 내용 · 브라우저 초안과 별개입니다.'}</p>}{serviceRemote&&remoteRole==='owner'&&remoteOwnerSave}</section>}
      {custom&&!isRemote&&<section className="maker-preview-toolbar" aria-label="초안 미리보기 설정">
        <div className="maker-preview-top"><strong>내 관물대 미리보기</strong><span>{savedCurrent?'저장됨':'저장 전'}</span></div>
        <p className="maker-preview-note">다른 기기와 공유되지 않는 브라우저 초안입니다.</p>
        <div className="maker-preview-buttons">
          <button className="maker-secondary" onClick={e=>openMaker(custom,true,e.currentTarget)}>수정</button>
          <button className="maker-primary" onClick={saveDraft}>{storage.draft&&!savedCurrent?'기존 초안에 덮어 저장':'이 브라우저에 저장'}</button>
        </div>
        <p className={makerError?'maker-error':'maker-status'} role="status">{makerStatus}</p>
      </section>}
      <div className="stage"><div className="cab" aria-label="철제 관물대">
      {mode==="C"&&<FrontBayFinish/>}
      {custom&&<MakerFrontDecor draft={custom}/>}
      <button className="object snack" onClick={()=>setSummary('snack')}>간식</button>
      {mode!=="C"&&itemVisible("guest")&&guestButton}
      {compartments.map(part=><React.Fragment key={part.id}>
        <Compartment part={part} open={!!doors[part.id]} toggle={button=>toggle(part,button)} pick={pick} custom={custom} frameImage={frameImage} onFrameOpen={openFrame} passive={mode==="C"&&part.id!=="keepsakes"} enter={mode==="C"&&part.id!=="keepsakes"?button=>startScene(part.id==="letters"?"shelf":"drawer",button):null}/>
        {mode==="C"&&part.id==="letters"&&itemVisible("guest")&&guestButton}
      </React.Fragment>)}
    </div></div>
    <aside className="visitor-support" aria-label="이용 안내와 가상 설정">
      <p className="preview-disclaimer">{serviceRemote?'로그인한 계정에 허용된 관물대 기록만 표시합니다.':__LOCKER_LOCAL_LAB__?'가상 자료 미리보기 · 실제 개인 자료 없음':'가상 자료 미리보기 · 실제 기록은 아직 연결되지 않았습니다'}</p>
      {serviceRemote&&<nav className="records-scene-actions" aria-label="관물대 안쪽 이동">
        {(itemVisible('letter')||itemVisible('album'))&&<button className="maker-secondary" onClick={event=>startScene('shelf',event.currentTarget)}>문 안쪽으로</button>}
        {itemVisible('guest')&&<button className="maker-secondary" data-records-content="guest" onClick={event=>pick('guest',event.currentTarget)}>방명록 읽고 쓰기</button>}
        {itemVisible('diary')&&<button className="maker-secondary" onClick={event=>startScene('drawer',event.currentTarget)}>서랍 안쪽으로</button>}
      </nav>}
      <section className="maker-entry" aria-label="내 관물대">
        {serviceDemo?null:isRemote?<button className="maker-secondary" onClick={onRemoteReturn}>{serviceRemote?'관물대 목록으로 돌아가기':'DB 그룹 관리로 돌아가기'}</button>:custom?<button className="maker-secondary" onClick={leaveDraft}>예시 관물대로 돌아가기</button>:<>
          <button ref={creatorButton} className="maker-primary" onClick={e=>openMaker(newDraft,false,e.currentTarget)}>내 관물대 만들기 <span aria-hidden="true">→</span></button>
          {storage.draft&&<button className="maker-secondary" onClick={()=>showDraft(storage.draft,true)}>저장한 초안 다시 열기</button>}
          {storage.error&&<p className="maker-error" role="status">{storage.error}</p>}
        </>}
      </section>
      <details className="opening-help">
        <summary>이용 도움말</summary>
        <div className="tools">{compartments.filter(part=>part.id!=='keepsakes').map(part=><button key={part.id} data-toggle={part.id} aria-controls={part.id} aria-expanded={!!doors[part.id]} onClick={e=>toggle(part,e.currentTarget)}>{part.label}</button>)}</div>
        <p className="small">{mode==="C"?"방명록은 바로 누르고, 문이나 서랍은 연 뒤 안쪽 보기를 눌러주세요.":"문이나 서랍을 연 뒤 관물대 안의 소품을 직접 눌러주세요."}</p>
      </details>
      {__LOCKER_LOCAL_LAB__&&!custom&&<details className="preview-settings">
        <summary>가상 그룹 설정</summary>
        <p className="small">가상 그룹과 사진첩 표지를 바꿔볼 수 있습니다. 실제 로그인이나 접근 제어 기능은 연결하지 않았습니다.</p>
        <label className="label" htmlFor="group">예시 그룹</label><select className="group" id="group" value={group} onChange={e=>{setGroup(e.target.value);setStatus('그룹 콘텐츠를 변경했어요.')}}><option value="room">2생활관</option><option value="dev">개발병</option></select>
        <div className="album-settings"><label htmlFor="albumTitleSetting">이 그룹의 사진첩 표지</label><input id="albumTitleSetting" maxLength={30} value={titles[group]} onChange={e=>changeTitle(e.target.value)}/></div>
      </details>}
      <div className="visually-hidden" role="status">{status}</div>
      {summary && <div className="sample" aria-live="polite"><h3>{samples[activeGroup][summary][0]}</h3><p>{samples[activeGroup][summary][1]}</p></div>}
    </aside></div>
    {route.view==="shelf" && <Shelf group={activeGroup} coverTitle={custom?.albumTitle} visibility={custom?.visibility} includeGuest={mode!=="C"&&itemVisible("guest")} envelopeName={remoteEnvelopeName} pick={pick} onBack={backToFront} backRef={shelfBack}/>}
    {route.view==="drawer" && <DrawerScene showDiary={itemVisible("diary")} pick={pick} onBack={backToFront} backRef={shelfBack}/>}
    {kind && <Reader serverAlbum={serviceRemote||serviceDemo?(serverAlbum??<p>사진첩을 열 수 없습니다.</p>):null} serverGuestbook={serviceRemote||serviceDemo?(serverGuestbook??<p>방명록을 열 수 없습니다.</p>):null} serverDiary={serviceRemote||serviceDemo?(serverDiary??<p>다이어리를 열 수 없습니다.</p>):null} serverLetters={serviceRemote?(serverLetters??<p>편지를 열 수 없습니다.</p>):null} readOnly={isRemote||serviceDemo} kind={kind} group={activeGroup} title={custom?.albumTitle||(titles[group].trim()||defaults[group])} notes={custom?customNotes:notes[group]} addNote={note=>custom?setCustomNotes(prev=>[...prev,note]):setNotes(prev=>({...prev,[group]:[...prev[group],note]}))}
      onClose={closeReader} backLabel={route.view==="shelf"?"선반으로 돌아가기":route.view==="drawer"?"서랍으로 돌아가기":"관물대로 돌아가기"}/>}
    {maker&&<LockerMaker seed={maker.seed} editing={maker.editing} onCancel={cancelMaker} onPreview={previewMaker}/>}
  </main></div>;
}
createRoot(document.getElementById('root')).render(<LockerShell Locker={Locker}/>);
