import React, {useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {samples, pages, photoLabels} from './sample-data';
import './styles.css';

const compartments = [
  {id:'letters', label:'편지·사진첩 문', style:'door-a', items:[['letter','편지 꺼내기','mini-envelope'],['album','사진첩 펼치기','mini-album']]},
  {id:'diaryDrawer', label:'다이어리 서랍', style:'drawer diary-drawer', items:[['diary','기록 수첩 펼치기','mini-field']]},
  {id:'keepsakes', label:'하단 서랍', style:'drawer', items:[['keepsake','추억 물건 보기','']]}
];
const headings = {letter:'편지 펼쳐보기',album:'사진첩',diary:'기록 수첩',guest:'방명록 · 클립보드'};
const defaults = {room:'2생활관과 함께',dev:'개발병들과 함께'};
const titleKey = 'locker-album-titles-v1';
function loadTitles() {
  const result = {...defaults};
  try {
    const saved = JSON.parse(localStorage.getItem(titleKey));
    for (const key of Object.keys(result)) if (typeof saved?.[key] === 'string') result[key] = saved[key].slice(0,30);
  } catch {}
  return result;
}
function Compartment({part, open, toggle, pick}) {
  return <div className={`mech ${part.style} ${open?'open':''}`}>
    <button className="cover-hit" aria-label={part.label} aria-controls={part.id} aria-expanded={open} onClick={toggle}/>
    <div id={part.id} className={'inside'+(part.id==='letters'?' duo':'')} inert={!open} aria-hidden={!open}>
      {part.id==='diaryDrawer' && <span className="drawer-pencil" aria-hidden="true"/>}
      {part.items.map(([kind,label,style])=><button key={kind} data-content={kind} className={style && 'mini-prop '+style}
        tabIndex={open?0:-1} aria-label={label} title={label} onClick={e=>pick(kind,e.currentTarget)}>{label}</button>)}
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
function Reader({kind,group,title,notes,addNote,onClose}) {
  const dialog=useRef(null);
  const [page,setPage]=useState(0);
  const [draft,setDraft]=useState('');
  useLayoutEffect(()=>{dialog.current.showModal()},[]);
  const close=()=>dialog.current.close();
  const isAlbum=kind==='album';
  return <dialog ref={dialog} className="focus-dialog" aria-labelledby="viewTitle" onClose={onClose} onClick={e=>{if(e.target===dialog.current) close()}}>
    <section className="focus-shell"><div className="focus-bar"><h2 id="viewTitle">{headings[kind]}</h2><button onClick={close}>관물대로 돌아가기</button></div>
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
  const [doors,setDoors]=useState({});
  const [kind,setKind]=useState(null);
  const [summary,setSummary]=useState(null);
  const [status,setStatus]=useState('');
  const [titles,setTitles]=useState(loadTitles);
  const [notes,setNotes]=useState({room:[],dev:[]});
  const trigger=useRef(null);
  function toggle(part){
    setDoors({...doors,[part.id]:!doors[part.id]});
    setStatus(part.label+(doors[part.id]?' 닫힘':' 열림'));
  }
  function pick(item,button){
    if(headings[item]){setSummary(null);trigger.current=button;setKind(item)}
    else setSummary(item);
  }
  function changeTitle(value){
    const next={...titles,[group]:value};
    setTitles(next);
    try{localStorage.setItem(titleKey,JSON.stringify(next))}catch{}
  }
  return <main className="page visitor-page"><header><div className="head"><div className="eyebrow">MEMORY LOCKER</div><h1>ㅇㅇㅇ의 은밀한 <span>관물대</span></h1><p className="farewell">전출을 앞두고, 함께한 시간을 작은 관물대에 담았어요.</p></div></header>
    <div className="layout"><div className="stage"><div className="cab" aria-label="철제 관물대">
      <button className="object snack" onClick={()=>setSummary('snack')}>간식</button>
      <button className="object diary" data-content="guest" aria-label="방명록" title="방명록 열기" onClick={e=>pick('guest',e.currentTarget)}>방명록</button>
      {compartments.map(part=><Compartment key={part.id} part={part} open={!!doors[part.id]} toggle={()=>toggle(part)} pick={pick}/>)}
    </div><p className="first-cue">문과 서랍을 열고, 안에 놓인 소품을 눌러보세요.</p></div>
    <aside className="visitor-support">
      <details className="opening-help">
        <summary>열기 도움</summary>
        <div className="tools">{compartments.filter(part=>part.id!=='keepsakes').map(part=><button key={part.id} data-toggle={part.id} aria-controls={part.id} aria-expanded={!!doors[part.id]} onClick={()=>toggle(part)}>{part.label}</button>)}</div>
        <p className="small">문이나 서랍을 연 뒤 관물대 안의 소품을 직접 눌러주세요.</p>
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
    {kind && <Reader kind={kind} group={group} title={titles[group].trim()||defaults[group]} notes={notes[group]} addNote={note=>setNotes(prev=>({...prev,[group]:[...prev[group],note]}))}
      onClose={()=>{setKind(null);trigger.current?.focus({preventScroll:true})}}/>}
  </main>;
}
createRoot(document.getElementById('root')).render(<Locker/>);
