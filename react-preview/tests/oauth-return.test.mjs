import {test} from 'node:test';
import assert from 'node:assert/strict';
import {oauthReturnUrl} from '../service/oauth-return.mjs';

test('OAuth return preserves the exact root on HTTPS and loopback HTTP',()=>{
  assert.equal(oauthReturnUrl('https://preview.example.invalid/?locker=test-locker#section'),'https://preview.example.invalid/');
  assert.equal(oauthReturnUrl('http://127.0.0.1:5173/?code=test-code#auth'),'http://127.0.0.1:5173/');
});
test('OAuth return preserves the mounted pathname and strips search and hash',()=>{
  assert.equal(oauthReturnUrl('https://preview.example.invalid/proxy/5187/absproxy/5187/?locker=test-locker&code=test-code#session'),'https://preview.example.invalid/proxy/5187/absproxy/5187/');
  assert.equal(oauthReturnUrl('http://127.0.0.1:5173/nested/app/?locker=test-locker#section'),'http://127.0.0.1:5173/nested/app/');
});
test('OAuth return rejects non-loopback insecure HTTP rather than changing origin',()=>{
  assert.throws(()=>oauthReturnUrl('http://preview.example.invalid/nested/app/'));
});
