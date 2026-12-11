const byId=id=>document.getElementById(id);let selected;
function render(){const entry=samples[byId('group').value][selected];if(!entry)return;byId('sampleTitle').textContent=entry[0];byId('sampleText').textContent=entry[1];}
function toggle(id){const inside=byId(id),housing=inside.parentElement;const open=housing.classList.toggle('open');inside.inert=!open;inside.setAttribute('aria-hidden',String(!open));inside.querySelectorAll('button').forEach(b=>{b.tabIndex=open?0:-1;});document.querySelectorAll('[aria-controls="'+id+'"]').forEach(el=>el.setAttribute('aria-expanded',String(open)));byId('state').textContent={letters:'편지·사진첩 문',diaryDrawer:'다이어리 서랍',keepsakes:'하단 서랍'}[id]+(open?' 열림':' 닫힘');}
document.querySelectorAll('.cover').forEach(el=>el.addEventListener('click',()=>toggle(el.getAttribute('aria-controls'))));
document.querySelectorAll('[data-toggle]').forEach(el=>el.addEventListener('click',()=>toggle(el.dataset.toggle)));
document.querySelectorAll('[data-content]').forEach(el=>el.addEventListener('click',()=>{selected=el.dataset.content;render();}));
byId('group').addEventListener('change',()=>{render();byId('state').textContent='그룹 콘텐츠를 변경했어요.';});


