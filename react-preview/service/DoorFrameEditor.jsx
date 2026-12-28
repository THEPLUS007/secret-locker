import React,{useLayoutEffect,useRef,useState} from 'react';
import DoorPhotoCrop,{readDoorPhoto} from '../DoorPhotoCrop.jsx';
import {convertedPhotoNotice,displayPhotoName,photoAccept,photoInputHint,prepareUploadPhoto} from './photo-upload.mjs';

export default function DoorFrameEditor({disabled,busy,savedImage,loading,loadError,onReload,change,onChange,onSave}){
  const [selection,setSelection]=useState(null),[checking,setChecking]=useState(''),[error,setError]=useState('');
  const preparation=useRef(null),input=useRef(null),picker=useRef(null);
  useLayoutEffect(()=>()=>preparation.current?.abort(),[]);
  useLayoutEffect(()=>()=>selection?.bitmap.close(),[selection]);

  function cancelPreparation(){
    preparation.current?.abort();
    preparation.current=null;
    setChecking('');
    if(input.current)input.current.value='';
  }

  async function choose(event){
    const fileInput=event.currentTarget;
    const file=fileInput.files?.[0];
    preparation.current?.abort();
    preparation.current=null;
    setChecking('');
    setSelection(null);
    if(!file)return;
    const controller=new AbortController();
    preparation.current=controller;
    setError('');
    const displayName=displayPhotoName(file.name);
    setChecking(displayName);
    const resetPicker=()=>{if(preparation.current===controller)fileInput.value=''};
    try{
      const selected=await prepareUploadPhoto(file,{signal:controller.signal,onSnapshot:resetPicker,preview:upload=>readDoorPhoto(upload,{server:true})});
      if(controller.signal.aborted)selected.bitmap.close();
      else setSelection({...selected,displayName});
    }catch(failure){
      if(!controller.signal.aborted)setError(failure.message);
    }finally{
      if(preparation.current===controller){
        resetPicker();
        preparation.current=null;
        setChecking('');
      }
    }
  }

  const pickerDisabled=disabled||busy||!!checking||loading||!!loadError||!!change;
  const image=change?(change.kind==='upload'?change.preview:''):savedImage;
  return <fieldset className="service-door-frame" aria-label="문 사진틀 관리">
    <legend>문 사진틀</legend>
    <p id="service-door-frame-help">{disabled
      ?'관물대 초안을 먼저 저장한 뒤 사진틀을 편집할 수 있습니다.'
      :photoInputHint+' 사진틀과 사진첩은 합쳐서 50장까지 저장됩니다.'}</p>
    {image&&<img src={image} alt="문 사진틀 미리보기"/>}
    {loading&&<p role="status">저장된 사진틀을 불러오는 중입니다.</p>}
    {loadError&&<><p role="alert">{loadError}</p><button type="button" disabled={busy} onClick={onReload}>사진틀 다시 불러오기</button></>}
    <input ref={input} type="file" accept={photoAccept} hidden aria-label="사진틀 사진 선택" disabled={pickerDisabled} onChange={choose}/>
    <button type="button" className="maker-secondary" ref={picker} disabled={pickerDisabled}
      aria-describedby="service-door-frame-help door-frame-file-status" onClick={()=>{setError('');input.current?.click()}}>사진틀 사진 선택</button>
    <p id="door-frame-file-status" className="photo-file-status" role="status">{checking
      ? <>사진 확인 중: <bdi>{checking}</bdi></>
      : change?.kind==='upload'
        ? <>선택한 파일: <bdi>{change.displayName}</bdi> · 저장 준비 완료{change.converted&&<>. {convertedPhotoNotice}</>}</>
        : change?.kind==='remove'?'사진틀에서 사진을 뺄 준비가 됐습니다.':'새로 선택한 사진이 없습니다.'}</p>
    {checking&&<button type="button" onClick={()=>{
      cancelPreparation();
      requestAnimationFrame(()=>picker.current?.focus());
    }}>사진 확인 취소</button>}
    {error&&<p role="alert">{error}</p>}
    {savedImage&&!change&&<button type="button" className="maker-secondary" disabled={disabled||busy||checking||loading||!!loadError}
      onClick={()=>onChange({kind:'remove'})}>사진틀 사진 빼기</button>}
    {change&&<>
      <p role="status">저장 전 · 이전 그룹 공유본은 그대로 유지됩니다.</p>
      <div className="service-actions">
        <button type="button" className="maker-primary" disabled={busy} onClick={onSave}>사진틀 비공개 저장</button>
        <button type="button" className="maker-secondary" disabled={busy} onClick={()=>{onChange(null);requestAnimationFrame(()=>picker.current?.focus())}}>사진틀 변경 취소</button>
      </div>
    </>}
    {selection&&<DoorPhotoCrop server photo={selection.bitmap} fileName={selection.displayName} onFinish={(preview,crop)=>{
      if(preview)onChange({kind:'upload',file:selection.file,displayName:selection.displayName,converted:selection.converted,id:crypto.randomUUID(),preview,crop});
      setSelection(null);
      if(!preview)picker.current?.focus();
    }}/>}
  </fieldset>;
}
