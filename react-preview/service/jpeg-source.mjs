// Select the frame to decode. Keep format checks consistent with the Edge
// JPEG parser without giving the browser its server decoder or storage code.
// JPEG SEF revision 107, limited to the observed small still-photo records.
const samsungRecords = new Map([
  [0x0910, ['Front_Cam_Selfie_Info', 21]],
  [0x0a01, ['Image_UTC_Data', 13, true]],
  [0x0aa1, ['MCC_Data', 3, true]],
  [0x0d21, ['Camera_Scene_Info', 2]],
  [0x0cc1, ['Color_Display_P3', 3]],
  [0x0cd2, ['Photo_HDR_Info', 1]],
  [0x0c61, ['Camera_Capture_Mode_Info', 1]],
]);

function matchesAscii(bytes,start,value) {
  for (let i=0;i<value.length;i++) {
    if (bytes[start+i]!==value.charCodeAt(i)) return false;
  }
  return true;
}

// Confirm the first top-level EOI, ignoring length-delimited embedded data,
// stuffed entropy bytes, and restart markers. Entropy decoding is separate.
function jpegEoi(bytes,start,end,view,visit) {
  if (end-start<4||bytes[start]!==0xff||bytes[start+1]!==0xd8) return 0;
  let scan=false, sawScan=false, scanPayload=false, segments=0;
  for (let offset=start+2;offset<end;) {
    if (bytes[offset++]!==0xff) {
      if (!scan) return 0;
      scanPayload=true;
      continue;
    }
    while (offset<end&&bytes[offset]===0xff) offset++;
    const marker=bytes[offset++];
    if (scan&&marker===0) { scanPayload=true; continue; }
    if (scan&&marker>=0xd0&&marker<=0xd7) continue;
    if(++segments>4096)return 0;
    if (scan&&!scanPayload) return 0;
    if (marker===0xd9) return sawScan?offset:0;
    if (marker<0xc0||marker===0xd8||marker>=0xd0&&marker<=0xd7||marker===0xff||offset+2>end) return 0;
    const length=view.getUint16(offset);
    if (length<2||offset+length>end) return 0;
    if (visit&&!visit(marker,offset+2,offset+length,!sawScan)) return 0;
    scan=marker===0xda;
    sawScan||=scan;
    scanPayload=false;
    offset+=length;
  }
  return 0;
}

const isoGainMapId = 'urn:iso:std:iso:ts:21496:-1\0';
const xmpId = 'http://ns.adobe.com/xap/1.0/\0';

