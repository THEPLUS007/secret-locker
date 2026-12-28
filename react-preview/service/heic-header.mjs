// Size checks for still HEVC images before handing a bounded blob to the browser.
// Unsupported item types, construction modes, or inconsistent metadata fail closed.
const limit='이 HEIC 사진의 크기나 저장 형식을 확인할 수 없습니다. 지원되는 HEIC 또는 JPG 사진을 선택해 주세요.';
const resolutionLimit='HEIC는 가로·세로 각각 8192px, 총 2600만 화소 이하여야 합니다. 48MP 사진은 처리할 수 없습니다.';
function checkDimensions(w,h,max){
  requireHeic(w>0&&h>0);
  if(w>8192||h>8192||w*h>max)throw new Error(resolutionLimit);
}
function requireHeic(ok){if(!ok)throw new Error(limit)}

function reader(bytes,start,end){
  let pos=start;
  function read(n){
    requireHeic(n>=0&&n<=8&&pos+n<=end);
    let result=0;
    for(let i=0;i<n;i++)result=result*256+bytes[pos++];
    requireHeic(Number.isSafeInteger(result));
    return result;
  }
  return {read,get pos(){return pos},skip(n){requireHeic(n>=0&&pos+n<=end);pos+=n}};
}

function code(bytes,start){return String.fromCharCode(...bytes.subarray(start,start+4))}
function boxes(bytes,start,end,max=256){
  const list=[];
  while(start<end){
    requireHeic(end-start>=8&&list.length<max);
    const r=reader(bytes,start,end);
    let size=r.read(4);
    const type=code(bytes,r.pos);r.skip(4);
    if(size===1)size=r.read(8);
    requireHeic(size>=r.pos-start&&size<=end-start);
    list.push({type,start:r.pos,end:start+size});
    start+=size;
  }
  return list;
}
function one(list,type){const found=list.filter(x=>x.type===type);requireHeic(found.length===1);return found[0]}
function full(bytes,box){const r=reader(bytes,box.start,box.end);return {r,version:r.read(1),flags:r.read(3)}}

function spsSize(nal){
  const payload=[];
  for(let i=2;i<nal.length;i++){
    if(i>=4&&nal[i]===3&&nal[i-1]===0&&nal[i-2]===0&&nal[i+1]<=3)continue;
    payload.push(nal[i]);
  }
  let position=0;
  function bits(count){
    requireHeic(position+count<=payload.length*8);
    let value=0;
    for(let i=0;i<count;i++,position++)value=value*2+((payload[position>>3]>>(7-position%8))&1);
    return value;
  }
  function ue(){
    let zeros=0;
    while(!bits(1)){zeros++;requireHeic(zeros<=24)}
    return 2**zeros-1+bits(zeros);
  }
  bits(4);
  const layers=bits(3);
  requireHeic(layers<=6);
  bits(1);
  bits(96);
  const sublayers=Array.from({length:layers},()=>[bits(1),bits(1)]);
  if(layers)bits((8-layers)*2);
  for(const [profile,level] of sublayers){if(profile)bits(88);if(level)bits(8)}
  ue();
  const chroma=ue();
  requireHeic(chroma<=3);
  if(chroma===3)bits(1);
  const width=ue(),height=ue();
  let l=0,r=0,t=0,b=0;
  if(bits(1)){l=ue();r=ue();t=ue();b=ue()}
  requireHeic(ue()<=2&&ue()<=2);
  const displayWidth=width-(l+r)*([1,2].includes(chroma)?2:1);
  const displayHeight=height-(t+b)*(chroma===1?2:1);
  return {width,height,displayWidth,displayHeight};
}

