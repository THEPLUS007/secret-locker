import {defineConfig,loadEnv} from 'vite';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const path=p=>fileURLToPath(new URL(p,import.meta.url));
function browserPolicy(project){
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
          "script-src 'self'","style-src 'self'","img-src 'self' blob: data:",
          `connect-src 'self'${connect}`,"form-action 'self'","frame-src 'none'",
        ].join('; ')},
        injectTo:'head-prepend',
      }],
    },
  };
}
export default defineConfig(({mode,command})=>{
  const lab=mode==='local-lab',test=mode==='service-test',sdkTest=mode==='sdk-test';
  const usePolicy=test||sdkTest||process.env.LOCKER_CSP==='1';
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
  return {plugins:usePolicy?[browserPolicy(project)]:[],resolve:{alias:{'@locker-shell':path(lab?'./GroupLab.jsx':'./ServiceShell.jsx'),'@locker-service-provider':path(provider)}},define:{__LOCKER_LOCAL_LAB__:JSON.stringify(lab)},build:{outDir:lab?'dist-lab':test?'dist-service-test':sdkTest?'dist-sdk-test':'dist',emptyOutDir:true}};
});
