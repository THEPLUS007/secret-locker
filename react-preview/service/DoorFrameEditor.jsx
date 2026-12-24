import React,{useLayoutEffect,useRef,useState} from 'react';
import DoorPhotoCrop,{readDoorPhoto} from '../DoorPhotoCrop.jsx';
import {convertedPhotoNotice,photoAccept,photoInputHint,prepareUploadPhoto} from './photo-upload.mjs';

export default function DoorFrameEditor({disabled,busy,savedImage,loading,loadError,onReload,change,onChange,onSave}){
  const [selection,setSelection]=useState(null),[checking,setChecking]=useState(false),[error,setError]=useState('');
  const preparation=useRef(null),input=useRef(null);
  useLayoutEffect(()=>()=>preparation.current?.abort(),[]);
  useLayoutEffect(()=>()=>selection?.bitmap.close(),[selection]);

  function cancelPreparation(){
    preparation.current?.abort();
    preparation.current=null;
    setChecking(false);
  }

  async function choose(event){
    const file=event.target.files?.[0];
    event.target.value='';
    if(!file)return;
    const controller=new AbortController();
    preparation.current=controller;
    setError('');
    setChecking(true);
    try{
      const selected=await prepareUploadPhoto(file,{signal:controller.signal,preview:upload=>readDoorPhoto(upload,{server:true})});
      if(controller.signal.aborted)selected.bitmap.close();
      else setSelection(selected);
    }catch(failure){
      if(!controller.signal.aborted)setError(failure.message);
    }finally{
      if(preparation.current===controller){
        preparation.current=null;
        setChecking(false);
      }
    }
  }

  const image=change?(change.kind==='upload'?change.preview:''):savedImage;
  return <fieldset className="service-door-frame" aria-label="문 사진틀 관리">
    <legend>문 사진틀</legend>
    <p id="service-door-frame-help">{disabled
      ?'관물대 초안을 먼저 저장한 뒤 사진틀을 편집할 수 있습니다.'
      :photoInputHint+' 사진틀과 사진첩은 합쳐서 50장까지 저장됩니다.'}</p>
    {image&&<img src={image} alt="문 사진틀 미리보기"/>}
    {loading&&<p role="status">저장된 사진틀을 불러오는 중입니다.</p>}
    {loadError&&<><p role="alert">{loadError}</p><button type="button" disabled={busy} onClick={onReload}>사진틀 다시 불러오기</button></>}
    <label>사진틀 사진 선택<input ref={input} type="file" accept={photoAccept} onChange={choose}
      disabled={disabled||busy||checking||loading||!!loadError||!!change} aria-describedby="service-door-frame-help"/></label>
    {checking&&<><p role="status">사진을 확인하는 중입니다.</p>
      <button type="button" onClick={cancelPreparation}>사진 확인 취소</button></>}
    {change?.kind==='upload'&&change.converted&&<p role="status">{convertedPhotoNotice}</p>}
    {error&&<p role="alert">{error}</p>}
    {savedImage&&!change&&<button type="button" className="maker-secondary" disabled={disabled||busy||checking||loading||!!loadError}
      onClick={()=>onChange({kind:'remove'})}>사진틀 사진 빼기</button>}
    {change&&<>
      <p role="status">저장 전 · 이전 그룹 공유본은 그대로 유지됩니다.</p>
      <div className="service-actions">
        <button type="button" className="maker-primary" disabled={busy} onClick={onSave}>사진틀 비공개 저장</button>
        <button type="button" className="maker-secondary" disabled={busy} onClick={()=>onChange(null)}>사진틀 변경 취소</button>
      </div>
    </>}
    {selection&&<DoorPhotoCrop server photo={selection.bitmap} onFinish={(preview,crop)=>{
      if(preview)onChange({kind:'upload',file:selection.file,converted:selection.converted,id:crypto.randomUUID(),preview,crop});
      setSelection(null);
      if(!preview)input.current?.focus();
    }}/>}
  </fieldset>;
}
