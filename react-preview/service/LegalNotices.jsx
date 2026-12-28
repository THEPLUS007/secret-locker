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

  return <footer id="service-legal-footer" className="service-legal" aria-label="서비스 약관 및 개인정보 안내" tabIndex={-1}>
    <p className="service-legal-notice">은밀한 관물대 · V1 정책 안내</p>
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
      <p><strong>운영자:</strong> 도경호 · 문의: <a href="mailto:dghluck@gmail.com">dghluck@gmail.com</a></p>
      <p><strong>서비스:</strong> secretlocker.kro.kr · 버전 1.0 · 시행일: <time dateTime="2026-12-26">2026년 12월 26일</time></p>
      <h3>1. 서비스의 성격</h3>
      <p>은밀한 관물대는 소중한 기록과 사진을 지정한 사람들과 나누기 위한 무료·비상업적 개인 프로젝트의 베타 서비스입니다. 기능, 제공 기간 또는 데이터의 영구 보관과 복구를 보장하지 않습니다. 이러한 안내는 관련 법령에 따른 운영자의 책임을 배제하거나 제한하려는 뜻이 아닙니다.</p>
      <h3>2. 계정과 공유</h3>
      <p>이용 대상은 만 19세 이상입니다. 현재 별도의 연령 인증 기능은 제공하지 않으므로 이용자는 본인이 연령 기준을 충족하는지 확인해 주세요. 로그인은 Google 계정을 이용합니다. 관물대 주인은 비공개 초안을 저장하고 공유할 내용을 선택하며, 초대받아 승인된 그룹원은 권한이 허용된 콘텐츠만 열람할 수 있습니다.</p>
      <p>공유된 내용을 본 사람은 화면을 촬영하거나 복사할 수 있습니다. 앱에서 권한을 회수하거나 콘텐츠를 삭제해도 이미 만들어진 복사본까지 회수할 수 없습니다.</p>
      <h3>3. 사용자 콘텐츠와 권리</h3>
      <p>콘텐츠의 저작권 등 권리는 사용자 또는 원권리자에게 있습니다. 서비스는 이용자가 요청한 저장·변환·공유·열람에 필요한 범위에서만 콘텐츠를 처리합니다.</p>
      <h3>4. 등록할 수 없는 자료</h3>
      <p>본인이 권리를 보유하거나 공유 허락을 받은 자료만 등록해 주세요. 타인의 사생활을 침해하는 자료, 무단 촬영·복제물, 불법 자료, 군사기밀이나 부대 보안·작전·시설·장비의 민감한 정보, 촬영 또는 공개가 제한된 장소에서 만든 사진과 자료는 등록하지 마세요. 권리 침해나 보안상 우려가 있는 콘텐츠는 운영자에게 신고할 수 있습니다.</p>
      <h3>5. 이용기간·삭제와 문의</h3>
      <p>관물대 주인은 30일·90일·180일·365일 중 이용기간을 설정하고 연장할 수 있습니다. 기본값은 365일입니다. 만료 후 30일은 읽기 전용이며 유예기간이 끝나면 앱 접근이 차단됩니다. 자동 파기는 구현되어 있지 않으므로 운영자가 기간이 지난 대상과 연장 여부를 확인하여 파기합니다. 주인은 관물대 삭제 기능을 이용할 수 있습니다.</p>
      <p>관물대 삭제와 계정 탈퇴는 별개입니다. 현재 계정 탈퇴 기능은 없으며, 계정 삭제 및 개인정보 권리 요청은 문의 이메일을 통해 본인 확인 후 처리합니다. 자세한 내용은 개인정보 처리방침을 확인해 주세요.</p>
      <h3>6. 변경과 종료</h3>
      <p>운영 상황에 따라 기능을 변경하거나 서비스를 종료할 수 있습니다. 변경·종료 예정은 가능한 한 미리 서비스 내 공지로 안내하고, 종료 시에는 가능한 범위에서 권한이 있는 자료를 직접 보존할 시간을 제공합니다. 자동 만료 알림·이메일 발송과 통합 PDF 저장은 현재 제공하지 않습니다. 법령상 별도 동의가 필요한 변경은 해당 절차를 따릅니다.</p>
    </article>

    <article id={documents.privacy.id} className="service-legal-document" hidden={open!=='privacy'}
      role="region" aria-labelledby="service-privacy-title" tabIndex={-1}
      ref={open==='privacy'?content:null}>
      <div className="service-legal-heading">
        <h2 id="service-privacy-title">개인정보 처리방침</h2>
        <button className="maker-secondary" type="button" onClick={close}>닫기</button>
      </div>
      <p><strong>개인정보 처리 책임자:</strong> 도경호 · 문의: <a href="mailto:dghluck@gmail.com">dghluck@gmail.com</a></p>
      <p><strong>서비스:</strong> secretlocker.kro.kr · 버전 1.0 · 시행일: <time dateTime="2026-12-26">2026년 12월 26일</time></p>
      <h3>1. 처리하는 개인정보와 목적</h3>
      <ul>
        <li>계정 인증 및 보안: Google 계정 식별자, 이메일, 인증 과정에서 제공되는 기본 프로필 정보(제공되는 경우 이름·프로필 이미지 등), Supabase 사용자 식별자 및 로그인 세션 정보.</li>
        <li>관물대 제공 및 권한 관리: 관물대 설정, 표시 이름, 초대·가입·승인 상태, 공개 범위, 이용기간·만료 및 유예 시각.</li>
        <li>기록 저장·공유: 이용자가 입력하거나 등록한 편지, 다이어리, 방명록, 사진첩 제목·사진 및 사진틀 이미지. 이미지 변환과 권한별 제공에 사용합니다.</li>
        <li>서비스 안정성과 중복 방지: 요청 식별자, 제출·업로드 제한 및 상태 정보, 접속·보안 로그 등 서비스 운영에 필요한 정보.</li>
      </ul>
      <p>계정 인증, 권한 확인, 저장·공유는 신청한 서비스 제공에 필요한 범위에서 처리하고, 보안·삭제 이행 및 법률 준수에 필요한 정보는 해당 목적에 한해 처리합니다. 선택적으로 입력하는 기록은 등록하지 않아도 됩니다. Google 로그인 권한은 인증을 위한 것이며 Gmail이나 Google Drive의 내용에 접근하는 기능은 제공하지 않습니다.</p>
      <h3>2. 공개 범위</h3>
      <p>관물대 주인과 현재 승인된 그룹원은 각각 권한에 따른 콘텐츠만 열람할 수 있습니다. 개인 편지, 다이어리, 방명록 및 사진의 공개 범위와 승인 상태에 따라 열람 대상이 달라집니다. 권한 회수 후 새 열람은 차단되지만 이미 열람하거나 복사한 자료를 회수할 수는 없습니다. 이용자가 선택한 공유 범위, 법률에 따른 경우 및 아래 서비스 제공에 필요한 처리 외에 개인정보를 판매하거나 광고 목적으로 제공하지 않습니다.</p>
      <h3>3. 처리 위탁 및 국외 처리</h3>
      <ul>
        <li>Google LLC(미국): Google 로그인·인증 정보 처리. 로그인 요청 시 계정 인증에 필요한 정보를 처리하며, Google은 세계 각지의 서버에서 정보를 처리할 수 있다고 안내합니다. Google 개인정보처리방침: <a href="https://policies.google.com/privacy?hl=ko" target="_blank" rel="noreferrer">Google 개인정보처리방침</a>.</li>
        <li>Supabase Pte. Ltd.(싱가포르, 주 처리자) 및 Supabase, Inc.(미국, 지원·운영) — 문의: privacy@supabase.com. 인증, 데이터베이스, 사진 처리를 제공합니다. 운영 프로젝트의 주 데이터베이스와 인증 서비스의 리전은 대한민국 서울(ap-northeast-2)입니다. Edge Functions 실행과 운영 로그·지원 처리에는 국외 인프라가 사용될 수 있고, 공급자는 운영 로그를 EU 데이터센터에 수집·보관한다고 안내합니다. Free 플랜 API·데이터베이스 로그의 보존기간은 공급자 안내 기준 1일입니다. <a href="https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq" target="_blank" rel="noreferrer">데이터 처리 지역 안내</a>.</li>
        <li>Vercel, Inc.(미국, privacy@vercel.com): 웹 프런트엔드의 호스팅과 전송, 서비스 제공·보안에 필요한 접속 정보 처리. 국제 CDN 및 국외 인프라를 이용할 수 있습니다. Hobby 플랜 런타임 로그 보존기간은 공급자 안내 기준 1시간입니다(모든 접속·보안 기록의 보존기간을 의미하지는 않습니다). 사진·편지 등 콘텐츠 저장은 Supabase를 이용하며, Vercel 방문 통계는 V1에서 사용하지 않습니다. <a href="https://vercel.com/legal/privacy-notice" target="_blank" rel="noreferrer">Vercel 개인정보 안내</a>.</li>
      </ul>
      <p>서비스 이용 및 인증·저장·열람 요청 시 암호화된 네트워크 통신을 통해 필요한 정보가 각 제공자에게 전달됩니다. 국외 처리 관련 권리 행사와 거부는 운영자에게 문의할 수 있으며, 인증 또는 서비스 제공에 필요한 처리를 거부하는 경우 해당 기능 이용이 제한될 수 있습니다.</p>
      <h3>4. 보유기간·만료와 파기</h3>
      <ul>
        <li>계정 정보는 서비스 이용관계 종료 또는 삭제 요청의 처리에 필요한 기간까지 보유합니다.</li>
        <li>관물대 및 연결된 콘텐츠의 이용기간은 30일·90일·180일·365일 중 선택합니다(기본 365일). 기간 만료 후 30일은 읽기 전용이고, 연장하지 않으면 유예기간 종료 뒤 앱 접근이 차단됩니다. 운영자가 삭제 대상을 확인해 파기하며 자동 파기 기능은 제공하지 않습니다.</li>
        <li>공유 링크 가입 신청은 승인·거절·취소 또는 자연 만료 시점부터 30일간 보관합니다. 이후 주인 화면에서 확인할 수 없으며 운영자가 파기 대상을 확인해 수동으로 삭제합니다. 신청에 연결된 계정 또는 관물대의 삭제가 완료되면 해당 신청 기록도 함께 삭제됩니다. 이전에 발급된 지정 계정 초대에는 기존 처리 기준이 적용됩니다.</li>
        <li>관물대 주인의 삭제 요청으로 연결 데이터가 삭제되더라도 중복 삭제 확인용 최소 처리 기록(요청 ID, 관물대·소유자 식별자의 해시, 처리 시각)은 별도 보존할 수 있습니다. 보존 기준은 처리 후 365일이며, 기간 종료 후 운영자가 파기합니다.</li>
        <li>다른 이용자와 공유된 자료는 계정이나 멤버십 탈퇴만으로 모두 삭제되지 않을 수 있습니다. 본인의 개인정보 삭제를 요청할 수 있으며, 다른 이용자의 권리와 공개 범위 등을 확인해 처리합니다.</li>
      </ul>
      <p>보유 목적이 달성되거나 기간이 끝난 개인정보는 관련 법령에 따라 별도 보존할 근거가 없는 한 지체 없이 파기합니다. 전자적 정보는 복구·재생이 어렵도록 삭제합니다. 무료 호스팅 환경에서는 자동 일일 백업이나 영구 복구를 보장하지 않습니다. 별도 복제본이 있는 경우 그 보존기간 및 삭제 반영 절차에 따라 처리하며, 백업을 복원할 때 삭제된 정보가 다시 노출되지 않도록 합니다.</p>
      <h3>5. 브라우저 저장과 방문 통계</h3>
      <p>로그인 세션과 초대 신청에 필요한 정보는 브라우저 저장소에 유지될 수 있습니다. 브라우저 전용 예시의 초안은 해당 기기에 저장되며 서버로 자동 전송되지 않습니다. 공용 기기에서는 이용 후 로그아웃하고 브라우저 저장 정보를 삭제할 수 있습니다. V1은 별도 방문 통계를 사용하지 않는 상태로 공개하며, 로그인·OAuth 콜백·초대 링크는 방문 통계 대상으로 사용하지 않습니다.</p>
      <h3>6. 개인정보 권리 요청</h3>
      <p>열람·정정·삭제·처리정지 요청, 동의 철회, 계정 탈퇴, 권리 침해 신고는 <a href="mailto:dghluck@gmail.com">dghluck@gmail.com</a>으로 접수합니다. 운영자는 본인 또는 정당한 대리인 여부를 확인하고 관련 법령의 기한과 절차에 따라 필요한 조치 및 결과를 안내합니다. 비밀번호, 로그인 토큰, 주민등록번호는 이메일에 보내지 마세요. 계정 탈퇴와 특정 관물대 삭제는 처리 범위가 서로 다릅니다.</p>
      <h3>7. 안전성 확보</h3>
      <p>HTTPS 전송, Google·Supabase 인증, 데이터베이스 행 단위 접근 제한과 서버 권한 확인, 요청 출처 제한, 사진 검증, 브라우저 콘텐츠 보안정책을 사용하여 권한 없는 접근과 악성 입력을 제한합니다. 관리자 권한과 비밀값은 서비스 운영에 필요한 범위에서 제한합니다.</p>
      <h3>8. 변경 및 문의</h3>
      <p>개인정보 처리방침을 변경하는 경우 변경 사항과 시행일을 서비스에서 안내합니다. 개인정보 침해 상담·신고는 개인정보침해 신고센터 118(<a href="https://privacy.kisa.or.kr/" target="_blank" rel="noreferrer">privacy.kisa.or.kr</a>)를 이용할 수 있습니다.</p>
    </article>
    {import.meta.env.MODE==='heic-service'&&<p><a href="/heic-source/index.html">오픈소스 라이선스</a></p>}
  </footer>;
}