function hasGainMapDirectory(text,size) {
  if (/<!--|<!\[CDATA\[|<!DOCTYPE/.test(text)||
      !text.includes('http://ns.adobe.com/hdr-gain-map/1.0/')||
      !text.includes('http://ns.google.com/photos/1.0/container/item/')) return false;
  const directories=[...text.matchAll(/<Container:Directory\b[^>]*>([\s\S]*?)<\/Container:Directory\s*>/g)];
  if (directories.length!==1) return false;
  const items=[...directories[0][1].matchAll(/<[^<>]*\bItem:Semantic\s*=\s*(['"])([^'"]+)\1[^<>]*>/g)];
  if (items.length!==2||items[0][2]!=='Primary'||items[1][2]!=='GainMap') return false;
  const item=items[1][0];
  const length=/\bItem:Length\s*=\s*(['"])([0-9]{1,7})\1/.exec(item);
  return /\bItem:Mime\s*=\s*(['"])image\/jpeg\1/.test(item)&&(!/\bItem:Length\s*=/.test(item)||Number(length?.[2])===size);
}

// Accept only the observed fixed two-entry MP Index layout.
function validMpf(bytes,view,base,end,primaryEnd,secondaryEnd,allowBigEndian) {
  const little=matchesAscii(bytes,base,'II');
  if (end-base!==82||(!little&&(!allowBigEndian||!matchesAscii(bytes,base,'MM')))) return false;
  const u16=offset=>view.getUint16(base+offset,little);
  const u32=offset=>view.getUint32(base+offset,little);
  if(u16(2)!==42||u32(4)!==8||u16(8)!==3)return false;
  return u16(10)===0xb000&&u16(12)===7&&u32(14)===4&&matchesAscii(bytes,base+18,'0100')&&
    u16(22)===0xb001&&u16(24)===4&&u32(26)===1&&u32(30)===2&&
    u16(34)===0xb002&&u16(36)===7&&u32(38)===32&&u32(42)===50&&u32(46)===0&&
    u32(50)===0x030000&&u32(54)===primaryEnd&&u32(58)===0&&u32(62)===0&&
    u32(66)===0&&u32(70)===secondaryEnd-primaryEnd&&base+u32(74)===primaryEnd&&u32(78)===0;
}

// The JPEG gain map can carry its own MP Attribute IFD. This exact layout
// contains a version tag only and cannot reference another image or IFD.
function validMpfAttribute(bytes,view,base,end) {
  return end-base===26&&matchesAscii(bytes,base,'II')&&view.getUint16(base+2,true)===42&&
    view.getUint32(base+4,true)===8&&view.getUint16(base+8,true)===1&&
    view.getUint16(base+10,true)===0xb000&&view.getUint16(base+12,true)===7&&
    view.getUint32(base+14,true)===4&&matchesAscii(bytes,base+18,'0100')&&
    view.getUint32(base+22,true)===0;
}

function validSamsungGainMap(bytes,view,primaryEnd,secondaryEnd,primary,allowBigEndian) {
  const size=secondaryEnd-primaryEnd;
  if (size<=0||size>1024*1024||primary.mpf.length!==1||!primary.frame||
      primary.frame.components!==3||primary.frame.precision!==8||
      !validMpf(bytes,view,...primary.mpf[0],primaryEnd,secondaryEnd,allowBigEndian)||
      !primary.xmp.some(text=>hasGainMapDirectory(text,size))) return false;

  let frame, iso=false, hasMpfAttribute=false;
  const end=jpegEoi(bytes,primaryEnd,secondaryEnd,view,(marker,start,stop,beforeScan)=>{
    if (marker===0xc0) {
      if (!beforeScan||frame||stop-start!==9||bytes[start]!==8||bytes[start+5]!==1) return false;
      frame={height:view.getUint16(start+1),width:view.getUint16(start+3)};
    } else if ([0xe0,0xe1,0xe2].includes(marker)) {
      if (!beforeScan) return false;
      const known=id=>stop-start>=id.length&&matchesAscii(bytes,start,id);
      if (marker===0xe0&&!known('JFIF\0')) return false;
      if (marker===0xe1&&!known(xmpId)&&!known('Exif\0\0')) return false;
      if (marker===0xe2) {
        if (known(isoGainMapId)) iso=true;
        else if (known('MPF\0')) {
          if (hasMpfAttribute||!validMpfAttribute(bytes,view,start+4,stop)) return false;
          hasMpfAttribute=true;
        } else if (!known('ICC_PROFILE\0')) return false;
      }
    } else if (marker===0xda) {
      if (!frame||!beforeScan||stop-start!==6||bytes[start]!==1) return false;
    } else if (![0xc4,0xdb,0xdd].includes(marker)) return false;
    return true;
  });
  if (end!==secondaryEnd||(!primary.iso&&!iso)||!frame) return false;
  const {width,height}=frame;
  // Allow small rounding differences when the gain map is downsampled.
  return width>0&&height>0&&width<=2048&&height<=2048&&width*height<=1024*1024&&
    width<=primary.frame.width&&height<=primary.frame.height&&
    Math.abs(width*primary.frame.height-height*primary.frame.width)<=primary.frame.width;
}

function samsungPrimaryEnd(bytes,view,secondaryEnd,allowBigEndian=false) {
  const primary={mpf:[],xmp:[],iso:false,frame:null};
  const end=jpegEoi(bytes,0,secondaryEnd,view,(marker,start,stop,beforeScan)=>{
    if (!beforeScan) return true;
    const known=id=>stop-start>=id.length&&matchesAscii(bytes,start,id);
    if (marker===0xe2&&known('MPF\0')) primary.mpf.push([start+4,stop]);
    if (marker===0xe2&&known(isoGainMapId)) primary.iso=true;
    if (marker===0xe1&&known(xmpId)) {
      primary.xmp.push(new TextDecoder().decode(bytes.subarray(start+xmpId.length,stop)));
    }
    if ([0xc0,0xc1,0xc2].includes(marker)&&stop-start>=6) {
      primary.frame={precision:bytes[start],height:view.getUint16(start+1),
        width:view.getUint16(start+3),components:bytes[start+5]};
    }
    return true;
  });
  if (end===secondaryEnd) return end;
  if (end>0&&validSamsungGainMap(bytes,view,end,secondaryEnd,primary,allowBigEndian)) return end;
  return 0;
}

function stripSamsungJpegTrailer(bytes) {
  const footer=bytes.length-8;
  if (footer<0||!matchesAscii(bytes,footer+4,'SEFT')) return bytes;
  const invalid=()=>new Error('이 삼성 JPG의 후행 정보 형식은 지원하지 않습니다. 일반 JPG로 저장해 다시 선택해 주세요.');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const directoryLength=view.getUint32(footer,true);
  const directory=footer-directoryLength;
  if (bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||directory<2||directoryLength<24||directoryLength>12+12*samsungRecords.size||
      !matchesAscii(bytes,directory,'SEFH')||view.getUint32(directory+4,true)!==107) throw invalid();
  const count=view.getUint32(directory+8,true);
  if (count<1||count>samsungRecords.size||directoryLength!==12+12*count) throw invalid();

  const spans=[];
  const types=new Set();
  for (let i=0;i<count;i++) {
    const entry=directory+12+12*i;
    const type=view.getUint16(entry+2,true);
    const record=samsungRecords.get(type);
    const offset=view.getUint32(entry+4,true);
    const start=directory-offset;
    const size=view.getUint32(entry+8,true);
    if (!record||types.has(type)||view.getUint16(entry,true)!==0||start<2||size>offset) throw invalid();
    const [name,payloadSize,numeric]=record;
    if (size!==8+name.length+payloadSize||view.getUint16(start,true)!==0||
        view.getUint16(start+2,true)!==type||view.getUint32(start+4,true)!==name.length||
        !matchesAscii(bytes,start+8,name)) throw invalid();
    if (numeric) {
      for (let j=start+8+name.length;j<start+size;j++) {
        if (bytes[j]<48||bytes[j]>57) throw invalid();
      }
    }
    types.add(type);
    spans.push([start,start+size]);
  }

  spans.sort((a,b)=>a[0]-b[0]);
  const jpegEnd=spans[0][0];
  let next=jpegEnd;
  for (const [start,end] of spans) {
    if (start!==next) throw invalid();
    next=end;
  }
  if (next!==directory||bytes.length-jpegEnd>512) throw invalid();
  for (let i=jpegEnd;i<directory;i++) {
    if (bytes[i]===0xff&&(bytes[i+1]===0xd8||bytes[i+1]===0xd9)||
        matchesAscii(bytes,i,'SEFH')||matchesAscii(bytes,i,'SEFT')) throw invalid();
  }
  const primaryEnd=samsungPrimaryEnd(bytes,view,jpegEnd);
  if (!primaryEnd) throw invalid();
  return bytes.subarray(0,primaryEnd);
}

function checkPrimaryMarkers(bytes,invalid) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let frame=false;
  const end=jpegEoi(bytes,0,bytes.length,view,(marker,start,stop,beforeScan)=>{
    if([0xc0,0xc1,0xc2].includes(marker)){
      if(frame||!beforeScan||stop-start<6||bytes[start]!==8)return false;
      const components=bytes[start+5];
      frame=[1,3].includes(components)&&stop-start===6+3*components;
      return frame;
    }
    if(marker===0xda){
      const components=bytes[start];
      return frame&&[1,2,3].includes(components)&&stop-start===4+2*components;
    }
    return marker>=0xe0&&marker<=0xef||[0xc4,0xdb,0xdd,0xfe].includes(marker);
  });
  if(!frame||end!==bytes.length)throw invalid();
}

export const hasSamsungTrailer=bytes=>matchesAscii(bytes,bytes.length-4,'SEFT');

export function validatePrimaryJpeg(bytes,{end,adaptive,mpf},invalid){
  if(hasSamsungTrailer(bytes)){
    if(stripSamsungJpegTrailer(bytes).length!==end)throw invalid();
  }else{
    const tail=bytes.subarray(end);
    if(mpf){
      const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if(!adaptive||!tail.length||samsungPrimaryEnd(bytes,view,bytes.length,true)!==end){
        throw new Error('이 HDR JPG의 사진과 보조 이미지 구조를 확인할 수 없습니다. 일반 JPG로 저장해 다시 선택해 주세요.');
      }
    }else if(tail.length>16||tail.some(byte=>byte!==0)){
      throw new Error('JPG 끝에 지원하지 않는 데이터가 있습니다. 모션 사진은 정지 사진으로 저장해 다시 선택해 주세요.');
    }
  }
  checkPrimaryMarkers(bytes.subarray(0,end),invalid);
}
