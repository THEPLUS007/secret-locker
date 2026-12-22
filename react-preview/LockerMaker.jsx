import DoorPhotoCrop, {readDoorPhoto} from './DoorPhotoCrop.jsx';
import React, {useLayoutEffect, useRef, useState} from 'react';

export const makerKey = 'locker-maker-draft-v1';
const titleLimit = 28, albumLimit = 16;
const maxImageBytes = 500*1024, maxImageUrl = 700*1024;
const imageTypes=['image/jpeg','image/png','image/webp'];
export const themes = [
  {id:'paper', label:'따뜻한 아이보리', swatch:'#f7f6f2'},
  {id:'sage', label:'세이지 그레이', swatch:'#e8ece6'},
  {id:'mist', label:'미스트 블루', swatch:'#e6ebee'},
];
const items=[['letter','편지'],['album','사진첩'],['guest','방명록'],['diary','다이어리']];
export const newDraft={title:'나의 은밀한 관물대',albumTitle:'함께한 기억',theme:'paper',nameplate:'',nameImage:'',photoImage:'',clothes:false,cap:false,visibility:{letter:true,album:true,guest:true,diary:true}};
const isTheme=value=>themes.some(theme=>theme.id===value);
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('ko',{granularity:'grapheme'}):null;
const graphemes=value=>segmenter?Array.from(segmenter.segment(value),x=>x.segment):Array.from(value);
const validImage=value=>typeof value==='string' && (value===''||(value.length<=maxImageUrl&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)));

function validated(value){
  if(!value||typeof value.title!=='string'||typeof value.albumTitle!=='string')return null;
  const title=value.title.trim(),albumTitle=value.albumTitle.trim();
  if(!title||title.length>titleLimit||!albumTitle||albumTitle.length>albumLimit||!isTheme(value.theme))return null;
  const nameplate=typeof value.nameplate==='string'?value.nameplate.trim():'';
  if(graphemes(nameplate).length>3||nameplate.length>48)return null;
  const nameImage=value.nameImage??'',photoImage=value.photoImage??'';
  if(!validImage(nameImage)||!validImage(photoImage))return null;
  return {title,albumTitle,theme:value.theme,nameplate,nameImage,photoImage,clothes:value.clothes===true,cap:value.cap===true,
    visibility:Object.fromEntries(items.map(([id])=>[id,value.visibility?.[id]!==false]))};
}
export function readMakerDraft(){
  try{
    const raw=localStorage.getItem(makerKey);
    if(raw===null)return {draft:null,error:''};
    const stored=JSON.parse(raw);
    const draft=stored?.version===1?validated(stored):null;
    return draft?{draft,error:''}:{draft:null,error:'저장한 초안을 읽을 수 없습니다. 새로 만든 뒤 저장할 수 있어요.'};
  }catch{
    return {draft:null,error:'이 브라우저에서 저장한 초안을 불러올 수 없습니다.'};
  }
}
export function writeMakerDraft(value){
  const draft=validated(value);
  if(!draft)return {ok:false,error:'입력한 초안 설정을 다시 확인해 주세요.'};
  try{
    localStorage.setItem(makerKey,JSON.stringify({version:1,...draft}));
    return {ok:true,draft};
  }catch{
    return {ok:false,error:'초안을 저장할 수 없습니다. 브라우저의 저장 공간이나 설정을 확인해 주세요.'};
  }
}
export function sameMakerDraft(a,b){
  return !!a&&!!b&&JSON.stringify(validated(a))===JSON.stringify(validated(b));
}
async function localImage(file){
  if(!imageTypes.includes(file.type)||file.size>maxImageBytes||file.size===0)throw new Error('JPG·PNG·WebP 500 KiB 이하 파일을 선택해 주세요.');
  const data=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('파일을 읽을 수 없습니다.'));reader.readAsDataURL(file);
  });
  if(!validImage(data))throw new Error('지원하지 않는 이미지입니다.');
  const img=new Image();img.src=data;
  try{await img.decode()}catch{throw new Error('열 수 없는 이미지입니다. 다른 파일을 선택해 주세요.')}
  if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth>4096||img.naturalHeight>4096)throw new Error('가로·세로 4096px 이하 이미지가 필요합니다.');
  return data;
}

