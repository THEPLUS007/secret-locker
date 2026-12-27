import React,{useEffect,useRef,useState} from 'react';
import {client} from '@locker-service-provider';
import ServiceWorkspace from './service/ServiceWorkspace';
import {isId} from './service/rpc.mjs';
import {oauthReturnUrl} from './service/oauth-return.mjs';
import {captureInvite,forgetInvite} from './service/invite-link.mjs';
import LegalNotices from './service/LegalNotices';
import PublicEntryAnalytics from './service/PublicEntryAnalytics';
import {isPublicEntryUrl} from './service/analytics-policy.mjs';
import './service/service.css';
import './service/records.css';

function ServiceMasthead({children}) {
  return <header className="records-masthead">
    <div className="service-session">
      <div className="records-brand"><span aria-hidden="true" className="records-mark"/><span>은밀한 관물대<small lang="en">Secret Locker</small></span></div>
      {children}
    </div>
  </header>;
}

function inviteStorage(){try{return window.sessionStorage}catch{return null}}
function capture(){return captureInvite(location.href,inviteStorage(),url=>history.replaceState(history.state,'',url));}
export default function ServiceShell({Locker}){
  const [auth,setAuth]=useState({phase:client?'loading':'unconfigured',id:null});
  const [legacy,setLegacy]=useState(false);
  const [publicEntryAtLoad]=useState(()=>isPublicEntryUrl(window.__LOCKER_INITIAL_ENTRY_URL__??location.href));
  const [inviteToken,setInviteToken]=useState(()=>client?capture():null);
  const currentId=useRef(null);
  function clearInvite(){forgetInvite(inviteStorage());setInviteToken(null)}
  useEffect(()=>{if(!client)return;const receive=()=>{if(location.hash.startsWith('#invite='))setInviteToken(capture())};window.addEventListener('hashchange',receive);return()=>window.removeEventListener('hashchange',receive)},[]);
  const locked=useRef(false),sessionEpoch=useRef(0),mounted=useRef(true);
  useEffect(()=>{
    if(!client)return;mounted.current=true;let disposed=false,events=0;
    function apply(session){if(disposed||locked.current)return;const id=session?.user?.is_anonymous===true?null:session?.user?.id;if(currentId.current&&currentId.current!==id)clearInvite();currentId.current=isId(id)?id:null;setLegacy(false);setAuth(old=>{const next=isId(id)?id:null;return old.phase===(next?'ready':'signed-out')&&old.id===next?old:{phase:next?'ready':'signed-out',id:next,epoch:++sessionEpoch.current}})}
    const {data:{subscription}}=client.auth.onAuthStateChange((event,session)=>{
      events++;if(event==='SIGNED_OUT'){locked.current=false;apply(null);return}apply(session);
    });
    const started=events;
    client.auth.getSession().then(({data,error})=>{if(disposed||events!==started)return;if(error)setAuth({phase:'auth-error',id:null});else apply(data.session)}).catch(()=>{if(!disposed&&events===started)setAuth({phase:'auth-error',id:null})});
    return()=>{disposed=true;mounted.current=false;subscription.unsubscribe()};
  },[]);
  async function login(){if(!client||locked.current)return;setLegacy(false);setAuth({phase:'redirecting',id:null});try{const {error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:oauthReturnUrl(location.href)}});if(error)throw error;}catch{if(mounted.current)setAuth({phase:'auth-error',id:null})}}
  async function logout(){if(!client)return;locked.current=true;clearInvite();setLegacy(false);setAuth({phase:'signing-out',id:null});try{const {error}=await client.auth.signOut({scope:'local'});if(error)throw error;locked.current=false;if(mounted.current)setAuth({phase:'signed-out',id:null});}catch{if(mounted.current)setAuth({phase:'logout-error',id:null})}}
  function invalidate(){locked.current=true;clearInvite();setAuth({phase:'logout-error',id:null});}
  function viewPolicy(event){const footer=document.getElementById('service-legal-footer');if(!footer)return;event.preventDefault();footer.focus({preventScroll:true});footer.scrollIntoView({block:'start'});}
  if(auth.phase==='ready')return <><ServiceMasthead><button className="maker-secondary" onClick={logout}>로그아웃</button></ServiceMasthead><ServiceWorkspace key={`${auth.id}-${auth.epoch}`} client={client} Locker={Locker} accountId={auth.id} inviteToken={inviteToken} onInviteConsumed={clearInvite} onSessionLost={invalidate}/><LegalNotices/></>;
  const waiting=['loading','redirecting','signing-out'].includes(auth.phase);
  const canLocal=auth.phase==='unconfigured'||auth.phase==='signed-out';
  const analyticsEnabled=import.meta.env.VITE_VERCEL_ANALYTICS_ENABLED==='true';
  const analyticsEligible=publicEntryAtLoad&&!inviteToken&&['unconfigured','signed-out'].includes(auth.phase);
  const message={unconfigured:'Google 로그인 및 서버 저장 준비 중 · 연결 설정이 아직 없습니다.',loading:'로그인 상태 확인 중…',redirecting:'Google 로그인으로 이동 중…','signed-out':'Google 계정으로 입장해 주세요.', 'auth-error':'로그인 상태를 확인할 수 없습니다. 다시 시도해 주세요.', 'signing-out':'로그아웃 중…','logout-error':'세션을 확인할 수 없습니다. 안전을 위해 관물대를 닫았습니다.'}[auth.phase];
  return <><ServiceMasthead/><PublicEntryAnalytics enabled={analyticsEnabled} eligible={analyticsEligible}/><section className="service-panel" aria-labelledby="serviceTitle"><h2 id="serviceTitle">은밀한 관물대</h2><p role="status">{message}</p>{inviteToken&&<p>Google로 로그인한 뒤 표시 이름을 입력해 가입을 신청해 주세요.</p>}
    {client&&!waiting&&auth.phase!=='logout-error'&&<><p className="service-login-policy-hint">만 19세 이상 이용 가능합니다. 로그인 전 <a href="#service-legal-footer" onClick={viewPolicy}>정책 안내 보기</a>를 확인해 주세요.</p><button className="maker-primary" onClick={login}>Google로 로그인</button></>}
    {auth.phase==='logout-error'&&<button className="maker-secondary" onClick={logout}>로그아웃 다시 시도</button>}
    {canLocal&&<button className="maker-secondary" onClick={()=>setLegacy(v=>!v)}>{legacy?'브라우저 전용 예시 닫기':'브라우저 전용 예시 열기'}</button>}
    {legacy&&canLocal&&<p className="maker-local-note">브라우저 전용 초안입니다. 서버 계정·DB와 연결되지 않으며 자동 이전하지 않습니다.</p>}
  </section>{canLocal&&<Locker key={legacy?'local-draft-explicit':'public-sample'} serviceDemo={!legacy}/>}<LegalNotices/></>;
}
