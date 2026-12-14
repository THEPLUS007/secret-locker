import React, {useId} from 'react';
import './shelf.css';

// A new illustration, not a zoom or crop of the front-facing photograph.
function SteelShelf(){
  const id=useId().replace(/:/g,'');
  return <svg className="shelf-metal" viewBox="0 0 720 520" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id={id+'back'} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#d5d0c6"/><stop offset="1" stopColor="#aaa59c"/></linearGradient>
      <linearGradient id={id+'floor'} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#918d84"/><stop offset=".22" stopColor="#c5c0b5"/><stop offset="1" stopColor="#dfdbd1"/></linearGradient>
      <linearGradient id={id+'left'}><stop stopColor="#a19d94"/><stop offset="1" stopColor="#c9c4ba"/></linearGradient>
      <linearGradient id={id+'right'}><stop stopColor="#cdc8be"/><stop offset="1" stopColor="#969288"/></linearGradient>
      <linearGradient id={id+'lip'} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#eeeae0"/><stop offset=".12" stopColor="#cbc6bc"/><stop offset=".85" stopColor="#b1aca2"/><stop offset="1" stopColor="#817e75"/></linearGradient>
      <linearGradient id={id+'ceiling'} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#a7a299"/><stop offset="1" stopColor="#cdc8be"/></linearGradient>
      <radialGradient id={id+'light'} cx=".18" cy=".08" r=".94"><stop stopColor="#fff8e8" stopOpacity=".24"/><stop offset="1" stopColor="#fff8e8" stopOpacity="0"/></radialGradient>
      <filter id={id+'grain'} x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".48" numOctaves="2" seed="4"/><feColorMatrix type="saturate" values="0"/></filter>
    </defs>
    <rect width="720" height="520" fill="#aaa59b"/>
    <path d="M19 18H701L618 83H102Z" fill={'url(#'+id+'ceiling)'}/>
    <rect x="102" y="83" width="516" height="231" fill={'url(#'+id+'back)'}/>
    <path d="M19 18 102 83V314L19 457Z" fill={'url(#'+id+'left)'}/>
    <path d="M701 18 618 83V314L701 457Z" fill={'url(#'+id+'right)'}/>
    <path d="M102 314H618L701 457H19Z" fill={'url(#'+id+'floor)'}/>
    <path d="M102 314H618" stroke="#847e73" strokeWidth="3" opacity=".70"/>
    <path d="M106 319H614" stroke="#ddd8cd" strokeWidth="2" opacity=".85"/>
    <path d="M102 83V314 M618 83V314" stroke="#9b978c" strokeWidth="2"/>
    <path d="M19 457H701V493H19Z" fill={'url(#'+id+'lip)'}/>
    <path d="M19 457H701" stroke="#f3eee3" strokeWidth="4"/>
    <path d="M19 493H701" stroke="#827e75" strokeWidth="2"/>
    <path d="M0 0H720V18H0Z M0 18H19V520H0Z M701 18H720V520H701Z" fill="#bdb8ae"/>
    <path d="M5 5H715 M5 18V514 M715 18V514" stroke="#e5dfd4" strokeWidth="3" fill="none"/>
    <path d="M19 494H701V520H19Z" fill="#969184"/>
    <path d="M24 500H696" stroke="#c6c1b6" strokeWidth="2"/>
    <g fill="#8c887e" stroke="#ded8cc" strokeWidth="1.4"><circle cx="25" cy="34" r="2.8"/><circle cx="695" cy="34" r="2.8"/><circle cx="25" cy="446" r="2.8"/><circle cx="695" cy="446" r="2.8"/></g>
    <path d="M119 93H601" stroke="#dfd9ce" strokeWidth="1.5"/>
    <path d="M19 18H701V457H19Z" fill={'url(#'+id+'light)'}/>
    <rect x="19" y="18" width="682" height="439" opacity=".012" filter={'url(#'+id+'grain)'}/>
  </svg>;
}
function AlbumArt({groupName,coverTitle}){
  const letters=Array.from(coverTitle||'');
  const coverLines=letters.length>8?[letters.slice(0,8).join(''),letters.slice(8).join('')]:[letters.join('')];
  const shadow=useId().replace(/:/g,'');
  return <svg viewBox="0 0 160 120" aria-hidden="true">
    <defs><filter id={shadow} x="-15%" y="-30%" width="130%" height="160%"><feGaussianBlur stdDeviation="2.4"/></filter></defs>
    <path d="M25 100 143 97 150 108 28 112Z" fill="#3b4035" opacity=".24" filter={'url(#'+shadow+')'}/>
    <path d="M27 103 145 99 148 106 28 109Z" fill="#41463a" opacity=".24"/>
    <path d="M20 42 124 37 148 103 28 107Z" fill="#c4c5b9" stroke="#59615e" strokeWidth="1.4"/>
    <path d="M27 99 145 95 148 103 28 107Z" fill="#d9d8c9"/>
    <path d="M17 38 122 33 145 96 25 101Z" fill="#445458" stroke="#273538" strokeWidth="2"/>
    <path d="M17 38 30 37 39 100 25 101Z" fill="#2d3c40"/>
    <path d="M35 44 116 40 134 89 40 94" stroke="#748486" strokeWidth="1.4" fill="none"/>
    <path d="M45 49 111 46 122 79 50 82Z" fill="#d9d4bf" stroke="#b1ad97"/>
    {coverTitle?<text x="83" y={coverLines.length===1?67:61} textAnchor="middle" fontSize={coverLines.some(line=>Array.from(line).length>5)?8:11} fontWeight="700" fill="#263b3e">{coverLines.map((line,i)=><tspan key={i} x="83" dy={i?11:0}>{line}</tspan>)}</text>:<>
      <text x="83" y="63" textAnchor="middle" fontSize="16" fontWeight="700" fill="#263b3e">{groupName}</text>
      <text x="85" y="74" textAnchor="middle" fontSize="12" fill="#34474a">사진첩</text></>}
  </svg>;
}
function EnvelopeArt(){
  const shadow=useId().replace(/:/g,'');
  return <svg viewBox="0 0 160 120" aria-hidden="true">
    <defs><filter id={shadow} x="-15%" y="-30%" width="130%" height="160%"><feGaussianBlur stdDeviation="2.3"/></filter></defs>
    <path d="M18 95 34 49 146 51 141 106 19 110Z" fill="#3b4035" opacity=".23" filter={'url(#'+shadow+')'}/>
    <path d="M18 101 137 100 137 106 19 108Z" fill="#41463a" opacity=".19"/>
    <path d="M15 90 29 42 142 45 137 101 15 104Z" fill="#e6d9bb" stroke="#ab9b7c" strokeWidth="1.4"/>
    <path d="M18 91 32 44 141 46 135 100 17 101Z" fill="#f3ead6" stroke="#eee1c7" strokeWidth="1.3"/>
    <path d="M18 97 79 67 137 99 M30 46 79 75 142 46" fill="none" stroke="#c4b69a" strokeWidth="1.7"/>
    <path d="M28 43 142 45 79 78Z" fill="#eee1c9" stroke="#c4b69a" strokeWidth="1.2"/>
    <path d="M62 60 111 59 108 80 58 81Z" fill="#f8f3e4" stroke="#c8bba1"/>
    <text x="84" y="72.5" fontSize="15" textAnchor="middle" fill="#514b41" fontWeight="700">ㅇㅇㅇ</text>
    <text x="83" y="94" fontSize="10" textAnchor="middle" fill="#6a5d4b">편지</text>
  </svg>;
}
function ClipboardArt(){
  const shadow=useId().replace(/:/g,'');
  return <svg viewBox="0 0 160 120" aria-hidden="true">
    <defs><filter id={shadow} x="-15%" y="-30%" width="130%" height="160%"><feGaussianBlur stdDeviation="2.4"/></filter></defs>
    <path d="M25 101 146 97 149 103 27 106Z" fill="#343b31" opacity=".28" filter={'url(#'+shadow+')'}/>
    <path d="M23 99 145 96 146 101 24 104Z" fill="#343b31" opacity=".30"/>
    <path d="M12 29 113 25 145 96 24 101Z" fill="#222c30" stroke="#131c20" strokeWidth="2"/>
    <path d="M22 35 106 32 131 88 31 92Z" fill="#f5f3e9" stroke="#bfc1b8" strokeWidth="1.1"/>
    <path d="M43 28 86 26 90 35 45 37Z" fill="#afb9b9" stroke="#758385"/>
    <path d="M52 25 76 24 78 29 54 30Z" fill="#e2e7e5"/>
    <text x="70" y="48" textAnchor="middle" fontSize="15" fontWeight="700" fill="#3c4647">방명록</text>
    <path d="M29 54 113 51 M30 62 117 59 M32 70 121 67 M34 78 125 75 M36 86 129 83" stroke="#bbbfba" strokeWidth="1.3"/>
  </svg>;
}
export default function Shelf({group, coverTitle, visibility, includeGuest=true, pick, onBack, backRef}){
  const groupName=group==='dev'?'개발병':'2생활관';
  return <section className="shelf-view" aria-label="관물대 안쪽 선반">
    <div className="shelf-navigation"><button className="shelf-back" ref={backRef} onClick={onBack}><span aria-hidden="true">←</span> 정면으로 돌아가기</button><span className="shelf-location">안쪽 선반</span></div>
    <div className="shelf-frame" role="group" aria-label="밝은 회색 철제 선반">
      <SteelShelf/>
      <div className={"shelf-props"+(!includeGuest?" shelf-pair":"")}>
        {visibility?.letter!==false&&<button className="shelf-prop shelf-envelope shelf-left" data-shelf-content="letter" aria-label="편지 꺼내기" onClick={e=>pick('letter',e.currentTarget)}><EnvelopeArt/><span className="shelf-prop-label">편지</span></button>}
        {visibility?.album!==false&&<button className="shelf-prop shelf-album shelf-right" data-shelf-content="album" aria-label={(coverTitle||groupName)+' 사진첩 펼치기'} onClick={e=>pick('album',e.currentTarget)}><AlbumArt groupName={groupName} coverTitle={coverTitle}/><span className="shelf-prop-label">사진첩</span></button>}
        {includeGuest&&<button className="shelf-prop shelf-clipboard" data-shelf-content="guest" aria-label="방명록 펼치기" onClick={e=>pick('guest',e.currentTarget)}><ClipboardArt/><span className="shelf-prop-label">방명록</span></button>}
      </div>
    </div>
  </section>;
}


