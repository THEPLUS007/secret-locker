import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
const base=new URL('../',import.meta.url);
async function bundle(dir){
  const assets=new URL(`${dir}/assets/`,base);
  const files=(await readdir(assets)).filter(f=>/\.(js|css)$/.test(f));
  assert.ok(files.some(f=>f.endsWith('.js')),`build ${dir} first`);
  return (await Promise.all(files.map(f=>readFile(new URL(f,assets),'utf8')))).join('\n');
}
test('Vercel service bundle excludes local login and account/group switches',async()=>{
  const prod=await bundle('dist'),lab=await bundle('dist-lab');
  for(const marker of ['/api/session','/api/status','X-Locker-Account','가상 계정','가상 그룹 설정','DB 관물대 · 가상 그룹','group-lab']){
    assert.ok(!prod.includes(marker),`service leaked ${marker}`);
    assert.ok(lab.includes(marker),`local lab missing ${marker}`);
  }
  const config=JSON.parse(await readFile(new URL('vercel.json',base),'utf8'));
  assert.equal(config.framework,'vite');assert.equal(config.outputDirectory,'dist');assert.equal(config.buildCommand,'npm run build');
  assert.ok(prod.includes('Google 로그인 및 서버 저장 준비 중'));
});

test('service fixture is absent from both normal and SQLite lab bundles',async()=>{
  const prod=await bundle('dist'),lab=await bundle('dist-lab'),fixture=await bundle('dist-service-test');
  for(const marker of ['__LOCKER_SERVICE_FIXTURE__','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001']){
    assert.ok(!prod.includes(marker));assert.ok(!lab.includes(marker));assert.ok(fixture.includes(marker));
  }
});

test('real SDK test build has PKCE but no fixture; unconfigured service has no test configuration',async()=>{
  const prod=await bundle('dist'),lab=await bundle('dist-lab'),fixture=await bundle('dist-service-test'),sdk=await bundle('dist-sdk-test');
  for(const marker of ['https://example.invalid','sb_publishable_synthetic_no_network','grant_type=pkce']){
    assert.ok(!prod.includes(marker),`unconfigured service leaked ${marker}`);
    assert.ok(!lab.includes(marker));assert.ok(!fixture.includes(marker));assert.ok(sdk.includes(marker));
  }
  assert.ok(!sdk.includes('__LOCKER_SERVICE_FIXTURE__'));assert.ok(sdk.includes('signInWithOAuth'));
  const pkg=JSON.parse(await readFile(new URL('package.json',base),'utf8'));
  const lock=JSON.parse(await readFile(new URL('package-lock.json',base),'utf8'));
  assert.equal(pkg.dependencies['@supabase/supabase-js'],'2.120.0');
  assert.equal(lock.packages['node_modules/@supabase/supabase-js'].version,'2.120.0');
});