function codecSize(bytes,box,maxPixels){
  const r=reader(bytes,box.start,box.end);
  requireHeic(r.read(1)===1);
  r.skip(20);
  const lengthSize=(r.read(1)&3)+1;
  const arrays=r.read(1);
  requireHeic(arrays>=3&&arrays<=8);
  let pixels=0,display;
  const types=new Set();
  for(let i=0;i<arrays;i++){
    const type=r.read(1)&63, count=r.read(2);
    requireHeic([32,33,34,39,40].includes(type)&&!types.has(type)&&count>=1&&count<=16);
    types.add(type);
    for(let n=0;n<count;n++){
      const length=r.read(2), start=r.pos;
      requireHeic(length>=2&&length<=4096&&((bytes[start]>>1)&63)===type);
      r.skip(length);
      if(type===33){
        const {width:w,height:h,displayWidth,displayHeight}=spsSize(bytes.subarray(start,start+length));
        requireHeic(!pixels);
        checkDimensions(w,h,maxPixels);
        pixels=w*h;
        display={width:displayWidth,height:displayHeight};
      }
    }
  }
  requireHeic(pixels&&[32,33,34].every(type=>types.has(type))&&r.pos===box.end);
  return {pixels,lengthSize,display};
}

// Some cameras include a data reference table even when iloc uses index zero.
function checkDataReference(bytes,box){
  const dref=one(boxes(bytes,box.start,box.end,1),'dref');
  const {r,version,flags}=full(bytes,dref);
  requireHeic(version===0&&flags===0&&r.read(4)===1);
  const url=one(boxes(bytes,r.pos,dref.end,1),'url ');
  const entry=full(bytes,url);
  requireHeic(entry.version===0&&entry.flags===1&&entry.r.pos===url.end);
}

function locations(bytes,box,media,idat){
  const {r,version,flags}=full(bytes,box);
  requireHeic(version<=2&&!flags);
  const sizes=r.read(1), extras=r.read(1);
  const offsetSize=sizes>>4,lengthSize=sizes&15,baseSize=extras>>4,indexSize=extras&15;
  const count=r.read(version===2?4:2), items=new Map();
  requireHeic(count>0&&count<=128&&lengthSize>0&&offsetSize<=8&&lengthSize<=8&&baseSize<=8&&indexSize<=8);
  for(let i=0;i<count;i++){
    const id=r.read(version===2?4:2), mode=version?r.read(2):0;
    requireHeic(id&&!items.has(id)&&mode<=1&&r.read(2)===0);
    const base=r.read(baseSize), extents=r.read(2), list=[];
    requireHeic(extents>=1&&extents<=16);
    for(let j=0;j<extents;j++){
      if(version&&indexSize)requireHeic(r.read(indexSize)===0);
      const offset=r.read(offsetSize), length=r.read(lengthSize);
      const start=(mode?idat?.start??NaN:0)+base+offset, end=start+length;
      requireHeic(length>0&&Number.isSafeInteger(end)&&(mode?[idat]:media)
        .some(b=>b&&start>=b.start&&end<=b.end));
      list.push({start,end});
    }
    items.set(id,list);
  }
  requireHeic(r.pos===box.end);
  return items;
}

function associations(bytes,box,properties){
  const {r,version,flags}=full(bytes,box), result=new Map();
  const count=r.read(4);
  requireHeic(version<=1&&(flags&~1)===0&&count<=128);
  for(let i=0;i<count;i++){
    const id=r.read(version?4:2), n=r.read(1), linked=[];
    requireHeic(id&&!result.has(id)&&n<=32);
    for(let j=0;j<n;j++){
      const index=r.read(flags?2:1)&(flags?0x7fff:0x7f);
      requireHeic(index<=properties.length);
      if(index)linked.push(properties[index-1]);
    }
    result.set(id,linked);
  }
  requireHeic(r.pos===box.end);
  return result;
}