export function FrontBayFinish(){
  const id=useId().replace(/:/g,'');
  return <div className="front-bay-finish" aria-hidden="true">
    <span className="front-empty-upper"/><span className="front-empty-left"/>
    <svg className="front-middle-bay" viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id+'wall'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#77746a"/><stop offset=".8" stopColor="#a49f91"/><stop offset="1" stopColor="#858174"/></linearGradient>
        <linearGradient id={id+'floor'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#888479"/><stop offset=".24" stopColor="#a9a497"/><stop offset="1" stopColor="#c0baae"/></linearGradient>
        <linearGradient id={id+'edge'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#d6d0c4"/><stop offset="1" stopColor="#969085"/></linearGradient>
      </defs>
      <path d="M0 0H100V96H0Z" fill={'url(#'+id+'wall)'} opacity=".36"/>
      <path d="M7 65H93L99 95H1Z" fill={'url(#'+id+'floor)'} opacity=".94"/>
      <path d="M7 65H93" stroke="#6c695e" strokeWidth=".8" opacity=".65"/>
      <path d="M0 0 7 5V65L1 95 0 95Z" fill="#756f62" opacity=".24"/>
      <path d="M100 0 93 5V65L99 95 100 95Z" fill="#4c493f" opacity=".22"/>
      <path d="M1 95H99V99H1Z" fill={'url(#'+id+'edge)'}/>
      <path d="M1 95H99" stroke="#ded8cd" strokeWidth=".8"/>
    </svg>
  </div>;
}
export function FrontGuestArt(){
  const id=useId().replace(/:/g,'');
  return <svg className="front-guest-art" viewBox="0 0 100 64" preserveAspectRatio="none" aria-hidden="true">
    <defs><filter id={id+'contact'} x="-20%" y="-30%" width="150%" height="170%"><feGaussianBlur stdDeviation="1.45"/></filter></defs>
    <path d="M17 51 87 50 89 54 15 55Z" fill="#302e28" opacity=".47" filter={'url(#'+id+'contact)'}/>
    <path d="M17 50 86 50 87 52 15 53Z" fill="#302e28" opacity=".52"/>
    <path d="M27 13 73 13 87 49 86 51 16 52 15 49Z" fill="#181a19" stroke="#141614" strokeWidth=".8"/>
    <path d="M27 13 73 13 86 48 16 49Z" fill="#292b2a" stroke="#1b1c1b" strokeWidth=".8"/>
    <path d="M30 17 70 17 80 45 22 46Z" fill="#f1eee2" stroke="#bdbab0" strokeWidth=".7"/>
    <path d="M40 15 60 15 62 20 38 20Z" fill="#9e9d98" stroke="#6b6d68" strokeWidth=".7"/>
    <path d="M43 14 57 14 58 17 42 17Z" fill="#d5d3cc"/>
    <path d="M32 26 68 26 M30 31 70 31 M28 36 72 36 M26 41 74 41" stroke="#c7c4b8" strokeWidth=".8"/>
  </svg>;
}

/* A shallow, pulled-out drawer is a separate view from the upper shelf. */
export function DrawerScene({pick,onBack,backRef,showDiary=true}){
  const id=useId().replace(/:/g,'');
  return <section className="shelf-view drawer-view" aria-label="관물대 서랍 안쪽">
    <div className="shelf-navigation"><button className="shelf-back" ref={backRef} onClick={onBack}><span aria-hidden="true">←</span> 정면으로 돌아가기</button><span className="shelf-location">서랍 안쪽</span></div>
    <div className="drawer-frame" role="group" aria-label="꺼낸 철제 서랍">
      <svg className="shelf-metal" viewBox="0 0 720 455" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={id+'floor'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#827c72"/><stop offset=".22" stopColor="#b9b3a9"/><stop offset="1" stopColor="#d8d2c7"/></linearGradient>
          <linearGradient id={id+'side'}><stop stopColor="#a19b90"/><stop offset="1" stopColor="#d3cdc2"/></linearGradient>
          <linearGradient id={id+'far'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#c3bdb1"/><stop offset="1" stopColor="#807a70"/></linearGradient>
        </defs>
        <path d="M70 19H650L711 354H9Z" fill="#a7a196" stroke="#8b857a" strokeWidth="2"/>
        <path d="M70 19H650L620 54H100Z" fill="#d4cec1"/>
        <path d="M100 54H620L633 100H87Z" fill={'url(#'+id+'far)'}/>
        <path d="M87 100H633L682 332H38Z" fill={'url(#'+id+'floor)'}/>
        <path d="M87 100H633" stroke="#777167" opacity=".55" strokeWidth="3"/>
        <path d="M70 19 100 54 87 100 38 332 9 354Z" fill={'url(#'+id+'side)'} stroke="#948e83"/>
        <path d="M650 19 620 54 633 100 682 332 711 354Z" fill="#aea89c" stroke="#918b80"/>
        <path d="M87 100 38 332 53 332 96 110Z M633 100 682 332 668 332 624 110Z" fill="#776f63" opacity=".13"/>
        <path d="M87 100H633L635 110H85Z" fill="#635d52" opacity=".18"/>
        <path d="M87 100 38 332 M633 100 682 332" stroke="#827c71" opacity=".60" strokeWidth="2"/>
        <path d="M70 19H650" stroke="#e4ded2" strokeWidth="3"/>
      </svg>
      {showDiary&&<button className="shelf-prop drawer-notebook" data-shelf-content="diary" aria-label="다이어리 펼치기" onClick={e=>pick('diary',e.currentTarget)}>
        <svg viewBox="0 0 240 152" aria-hidden="true">
          <defs><filter id={id+'shadow'} x="-15%" y="-30%" width="130%" height="160%"><feGaussianBlur stdDeviation="2.7"/></filter></defs>
          <path d="M42 27 193 24 218 124 29 134Z" fill="#4a4439" opacity=".27" filter={'url(#'+id+'shadow)'}/>
          <path d="M26 130 211 126 213 134 27 137Z" fill="#4a4439" opacity=".29" filter={'url(#'+id+'shadow)'}/>
          <path d="M39 29 191 25 214 126 25 134Z" fill="#c9c09c" stroke="#535742" strokeWidth="2"/>
          <path d="M38 24 190 21 213 120 24 128Z" fill="#777f51" stroke="#454e31" strokeWidth="2"/>
          <path d="M38 24 54 24 43 127 24 128Z" fill="#515b39"/>
          <path d="M77 52 162 50 170 86 72 90Z" fill="#e0d8b0" stroke="#b6ab83"/>
          <text x="122" y="73" fontSize="16" textAnchor="middle" fontWeight="700" fill="#39442d">다이어리</text>
        </svg>
        <span className="shelf-prop-label" aria-hidden="true">다이어리</span>
      </button>}
      <svg className="drawer-lip" viewBox="0 0 720 455" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={id+'front'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#cfc9be"/><stop offset="1" stopColor="#999389"/></linearGradient>
          <radialGradient id={id+'knob'} cx=".32" cy=".28"><stop stopColor="#e7dfcf"/><stop offset=".5" stopColor="#a6a092"/><stop offset="1" stopColor="#6b665c"/></radialGradient>
        </defs>
        <path d="M38 332H682L711 354H9Z" fill="#dcd6ca" stroke="#aaa397"/>
        <path d="M9 354H711V443H9Z" fill={'url(#'+id+'front)'} stroke="#827c71" strokeWidth="2"/>
        <path d="M15 359H705" stroke="#ebe5d9" strokeWidth="2"/>
        <circle cx="648" cy="378" r="12" fill={'url(#'+id+'knob)'} stroke="#6d685e" strokeWidth="1.5"/>
      </svg>
      <svg className="drawer-scene-pencil" viewBox="0 0 20 130" aria-hidden="true"><path d="M3 5H17V110L10 127 3 110Z" fill="#c49e57" stroke="#78643e"/><path d="M3 110H17L10 127Z" fill="#e7d0a0"/><path d="M8 122 10 127 12 122Z" fill="#484333"/><path d="M3 5H17V17H3Z" fill="#75574a"/></svg>
    </div>
  </section>;
}


// Reuse the original static demo's simple garment/cap outlines, without
// pretending that they represent verified real uniform designs.
export function MakerFrontDecor({draft}){
  return <div className="maker-front-decor" aria-hidden="true">
    {draft.clothes&&<svg className="maker-clothes-art" viewBox="0 0 120 126">
      <path fill="#666e58" stroke="#29332d" strokeWidth="1.5" d="M40 10l-15 6L4 35l14 25 12-9-2 69h64l-2-69 12 9 14-25-21-19-15-6q-20 12-40 0Z"/>
      <path fill="#dbd3bb" d="M41 13h38L60 52Z"/><path fill="#29333c" d="M57 21h6l2 16-5 13-5-13Z"/>
      <path fill="none" stroke="#c4c0a9" strokeWidth="1.5" d="M41 13L35 38l13-2-5 15 17 14 17-14-5-15 13 2-6-25M60 65v54M35 59h16m18 0h16M35 75h15m20 0h15"/>
      <g fill="#c4c0a9"><circle cx="60" cy="67" r="2.3"/><circle cx="60" cy="78" r="2.3"/><circle cx="60" cy="89" r="2.3"/><circle cx="60" cy="100" r="2.3"/></g>
    </svg>}
    {draft.cap&&<svg className="maker-cap-art" viewBox="0 0 120 61">
      <path fill="#777f68" stroke="#3e483d" strokeWidth="2" d="M13 46C12 14 30 4 58 4c24 0 42 16 44 40l15 6c3 2 0 7-6 8l-43-4-53-4Z"/><path fill="none" stroke="#abb399" d="M59 7c17 8 25 25 25 38M19 44l80 1"/>
    </svg>}
  </div>;
}
export function MakerDoorDecor({draft}){
  return <>
    {(draft.nameplate||draft.nameImage)&&<span className="maker-door-nameplate">{draft.nameImage&&<img src={draft.nameImage} alt=""/>}{draft.nameplate&&<b>{draft.nameplate}</b>}</span>}
    {draft.photoImage&&<img className="maker-door-photo" src={draft.photoImage} alt=""/>}
  </>;
}