const slots={clothes:'왼쪽 옷걸이',cap:'위 선반',plate:'문 위 이름표',frame:'문 아래 사진틀'};
const items={army:{slot:'clothes',title:'육군 정복'},navy:{slot:'clothes',title:'해군 정복'},air:{slot:'clothes',title:'공군 정복'},hat:{slot:'cap',title:'모자'},photo:{slot:'frame',title:'사진'},name:{slot:'plate',title:'이름표'}};
let placed={};try{const v=JSON.parse(localStorage.getItem('secret-locker:appearance:steel-front:v3')||'{}');if(['army','navy','air'].includes(v.clothes))placed.clothes=v.clothes;if(v.cap==='hat')placed.cap='hat';if(typeof v.plate==='string')placed.plate=v.plate.slice(0,12);}catch{}
let picked='',photoUrl='',userBlobUrl='';
const demoPhoto='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="130" viewBox="0 0 120 130"><rect width="120" height="130" fill="#dbd2b3"/><circle cx="90" cy="31" r="16" fill="#c97852"/><path d="M0 108l41-50 25 28 24-14 30 39v19H0Z" fill="#627967"/><path d="M0 111l43-30 43 38 34-12v23H0Z" fill="#425c56"/></svg>');
const hint=s=>{byId('dragHint').textContent=s;};
function refresh(save=false){byId('prop-clothes').classList.toggle('active',!!placed.clothes);if(placed.clothes)byId('uniformGraphic').dataset.kit=placed.clothes;byId('prop-hat').classList.toggle('active',!!placed.cap);byId('prop-tagpin').classList.toggle('active',!!placed.plate);byId('prop-tagpin').textContent=placed.plate||'';const photo=byId('prop-photo');photo.classList.toggle('active',!!placed.frame);if(placed.frame)photo.src=placed.frame;else photo.removeAttribute('src');document.querySelectorAll('[data-slot]').forEach(e=>e.classList.toggle('filled',!!placed[e.dataset.slot]));if(save){try{localStorage.setItem('secret-locker:appearance:steel-front:v3',JSON.stringify({clothes:placed.clothes,cap:placed.cap,plate:placed.plate}));}catch{}}}
function setMode(){const it=items[picked];document.querySelectorAll('[data-item]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.item===picked)));document.querySelectorAll('[data-slot]').forEach(b=>b.classList.toggle('active',!!it&&it.slot===b.dataset.slot));byId('photoFields').hidden=picked!=='photo';byId('nameFields').hidden=picked!=='name';byId('placeHere').hidden=!it;byId('clearSlot').hidden=!it; if(it){byId('placeHere').textContent=slots[it.slot]+'에 놓기';hint(it.title+' · '+slots[it.slot]);}else hint('소품을 고르면 놓을 자리가 표시됩니다.');}
function choose(key){if(!Object.hasOwn(items,key))return;picked=key;if((key==='photo'||key==='name')&&byId('letters').parentElement.classList.contains('open'))toggle('letters');setMode();}
function place(key,target){if(!Object.hasOwn(items,key))return false;const it=items[key];if(it.slot!==target){hint(it.title+'은(는) '+slots[it.slot]+'에만 놓을 수 있어요.');return false;}if(key==='photo'){if(!photoUrl){hint('사용할 사진 파일을 고르거나 샘플 사진을 선택하세요.');byId('photoInput').focus();return false;}placed.frame=photoUrl;}else if(key==='name'){const name=byId('nameInput').value.trim().slice(0,12);if(!name){hint('이름표에 넣을 글자를 입력하세요.');byId('nameInput').focus();return false;}placed.plate=name;}else placed[target]=key;refresh(true);hint(slots[target]+'에 '+it.title+'을(를) 놓았어요.');return true;}
let pointerDrag=null, ignoreClick=false;
for(const e of document.querySelectorAll('[data-item]')){
 e.addEventListener('click',()=>{if(ignoreClick){ignoreClick=false;return;}choose(e.dataset.item);});
 e.addEventListener('pointerdown',ev=>{if(ev.pointerType!=='mouse'||ev.button!==0)return;ignoreClick=false;pointerDrag={key:e.dataset.item,id:ev.pointerId,x:ev.clientX,y:ev.clientY,ghost:null};e.setPointerCapture(ev.pointerId);});
}
document.addEventListener('pointermove',ev=>{
 const p=pointerDrag;if(!p||p.id!==ev.pointerId)return;
 if(!p.ghost&&Math.hypot(ev.clientX-p.x,ev.clientY-p.y)>6){choose(p.key);p.ghost=document.createElement('div');p.ghost.className='dragGhost';p.ghost.setAttribute('aria-hidden','true');p.ghost.textContent=items[p.key].title;document.body.append(p.ghost);}
 if(p.ghost){p.ghost.style.left=ev.clientX+13+'px';p.ghost.style.top=ev.clientY+13+'px';const s=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('[data-slot]');document.querySelectorAll('[data-slot]').forEach(e=>e.classList.toggle('over',e===s&&s.dataset.slot===items[p.key].slot));}
});
function finishDrag(ev,cancel=false){const p=pointerDrag;if(!p||p.id!==ev.pointerId)return;pointerDrag=null;if(!p.ghost)return;p.ghost.remove();ignoreClick=true;setTimeout(()=>{ignoreClick=false;},0);document.querySelectorAll('[data-slot]').forEach(e=>e.classList.remove('over'));if(!cancel){const s=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('[data-slot]');if(s)place(p.key,s.dataset.slot);else hint('표시된 자리에 놓거나, 두 번 탭해 배치할 수 있어요.');}}
document.addEventListener('pointerup',ev=>finishDrag(ev));
document.addEventListener('pointercancel',ev=>finishDrag(ev,true));
for(const e of document.querySelectorAll('[data-slot]')){e.addEventListener('click',()=>{if(picked)place(picked,e.dataset.slot);else hint('먼저 소품 선반에서 하나를 고르세요.');});e.addEventListener('dragover',ev=>{if(picked){ev.preventDefault();ev.dataTransfer.dropEffect='move';if(items[picked].slot===e.dataset.slot)e.classList.add('over');}});e.addEventListener('dragleave',()=>e.classList.remove('over'));e.addEventListener('drop',ev=>{ev.preventDefault();e.classList.remove('over');const k=ev.dataTransfer.getData('text/plain');if(k===picked)place(k,e.dataset.slot);});}
byId('placeHere').addEventListener('click',()=>{if(picked)place(picked,items[picked].slot);});
byId('clearSlot').addEventListener('click',()=>{if(!picked)return;delete placed[items[picked].slot];refresh(true);hint(slots[items[picked].slot]+'를 비웠어요.');});
byId('samplePhoto').addEventListener('click',()=>{photoUrl=demoPhoto;hint('샘플 사진이 준비됐어요. 사진틀에 놓아보세요.');});
byId('photoInput').addEventListener('change',e=>{const file=e.target.files[0];if(!file)return;if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2*1024*1024){e.target.value='';hint('JPG·PNG·WebP 파일을 2MB 이하로 선택해주세요.');return;}const candidate=URL.createObjectURL(file);const check=new Image();check.onload=()=>{if(userBlobUrl&&placed.frame!==userBlobUrl)URL.revokeObjectURL(userBlobUrl);photoUrl=userBlobUrl=candidate;hint('사진이 준비됐어요. 사진틀에 놓아보세요.');};check.onerror=()=>{URL.revokeObjectURL(candidate);hint('열 수 없는 이미지예요. 다른 사진을 골라주세요.');};check.src=candidate;});
byId('customToggle').addEventListener('click',()=>{const p=byId('custom');p.hidden=!p.hidden;byId('customToggle').setAttribute('aria-expanded',String(!p.hidden));document.querySelector('.cab').classList.toggle('editing',!p.hidden);if(p.hidden){picked='';setMode();}});
byId('reset').addEventListener('click',()=>{placed={};picked='';photoUrl='';if(userBlobUrl)URL.revokeObjectURL(userBlobUrl);userBlobUrl='';byId('nameInput').value='';byId('photoInput').value='';refresh(true);setMode();hint('기본 정면 철제형으로 돌아왔어요.');});refresh();setMode();

(() => {
 const modal=byId('compartmentFocus'), scene=byId('scene');
 const title=byId('viewTitle'), group=byId('group'), albumField=byId('albumTitleSetting');
 const defaults={room:'2생활관과 함께',dev:'개발병들과 함께'};
 const titles={...defaults};
 try { const saved=JSON.parse(localStorage.getItem('locker-album-titles-v1')||'{}'); for(const id of Object.keys(defaults)) if(typeof saved?.[id]==='string') titles[id]=saved[id].slice(0,30); } catch {}
 albumField.value=titles[group.value]; group.addEventListener('change',()=>{albumField.value=titles[group.value]});
 albumField.addEventListener('input',()=>{titles[group.value]=albumField.value.slice(0,30);try{localStorage.setItem('locker-album-titles-v1',JSON.stringify(titles));}catch{}});
 const titleFor=()=>titles[group.value].trim()||defaults[group.value], find=s=>document.querySelector(s);
 const c=(tag,label,cls)=>{const x=document.createElement(tag); if(label)x.textContent=label;if(cls)x.className=cls;return x};
 const button=(label,fn,cls)=>{const b=c('button',label,cls);b.type='button';b.addEventListener('click',fn);return b};
 const show=(content,heading)=>{title.textContent=heading;scene.replaceChildren(content);};
 const actionBar=()=>c('div',null,'focus-actions');
 let trigger=null, currentBookIndex=0;
 const notes={room:[],dev:[]};
 function picture(index){const pal=[['#e8c38e','#7b8b71','#3a574d'],['#aec7c8','#799c8d','#395f5b'],['#dfb8a0','#a38e7d','#596951']][index];return '<svg viewBox="0 0 500 280" role="img" aria-label="가상 풍경 이미지"><rect width="500" height="280" fill="'+pal[0]+'"/><circle cx="'+(110+index*120)+'" cy="72" r="34" fill="#f8e3aa"/><path d="M0 199 70 151 140 179 233 98 312 164 387 113 500 166V280H0Z" fill="'+pal[1]+'"/><path d="M0 219Q100 170 186 225T370 207Q422 170 500 216V280H0Z" fill="'+pal[2]+'"/><path d="M260 280Q322 222 292 195Q361 229 361 280Z" fill="#ead6ab" opacity=".75"/></svg>'}
 function letter(){const [heading,txt]=samples[group.value].letter;const paper=c('article',null,'focus-paper');paper.dataset.sheet='letter';paper.append(c('h3',heading),c('p',txt),c('p','가상 편지 · 개인 열람 기능은 연결하지 않았어요.','small'));const bar=actionBar();bar.append(button('봉투에 넣기',()=>modal.close()));paper.append(bar);show(paper,'편지 펼쳐보기');bar.querySelector('button').focus({preventScroll:true});}
 function readBook(book){const paper=c('article',null,'focus-paper'),p=currentBookIndex,g=group.value;paper.dataset.sheet=book;
  if(book==='album'){const photo=c('div',null,'photo-page');photo.innerHTML=picture(p);paper.append(c('h3',titleFor()),photo,c('p',photoLabels[g][p]+' · 가상 예시'));}else{paper.append(c('h3',pages[g][p][0]),c('p',pages[g][p][1]));}
  const bar=actionBar();const prev=button('이전',()=>{currentBookIndex--;readBook(book);}), next=button('다음',()=>{currentBookIndex++;readBook(book);});prev.disabled=p===0;next.disabled=p===2;bar.append(prev,c('span',(p+1)+' / 3'),next,button('덮기',()=>modal.close()));paper.append(bar);show(paper,book==='album'?'사진첩':'기록 수첩');(p===2?prev:next).focus({preventScroll:true});
 }
 function guest(){const sheet=c('article',null,'guest-sheet'),ink=c('div',null,'guest-ink'),g=group.value;const [heading]=samples[g].guest;ink.append(c('h3',heading),c('p','다음에 만나면 간식은 내가 가져갈게.'));notes[g].forEach(t=>ink.append(c('p',t)));const form=c('form'),input=c('input');input.setAttribute('aria-label','방명록 예시 한 줄');input.placeholder='여기에 한 줄 남기기';input.maxLength=80;const submit=c('button','남기기');form.append(input,submit);
  form.addEventListener('submit',event=>{event.preventDefault();if(input.value.trim()){notes[g].push(input.value.trim());guest();}});ink.append(form);sheet.append(ink);show(sheet,'방명록 · 클립보드');
 }
 const directSelector='.cab [data-content="guest"],.cab .inside .mini-prop';
 document.querySelectorAll(directSelector).forEach(item=>item.addEventListener('click',event=>{
   event.preventDefault();event.stopImmediatePropagation();
   if(item.closest('[inert]'))return;
   trigger=item;
   modal.showModal();
   switch(item.dataset.content){
     case 'guest':guest();byId('backToLocker').focus();break;
     case 'letter':letter();break;
     case 'album':case 'diary':currentBookIndex=0;readBook(item.dataset.content);break;
   }
 },true));
 const close=()=>modal.close();byId('backToLocker').onclick=close;
 modal.addEventListener('click',e=>{if(e.target===modal)close();});
 modal.addEventListener('close',()=>{scene.replaceChildren();trigger?.focus({preventScroll:true});});

})();
