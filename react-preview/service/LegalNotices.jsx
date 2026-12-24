import React,{useEffect,useRef,useState} from 'react';

const documents={
  terms:{id:'service-terms',title:'이용약관'},
  privacy:{id:'service-privacy',title:'개인정보 처리방침'},
};

export default function LegalNotices(){
  const [open,setOpen]=useState(null);
  const trigger=useRef(null);
  const content=useRef(null);

  useEffect(()=>{
    if(open)content.current?.focus();
  },[open]);

  function show(document,event){
    event.preventDefault();
    trigger.current=event.currentTarget;
    setOpen(document);
  }

  function close(){
    setOpen(null);
    requestAnimationFrame(()=>trigger.current?.focus());
  }

  return <section className="service-legal" aria-label="서비스 약관 및 개인정보 안내">
    <p className="service-legal-notice">검토용 초안입니다. 운영 정보 확인과 최종 검토가 끝나기 전까지 정식 정책으로 사용하지 않습니다.</p>
    <nav aria-label="법률 문서">
      {Object.entries(documents).map(([key,document])=><a key={key} href={`#${document.id}`}
        aria-controls={document.id} aria-expanded={open===key}
        onClick={event=>show(key,event)}>{document.title}</a>)}
    </nav>

    <article id={documents.terms.id} className="service-legal-document" hidden={open!=='terms'}
      role="region" aria-labelledby="service-terms-title" tabIndex={-1}
      ref={open==='terms'?content:null}>
      <div className="service-legal-heading">
        <h2 id="service-terms-title">이용약관</h2>
        <button className="maker-secondary" type="button" onClick={close}>닫기</button>
      </div>
      <p><strong>문서 상태:</strong> 검토용 초안 · 운영자 표시명: theplus · 문의처: dghluck@gmail.com · 시행일과 주소는 실제 V1 공개 시 확정해야 합니다.</p>
      <h3>1. 서비스의 성격</h3>
      <p>이 서비스는 전출 전 남긴 기록과 사진을 지정한 사람들과 나누기 위한 비상업적 개인 프로젝트의 베타입니다. 기능, 제공 기간 또는 데이터의 영구 보관을 보장하지 않습니다. 서비스가 중단되거나 종료될 수 있으며, 복구 가능성도 보장하지 않습니다. 이러한 비보장 문구는 관련 법령에 따른 운영자의 책임을 배제하거나 제한하려는 뜻이 아닙니다.</p>
      <h3>2. 계정과 공유</h3>
      <p>로그인은 Google 계정을 이용합니다. 관물대 주인은 비공개 초안을 저장하고 공유할 내용을 선택합니다. 초대받아 승인된 그룹원은 권한이 허용된 공유본과 콘텐츠만 볼 수 있습니다. 콘텐츠별 공개 범위와 화면의 안내를 확인한 뒤 저장하거나 공유해 주세요.</p>
      <p>초기 이용 대상을 만 19세 이상으로 하는 안을 제안했으나 아직 확정되거나 연령 확인·제한 기능으로 구현되지 않았습니다. 실제 적용 여부와 절차는 정식 공개 전에 확정해 알려야 합니다.</p>
      <p>공유된 내용을 본 사람은 화면을 촬영하거나 별도로 복사할 수 있습니다. 앱에서 권한을 회수하거나 콘텐츠를 삭제하더라도 이미 만들어진 복사본까지 회수할 수는 없습니다.</p>
      <h3>3. 사용자 콘텐츠와 권리</h3>
      <p>사용자 콘텐츠의 저작권 등 권리는 사용자 또는 원권리자에게 유지됩니다. 서비스는 요청된 콘텐츠를 저장·변환하고, 설정된 권한에 따라 공유 및 열람을 제공하는 데 필요한 범위에서만 처리합니다. 이 처리는 콘텐츠의 권리를 서비스로 이전하거나 다른 목적의 이용을 허락하는 것이 아닙니다.</p>
      <h3>4. 등록할 수 없는 자료</h3>
      <p>본인이 권리를 보유하거나 공유 허락을 받은 내용만 등록해 주세요. 타인의 사생활을 침해하는 자료, 무단 촬영·복제물, 불법 자료, 군사기밀이나 부대 보안·작전·시설·장비의 민감한 정보가 담긴 문서와 사진, 촬영 또는 공개가 제한된 장소에서 만든 사진과 자료는 등록하지 마세요. 다른 사람의 권리 침해나 보안상 우려가 있는 자료는 공개하지 말고 운영자에게 신고해 주세요.</p>
      <h3>5. 삭제와 문의</h3>
      <p>문의처는 dghluck@gmail.com(운영자 표시명: theplus)입니다. 계정 탈퇴, 특정 관물대 삭제, 개인정보 삭제 요청은 서로 다른 요청입니다. 본인 확인, 각 요청의 처리 범위·절차·기한과 백업에서 제거되는 시점은 아직 확정되지 않았으며, 정식 공개 전에 운영자가 실제 처리 방법과 함께 확정해야 합니다.</p>
      <h3>6. 변경과 종료</h3>
      <p>서비스나 약관을 변경하거나 베타를 종료할 수 있습니다. 시행일, 변경 공지 방법 및 동의가 필요한 변경의 재동의 절차는 운영 정책 확정 후 이 문서에 반영해야 합니다.</p>
    </article>

    <article id={documents.privacy.id} className="service-legal-document" hidden={open!=='privacy'}
      role="region" aria-labelledby="service-privacy-title" tabIndex={-1}
      ref={open==='privacy'?content:null}>
      <div className="service-legal-heading">
        <h2 id="service-privacy-title">개인정보 처리방침</h2>
        <button className="maker-secondary" type="button" onClick={close}>닫기</button>
      </div>
      <p><strong>문서 상태:</strong> 검토용 초안 · 운영자 표시명: theplus · 문의처: dghluck@gmail.com · 처리자·처리 지역·보유기간은 확인이 필요하며, 시행일과 주소는 실제 V1 공개 시 확정해야 합니다.</p>
      <h3>1. 처리할 수 있는 정보와 목적</h3>
      <ul>
        <li>Google 로그인과 Supabase Auth가 계정을 확인하는 데 필요한 정보. 서비스의 권한 판단에는 계정 식별자와 관물대별 멤버십을 사용합니다. 실제 인증 제공자가 반환·보관하는 필드의 범위는 운영 설정에서 확인해야 합니다.</li>
        <li>사용자가 입력하는 표시 이름, 초대·가입 상태, 관물대 설정과 공유 여부. 계정과 멤버의 권한을 확인하고 요청한 화면을 제공하는 데 사용합니다.</li>
        <li>사용자가 저장하는 편지, 다이어리, 방명록, 사진첩 제목·사진, 문 사진 및 그 공개·승인 상태. 사용자가 선택한 대상에게 콘텐츠를 저장하고 보여주는 데 사용합니다.</li>
        <li>요청·제출 중복 방지와 업로드 빈도 제한을 위한 식별자와 상태 정보. 공급자 및 호스팅 환경에서 처리되는 접속·보안 로그의 항목과 보유기간은 별도로 확인해야 합니다.</li>
      </ul>
      <h3>2. 공개 범위와 제공</h3>
      <p>관물대 주인과 현재 승인된 그룹원은 각각 서버가 허용한 범위의 콘텐츠를 볼 수 있습니다. 그룹 공유, 개인 편지, 방명록 공개 범위와 사진 승인 상태에 따라 열람 대상이 달라집니다. 앱은 권한이 바뀐 뒤 새 요청을 거부하도록 설계되어 있으나 이미 열람하거나 복사한 자료를 회수할 수는 없습니다.</p>
      <h3>3. 처리 서비스와 국외 이전</h3>
      <p>Google 로그인, Supabase 인증·데이터베이스·Edge Functions, Vercel 호스팅을 사용합니다. 각 제공자의 실제 계약상 역할, 처리 지역, 국외 이전 대상·국가·방법·시점 및 관련 보유기간은 현재 확인 목록에 있으며, 운영 설정과 계약을 확인한 뒤 구체적으로 고지해야 합니다.</p>
      <h3>4. 보유와 삭제</h3>
      <p>서비스 콘텐츠의 자동 만료 기간과 백업 보존·삭제 시점은 확정되지 않았습니다. 서비스 중단이나 삭제 요청의 처리 범위·절차도 운영자가 확정해야 합니다. 데이터가 영구 보관되거나 삭제 즉시 모든 백업에서 제거된다고 약속하지 않습니다.</p>
      <h3>5. 브라우저 저장</h3>
      <p>로그인 세션은 브라우저에 유지될 수 있고, 초대 링크 처리를 위해 초대 토큰을 같은 탭의 임시 저장소에 보관할 수 있습니다. 브라우저 전용 예시의 초안은 해당 기기의 브라우저에 저장되며 서비스 계정으로 자동 전송되지 않습니다. 공용 기기에서는 사용 후 로그아웃하고 브라우저 저장 내용을 확인해 주세요.</p>
      <h3>6. 권리 요청과 문의</h3>
      <p>문의처는 dghluck@gmail.com(운영자 표시명: theplus)입니다. 계정 탈퇴, 특정 관물대 삭제, 개인정보 삭제는 서로 다른 요청이며, 열람·정정·처리정지 요청 및 개인정보 침해 신고도 이 연락처로 문의할 수 있습니다. 본인 확인, 각 요청의 처리 범위·절차·기한은 아직 확정되지 않았으므로 공개 전에 확인해야 합니다.</p>
      <h3>7. 처리의 법적 근거와 안전성 확보</h3>
      <p>개인정보 처리 목적별 법적 근거, 처리정지 요청의 실제 절차, 현재 시행 중인 기술적·관리적·물리적 안전성 확보 조치는 운영 환경과 적용 법령을 확인한 뒤 구체적으로 확정해 이 문서에 반영해야 합니다.</p>
    </article>
  </section>;
}