// Only the observed A32 metadata layout. The caller still validates every
// item and extent against the shortened container before either decoder runs.
export function trimSamsungHeic(bytes){
  const start=bytes.length-151;
  if(start<0||code(bytes,start+4)!=='sefd')return bytes;
  const top=boxes(bytes,0,bytes.length,64);
  requireHeic(top.map(box=>box.type).join(',')==='ftyp,mdat,meta,sefd'&&top[3].start===start+8);
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const directory=start+95,footer=start+143;
  requireHeic(v.getUint32(start)===151&&code(bytes,directory)==='SEFH'&&
    v.getUint32(directory+4,true)===107&&v.getUint32(directory+8,true)===3&&
    v.getUint32(footer,true)===48&&code(bytes,footer+4)==='SEFT');
  const records=[[0x0a01,'Image_UTC_Data',35],[0x0aa1,'MCC_Data',19],[0x0c61,'Camera_Capture_Mode_Info',33]];
  let pos=start+8;
  for(const [i,[type,name,length]] of records.entries()){
    const entry=directory+12+i*12;
    requireHeic(v.getUint16(entry,true)===0&&v.getUint16(entry+2,true)===type&&
      v.getUint32(entry+4,true)===directory-pos&&v.getUint32(entry+8,true)===length&&
      pos+length<=directory&&v.getUint16(pos,true)===0&&v.getUint16(pos+2,true)===type&&
      v.getUint32(pos+4,true)===name.length);
    const payload=pos+8+name.length;
    requireHeic(name.split('').every((character,n)=>bytes[pos+8+n]===character.charCodeAt(0)));
    for(let k=payload;k<pos+length;k++)requireHeic(bytes[k]>=48&&bytes[k]<=57);
    if(type===0x0c61)requireHeic(bytes[payload]===49);
    pos+=length;
  }
  requireHeic(pos===directory);
  return bytes.subarray(0,start);
}

