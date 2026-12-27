import React, {useLayoutEffect, useRef, useState} from 'react';

const width = 480, height = 540;

// Check dimensions before decoding any full-resolution pixels.
function dimensions(bytes) {
  const view = new DataView(bytes.buffer);
  const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && tag(12) === 'IHDR') {
    return ['image/png', view.getUint32(16), view.getUint32(20)];
  }
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    switch (tag(12)) {
      case 'VP8 ': return ['image/webp', view.getUint16(26,true) & 16383, view.getUint16(28,true) & 16383];
      case 'VP8L': {
        const size = view.getUint32(21,true);
        return ['image/webp', (size & 16383)+1, ((size >>> 14) & 16383)+1];
      }
      case 'VP8X': return ['image/webp', (view.getUint32(24,true) & 0xffffff)+1, (view.getUint32(26,true) & 0xffffff)+1];
    }
  }
  if (view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (bytes[offset] === 255) {
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if ([0xc0,0xc1,0xc2].includes(marker)) {
        return ['image/jpeg', view.getUint16(offset+5), view.getUint16(offset+3)];
      }
      const length = view.getUint16(offset);
      if (length < 2 || marker === 0xda) break;
      offset += length;
    }
  }
  return [];
}

function checkSize(w,h) {
  if (!w || !h || w > 8192 || h > 8192 || w*h > 40000000) {
    throw new Error('가로·세로 각각 8192px 이하, 총 4천만 화소 이하 사진을 선택해 주세요.');
  }
}

export async function readDoorPhoto(file,{server=false}={}) {
  if (file.size > 5000000) throw new Error('사진틀에는 5 MB 이하 파일을 선택해 주세요.');
  const invalid = new Error(server?'읽을 수 있는 JPG 또는 PNG 사진을 선택해 주세요.':'읽을 수 있는 JPG·PNG·WebP 사진을 선택해 주세요.');
  let info;
  try { info = dimensions(new Uint8Array(await file.arrayBuffer())); }
  catch { throw invalid; }
  const [type,w,h] = info;
  if (!type || (file.type && file.type !== type)) throw invalid;
  if(server){
    if(!['image/jpeg','image/png'].includes(type))throw invalid;
    if(type==='image/png'&&(w>2048||h>2048))throw new Error('PNG의 가로와 세로는 각각 2048px 이하여야 합니다.');
    if(type==='image/jpeg'&&w*h>13_000_000)throw new Error('JPG는 1300만 화소 이하여야 합니다.');
  }
  checkSize(w,h);
  const bitmap = await createImageBitmap(file).catch(() => { throw invalid; });
  try {
    checkSize(bitmap.width,bitmap.height);
  } catch (error) {
    bitmap.close();
    throw error;
  }
  return bitmap;
}

export default function DoorPhotoCrop({photo,onFinish,server=false,fileName}) {
  const dialog = useRef(null), canvas = useRef(null), drag = useRef(null);
  const [pose,setPose] = useState({x:0,y:0,zoom:1});
  const [error,setError] = useState('');
  const fit = Math.max(width/photo.width,height/photo.height);
  const scale = fit*pose.zoom;
  const arrows = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};

  useLayoutEffect(() => {
    dialog.current.showModal();
    canvas.current.focus();
  },[]);
  useLayoutEffect(() => {
    const ctx = canvas.current.getContext('2d');
    ctx.fillStyle = '#f8f7f3';
    ctx.fillRect(0,0,width,height);
    ctx.drawImage(photo,(width-photo.width*scale)/2+pose.x,(height-photo.height*scale)/2+pose.y,
      photo.width*scale,photo.height*scale);
  },[photo,pose,scale]);

  function move(x,y,zoom=pose.zoom) {
    const bound = (value,space) => Math.sign(value)*Math.min(Math.abs(value),Math.max(0,space/2));
    setPose({x:bound(x,photo.width*fit*zoom-width),y:bound(y,photo.height*fit*zoom-height),zoom});
  }
  function finish(data,parameters) {
    dialog.current.close();
    photo.close();
    onFinish(data,parameters);
  }
  function apply() {
    const result = canvas.current.toDataURL('image/jpeg',0.9);
    if (!result.startsWith('data:image/jpeg;base64,') || (!server&&atob(result.split(',')[1]).length > 500*1024)) {
      setError(server?'미리보기를 만들지 못했습니다. 다시 시도해 주세요.':'잘라낸 사진이 500 KiB를 넘습니다. 영역을 조정해 주세요.');
      return;
    }
    const pan=(value,space)=>space>0?Math.max(-1,Math.min(1,2*value/space)):0;
    finish(result,{x:pan(pose.x,photo.width*scale-width),y:pan(pose.y,photo.height*scale-height),zoom:pose.zoom});
  }
  return <dialog className="maker-dialog photo-crop" ref={dialog} aria-labelledby="crop-heading" onClose={event=>event.stopPropagation()}
    onCancel={event=>{event.preventDefault();finish()}}>
    <h3 id="crop-heading">문 사진틀에 맞추기</h3>
    {fileName&&<p className="photo-file-status">선택한 파일: <bdi>{fileName}</bdi></p>}
    <p id="crop-help">사진을 끌거나 방향키로 위치를 맞추세요.</p>
    <canvas ref={canvas} width={width} height={height} tabIndex={0}
      aria-label="사진틀 미리보기" aria-describedby="crop-help"
      onPointerDown={e=>{
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,pose};
      }}
      onLostPointerCapture={()=>{drag.current=null}}
      onPointerUp={()=>{drag.current=null}}
      onPointerMove={e=>{
        const start=drag.current;
        if(start?.id!==e.pointerId)return;
        const ratio=width/e.currentTarget.getBoundingClientRect().width;
        move(start.pose.x+(e.clientX-start.x)*ratio,start.pose.y+(e.clientY-start.y)*ratio);
      }}
      onKeyDown={e=>{
        const delta=arrows[e.key];
        if(!delta)return;
        e.preventDefault();
        move(pose.x+delta[0]*10,pose.y+delta[1]*10);
      }}/>
    <label>확대 {pose.zoom.toFixed(2)}배
      <input type="range" min="1" max="3" step="0.05" value={pose.zoom} onChange={e=>{
        const zoom=e.target.valueAsNumber;
        move(pose.x*zoom/pose.zoom,pose.y*zoom/pose.zoom,zoom);
      }}/>
    </label>
    {error&&<p role="alert">{error}</p>}
    <div className="maker-preview-buttons">
      <button type="button" className="maker-secondary" onClick={()=>finish()}>자르기 취소</button>
      <button type="button" className="maker-primary" onClick={apply}>사진 적용</button>
    </div>
  </dialog>;
}