export default function LockerMaker({seed, editing, onCancel, onPreview, serverMode=false,postgresMode=false}){
  const dialog=useRef(null),titleInput=useRef(null),albumInput=useRef(null),nameInput=useRef(null),requests=useRef({});
  const [form,setForm]=useState(()=>validated(seed)||newDraft);
  const [errors,setErrors]=useState({});
  const [busy,setBusy]=useState({});
  const [selected,setSelected]=useState('');
  const [crop,setCrop]=useState(null);
  const dragged=useRef('');
  const [placementStatus,setPlacementStatus]=useState('');
  useLayoutEffect(()=>{dialog.current.showModal();titleInput.current.focus()},[]);
  function change(key,value){
    setForm(prev=>({...prev,[key]:value}));
    setErrors(prev=>({...prev,[key]:undefined}));
  }
  async function chooseImage(key,event){
    const file=event.target.files?.[0];event.target.value='';
    if(!file)return;
    const token=(requests.current[key]||0)+1;requests.current[key]=token;
    setBusy(prev=>({...prev,[key]:true}));setErrors(prev=>({...prev,[key]:undefined}));
    try{
      if(key==='photoImage'){
        const bitmap=await readDoorPhoto(file);
        if(requests.current[key]===token)setCrop(bitmap);
        else bitmap.close();
      }else{
        const data=await localImage(file);
        if(requests.current[key]===token)change(key,data);
      }
    }
    catch(err){if(requests.current[key]===token)setErrors(prev=>({...prev,[key]:err.message||'이미지를 불러올 수 없습니다.'}))}
    finally{if(requests.current[key]===token)setBusy(prev=>({...prev,[key]:false}))}
  }
  function place(slot,source=selected){
    if(source!==slot){setPlacementStatus(source?'선택한 소품의 지정 자리를 눌러 주세요.':'먼저 놓을 소품을 선택해 주세요.');return}
    change(slot,true);setSelected('');setPlacementStatus(slot==='clothes'?'왼쪽 옷걸이에 옷을 놓았습니다.':'위 선반에 모자를 놓았습니다.');
  }
  function beginDrag(e,id,label){
    dragged.current=id;
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('application/x-locker-prop',id);
    setSelected(id);
    setPlacementStatus(label+' · 지정 자리에 끌어 놓으세요.');
  }
  function allowDrop(e){
    if(!dragged.current)return;
    e.preventDefault();
    e.dataTransfer.dropEffect='move';
  }
  function dropProp(e,slot){
    if(!dragged.current)return;
    e.preventDefault();
    const source=e.dataTransfer.getData('application/x-locker-prop');
    if(source===dragged.current)place(slot,source);
    dragged.current='';
  }
  function submit(e){
    e.preventDefault();const nextErrors={};
    if(!form.title.trim()||form.title.trim().length>titleLimit)nextErrors.title='관물대 제목을 1~28자로 입력해 주세요.';
    if(!form.albumTitle.trim()||form.albumTitle.trim().length>albumLimit)nextErrors.albumTitle='사진첩 제목을 1~16자로 입력해 주세요.';
    if(postgresMode?Array.from(form.nameplate.trim()).length>3:graphemes(form.nameplate.trim()).length>3||form.nameplate.trim().length>48)nextErrors.nameplate=postgresMode?'서버 이름표는 세 문자까지 입력할 수 있습니다.':'이름표는 눈에 보이는 글자 3개까지 입력할 수 있습니다.';
    if(Object.keys(nextErrors).length){
      setErrors(prev=>({...prev,...nextErrors}));
      (nextErrors.title?titleInput:nextErrors.albumTitle?albumInput:nameInput).current.focus();return;
    }
    const draft=validated(form);
    if(draft)onPreview(draft);else setErrors(prev=>({...prev,form:'입력한 설정을 확인해 주세요.'}));
  }
  function imageField(key,label){
    return <div className="maker-field maker-image-field">
      <label htmlFor={'maker-'+key}>{label}</label>
      <input id={'maker-'+key} type="file" accept={imageTypes.join(',')} onChange={e=>chooseImage(key,e)} aria-describedby={errors[key]?'maker-'+key+'-error':'maker-image-note'}/>
      {busy[key]&&<p className="maker-status" role="status">이미지 확인 중…</p>}
      {errors[key]&&<p className="maker-error" role="alert" id={'maker-'+key+'-error'}>{errors[key]}</p>}
      {form[key]&&<div className="maker-image-preview"><img src={form[key]} alt={label+' 미리보기'}/><button type="button" className="maker-secondary" onClick={()=>{requests.current[key]=(requests.current[key]||0)+1;setBusy(prev=>({...prev,[key]:false}));change(key,'')}}>이미지 빼기</button></div>}
    </div>
  }
  return <dialog className="maker-dialog" ref={dialog} aria-labelledby="makerTitle" onClose={onCancel}>
    <form className="maker-form" noValidate onSubmit={submit}>
      <header className="maker-heading"><div><p className="maker-kicker">나만의 관물대</p><h2 id="makerTitle">{editing?'내 초안 수정':'내 관물대 만들기'}</h2></div>
        <button className="maker-secondary" type="button" onClick={()=>dialog.current.close()}>취소</button></header>
      <p className="maker-copy">제목과 색감, 소품을 꾸며보세요. 열람 내용은 가상 예시입니다.</p>
      <div className="maker-field">
        <label htmlFor="makerLockerTitle">관물대 제목 <span>{form.title.length} / {titleLimit}</span></label>
        <input ref={titleInput} id="makerLockerTitle" value={form.title} maxLength={titleLimit} autoComplete="off" required aria-invalid={!!errors.title} aria-describedby={errors.title?'makerTitleError':undefined} onChange={e=>change('title',e.target.value)}/>
        {errors.title&&<p className="maker-error" role="alert" id="makerTitleError">{errors.title}</p>}
      </div>
      <div className="maker-field">
        <label htmlFor="makerAlbumTitle">사진첩 표지 제목 <span>{form.albumTitle.length} / {albumLimit}</span></label>
        <input ref={albumInput} id="makerAlbumTitle" value={form.albumTitle} maxLength={albumLimit} autoComplete="off" required aria-invalid={!!errors.albumTitle} aria-describedby={errors.albumTitle?'makerAlbumError':undefined} onChange={e=>change('albumTitle',e.target.value)}/>
        {errors.albumTitle&&<p className="maker-error" role="alert" id="makerAlbumError">{errors.albumTitle}</p>}
      </div>
      <div className="maker-field">
        <label htmlFor="makerNameplate">이름표 <span>{postgresMode?Array.from(form.nameplate).length:graphemes(form.nameplate).length} / 3글자</span></label>
        <input ref={nameInput} id="makerNameplate" value={form.nameplate} maxLength={48} placeholder="예: ㅇㅇㅇ" autoComplete="off" aria-invalid={!!errors.nameplate} aria-describedby={errors.nameplate?'makerNameError':undefined} onChange={e=>change('nameplate',e.target.value)}/>
        {errors.nameplate&&<p className="maker-error" role="alert" id="makerNameError">{errors.nameplate}</p>}
      </div>
      <fieldset className="maker-themes"><legend>화면 테마</legend>
        {themes.map(theme=><label className="maker-theme-option" key={theme.id}>
          <input type="radio" name="makerTheme" checked={form.theme===theme.id} onChange={()=>change('theme',theme.id)}/>
          <span className="maker-swatch" style={{background:theme.swatch}} aria-hidden="true"/><span>{theme.label}</span>
        </label>)}
      </fieldset>
      {!serverMode&&<fieldset className="maker-themes"><legend>문 장식 · 가상 확인용 이미지</legend>
        <p className="maker-local-note" id="maker-image-note">JPG·PNG·WebP, 이름표는 500 KiB, 사진틀은 5 MB까지 선택할 수 있습니다. 사진틀에는 자른 사진만 이 브라우저에 저장합니다.</p>
        {imageField('nameImage','이름표 이미지')}
        {imageField('photoImage','사진틀 이미지')}
      </fieldset>}
      <fieldset className="maker-themes"><legend>소품 놓기</legend>
        <p className="maker-local-note">PC에서는 소품을 지정 자리에 끌어 놓거나, 소품 선택 후 자리를 누르세요. 기본 옷과 모자 그림을 사용합니다.</p>
        <div className="maker-slot-row">{[['clothes','기본 옷'],['cap','기본 모자']].map(([id,label])=><button key={id} type="button" className="maker-secondary" draggable onDragStart={e=>beginDrag(e,id,label)} onDragEnd={()=>{dragged.current=''}} aria-pressed={selected===id} onClick={()=>{setSelected(id);setPlacementStatus(label+' 선택됨')}}>{label}</button>)}</div>
        <div className="maker-slot-row"><button type="button" className="maker-secondary" onDragOver={allowDrop} onDrop={e=>dropProp(e,'clothes')} onClick={()=>place('clothes')}>왼쪽 옷걸이 · {form.clothes?'놓음':'비어 있음'}</button>
          <button type="button" className="maker-secondary" onDragOver={allowDrop} onDrop={e=>dropProp(e,'cap')} onClick={()=>place('cap')}>위 선반 · {form.cap?'놓음':'비어 있음'}</button></div>
        <div className="maker-slot-row">{form.clothes&&<button type="button" className="maker-secondary" onClick={()=>change('clothes',false)}>옷 빼기</button>}{form.cap&&<button type="button" className="maker-secondary" onClick={()=>change('cap',false)}>모자 빼기</button>}</div>
        <p role="status" className="maker-status">{placementStatus}</p>
      </fieldset>
      <fieldset className="maker-themes"><legend>방문자에게 보여줄 물건</legend>
        {items.map(([id,label])=><label className="maker-theme-option" key={id}><input type="checkbox" checked={form.visibility[id]} onChange={e=>change('visibility',{...form.visibility,[id]:e.target.checked})}/><span>{label} 표시</span></label>)}
        <p className="maker-local-note">숨겨도 예시 내용은 지워지지 않습니다.</p>
      </fieldset>
      <p className="maker-local-note">{serverMode?'DB 저장과 그룹 공유는 서로 다른 버튼으로 실행합니다. 사진틀은 서버 초안을 저장한 뒤 문 사진틀에서 편집할 수 있습니다.':'개인정보를 넣지 마세요. 초안은 저장을 누른 뒤 이 브라우저에만 남고, 다른 기기로 공유되지 않습니다.'}</p>
      {errors.form&&<p role="alert" className="maker-error">{errors.form}</p>}
      <button className="maker-primary" type="submit" disabled={Object.values(busy).some(Boolean)}>내 관물대 미리보기 <span aria-hidden="true">→</span></button>
    </form>
    {crop&&<DoorPhotoCrop photo={crop} onFinish={data=>{
      if(data)change('photoImage',data);
      setCrop(null);
      dialog.current.querySelector('#maker-photoImage').focus();
    }}/>}
  </dialog>;
}