export function inspectHeic(bytes,maxPixels){
  const top=boxes(bytes,0,bytes.length,64);
  const type=one(top,'ftyp');
  const brands=[];
  for(let pos=type.start;pos+4<=type.end;pos+=4)if(pos!==type.start+4)brands.push(code(bytes,pos));
  requireHeic(type.end-type.start>=8&&type.end-type.start<=128&&(type.end-type.start)%4===0&&
    brands.some(b=>b==='heic'||b==='heix')&&top.every(b=>['ftyp','meta','mdat','free'].includes(b.type)));
  const meta=full(bytes,one(top,'meta'));
  requireHeic(!meta.version&&!meta.flags);
  const children=boxes(bytes,meta.r.pos,one(top,'meta').end);
  const supported=['hdlr','pitm','iinf','iloc','iref','iprp','idat','dinf','free'];
  requireHeic(children.every(b=>supported.includes(b.type))&&new Set(children.map(b=>b.type)).size===children.length);
  const dataRef=children.find(b=>b.type==='dinf');
  if(dataRef)checkDataReference(bytes,dataRef);
  const primary=full(bytes,one(children,'pitm'));
  requireHeic(primary.version<=1&&!primary.flags);
  const primaryId=primary.r.read(primary.version?4:2);
  const info=full(bytes,one(children,'iinf'));
  requireHeic(info.version<=1&&!info.flags);
  const entryCount=info.r.read(info.version?4:2);
  const entries=boxes(bytes,info.r.pos,one(children,'iinf').end,128);
  requireHeic(entryCount===entries.length);
  const items=new Map();
  for(const entry of entries){
    const {r,version}=full(bytes,entry);
    requireHeic(entry.type==='infe'&&(version===2||version===3));
    const id=r.read(version===3?4:2);
    requireHeic(id&&!items.has(id)&&r.read(2)===0);
    const type=code(bytes,r.pos);r.skip(4);
    requireHeic(['hvc1','grid','Exif','mime'].includes(type));
    items.set(id,type);
  }
  const iprp=one(children,'iprp');
  const parts=boxes(bytes,iprp.start,iprp.end);
  const ipco=one(parts,'ipco'), props=boxes(bytes,ipco.start,ipco.end);
  const supportedProps=['ispe','hvcC','pixi','colr','irot','imir','clap','pasp','auxC'];
  requireHeic(parts.length===2&&props.every(prop=>supportedProps.includes(prop.type)));
  const linked=associations(bytes,one(parts,'ipma'),props);
  const data=locations(bytes,one(children,'iloc'),top.filter(b=>b.type==='mdat'),children.find(b=>b.type==='idat'));
  requireHeic([...data.keys(),...linked.keys()].every(id=>items.has(id)));
  const shapes=new Map();
  let codedPixels=0;
  for(const [id,type] of items){
    requireHeic(data.has(id));
    if(type==='Exif'||type==='mime')continue;
    const associations=linked.get(id)??[];
    const dimensions=one(associations,'ispe');
    requireHeic(dimensions.end-dimensions.start===12);
    const {r,version,flags}=full(bytes,dimensions);
    requireHeic(!version&&!flags);
    const width=r.read(4),height=r.read(4);
    checkDimensions(width,height,maxPixels);
    shapes.set(id,{width,height});
    if(type==='hvc1'){
      const {pixels,lengthSize,display}=codecSize(bytes,one(associations,'hvcC'),maxPixels);
      requireHeic(display.width===width&&display.height===height);
      codedPixels+=pixels;
      requireHeic(codedPixels<=36_000_000);
      let nalCount=0,pictures=0;
      for(const {start,end} of data.get(id)){
        const r=reader(bytes,start,end);
        while(r.pos<end){
          const length=r.read(lengthSize), start=r.pos, kind=(bytes[start]>>1)&63;
          requireHeic(++nalCount<=1024&&length>=3&&start+length<=end&&
            !(bytes[start]&129)&&!(bytes[start+1]&248)&&(kind<=21||(kind>=35&&kind<=40)));
          if(kind<=21&&(bytes[start+2]&128))pictures++;
          requireHeic(pictures<=1);
          r.skip(length);
        }
      }
      requireHeic(pictures===1);
    }
  }
  requireHeic(shapes.has(primaryId));
  const ref=children.find(b=>b.type==='iref');
  const derived=new Map();
  if(ref){
    const {r,version,flags}=full(bytes,ref);
    requireHeic(version<=1&&!flags);
    for(const box of boxes(bytes,r.pos,ref.end)){
      if(box.type!=='dimg')continue;
      const v=reader(bytes,box.start,box.end), n=version?4:2;
      const id=v.read(n), count=v.read(2);
      requireHeic(!derived.has(id)&&items.get(id)==='grid'&&count>0&&count<=128);
      const tiles=Array.from({length:count},()=>v.read(n));
      requireHeic(v.pos===box.end&&new Set(tiles).size===count&&tiles.every(tile=>items.get(tile)==='hvc1'));
      derived.set(id,tiles);
    }
  }
  for(const [id,type] of items){
    if(type!=='grid')continue;
    const location=data.get(id);
    requireHeic(location.length===1);
    const [{start,end}]=location, r=reader(bytes,start,end);
    requireHeic(r.read(1)===0);
    const flags=r.read(1), rows=r.read(1)+1,cols=r.read(1)+1, n=flags?4:2;
    requireHeic(flags<=1);
    const width=r.read(n),height=r.read(n),tiles=derived.get(id)??[], shape=shapes.get(id);
    requireHeic(r.pos===end&&tiles.length===rows*cols&&width===shape.width&&height===shape.height);
    const tile=shapes.get(tiles[0]);
    requireHeic(tiles.every(id=>shapes.get(id).width===tile.width&&shapes.get(id).height===tile.height)&&
      width<=tile.width*cols&&width>tile.width*(cols-1)&&height<=tile.height*rows&&height>tile.height*(rows-1));
  }
  requireHeic(codedPixels>0);
  return shapes.get(primaryId);
}
