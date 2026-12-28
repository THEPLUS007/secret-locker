import {defineConfig,loadEnv} from 'vite';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {readFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
const path=p=>fileURLToPath(new URL(p,import.meta.url));
function browserPolicy(project,privateHeic){
  const connect=project?` ${project.origin} wss://${project.host}`:'';
  return {
    name:'locker-browser-policy',
    apply:'build',
    transformIndexHtml:{
      order:'post',
      handler:()=>[{
        tag:'meta',
        attrs:{'http-equiv':'Content-Security-Policy',content:[
          "default-src 'none'","base-uri 'none'","object-src 'none'",
          ...(privateHeic?["worker-src 'self'"]:[]),
          "script-src 'self'","style-src 'self'","img-src 'self' blob: data:",
          `connect-src 'self'${connect}`,"form-action 'self'","frame-src 'none'",
        ].join('; ')},
        injectTo:'head-prepend',
      }],
    },
  };
}
function requireHeicReleaseInputs(stage){
  if(!stage)throw new Error('HEIC 서비스 빌드는 검증된 비공개 패키징 경로가 필요합니다.');
  const pins={
    'decoder.mjs':'04b1780ef7eabd61219dd1f4b158fcca345f1e88c1f23b094e23b438be95c3e2',
    'decoder.wasm':'b1bff24243608b0fc53c0095c376f04091b874fd0ec54b9811f43d62c41e1f13',
  };
  for(const [name,hash] of Object.entries(pins)){
    if(createHash('sha256').update(readFileSync(resolve(stage,name))).digest('hex')!==hash)
      throw new Error('HEIC V3 해시가 일치하지 않습니다.');
  }
  for(const name of ['NOTICE.txt','SOURCE-AND-RELINK.md','corresponding-source.tar.gz',
    'MIT-converter.txt','libheif-COPYING.txt','libde265-COPYING.txt']){
    const info=statSync(resolve(stage,name));
    if(!info.isFile()||info.size===0)throw new Error('HEIC 대응 소스 또는 고지가 없습니다.');
  }
}

export default defineConfig(({mode,command})=>{
  const privateHeic=mode==='heic-private',serviceHeic=mode==='heic-service';
  if(serviceHeic){
    if(command!=='build')throw new Error('HEIC 서비스 후보는 빌드 전용입니다.');
    requireHeicReleaseInputs(process.env.LOCKER_HEIC_STAGE);
  }
  const validation=mode==='heic-service-validation';
  if(validation&&command!=='build')throw new Error('HEIC 로컬 검증 모드는 빌드 전용입니다.');
  const lab=mode==='local-lab',test=mode==='service-test'||privateHeic,sdkTest=mode==='sdk-test'||validation;
  const usePolicy=test||sdkTest||serviceHeic||process.env.LOCKER_CSP==='1';
  let project,provider='./service/provider-unconfigured.js';
  if(test)provider='./tests/provider-fixture.js';
  else if(!lab){
    const env=loadEnv(mode,process.cwd(),'VITE_');
    const url=env.VITE_SUPABASE_URL,key=env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if(sdkTest&&(url!=='https://example.invalid'||key!=='sb_publishable_synthetic_no_network'))throw new Error('SDK 로컬 검증에는 예약된 합성 URL/공개값만 허용합니다.');
    if(url||key){
      let parsed;try{parsed=new URL(url)}catch{throw new Error('Supabase 프로젝트 HTTPS URL을 확인하세요.');}
      if(parsed.protocol!=='https:'||(!parsed.hostname.endsWith('.supabase.co')&&!(sdkTest&&parsed.hostname==='example.invalid'))||parsed.username||parsed.password||parsed.port||parsed.pathname!=='/'||parsed.search||parsed.hash||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key||''))throw new Error('Supabase 프로젝트 URL과 공개 publishable 키만 설정하세요.');
      try{require.resolve('@supabase/supabase-js')}catch{throw new Error('실제 Auth 빌드에는 공식 @supabase/supabase-js v2 설치가 필요합니다.');}
      project=parsed;
      provider='./service/provider-supabase.js';
    }
  }
  if(command==='build'&&usePolicy&&!test&&!project)throw new Error('브라우저 정책을 적용할 Supabase 프로젝트를 설정하세요.');
  return {plugins:usePolicy?[browserPolicy(project,privateHeic||serviceHeic||validation)]:[],resolve:{alias:{'@locker-shell':path(lab?'./GroupLab.jsx':'./ServiceShell.jsx'),'@locker-service-provider':path(provider)}},define:{__LOCKER_LOCAL_LAB__:JSON.stringify(lab)},build:{outDir:serviceHeic?'dist-heic-service':privateHeic?'dist-heic-private':lab?'dist-lab':test?'dist-service-test':sdkTest?'dist-sdk-test':'dist',emptyOutDir:true}};
});
