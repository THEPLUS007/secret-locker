import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isPublicEntryUrl,sanitizePublicEntryEvent} from '../service/analytics-policy.mjs';

const origin='https://locker.example';
const pageview=url=>({type:'pageview',url});
const safe=(event,options={})=>sanitizePublicEntryEvent(event,{
  eligible:true,
  currentUrl:`${origin}/`,
  referrer:'',
  ...options,
});

test('only a clean public root pageview is reduced to the origin root',()=>{
  assert.equal(isPublicEntryUrl(`${origin}/`),true);
  assert.deepEqual(safe(pageview(`${origin}/`)),{type:'pageview',url:`${origin}/`});
  assert.deepEqual(safe({...pageview(`${origin}/`),payload:{secret:'ignored'}}),
    {type:'pageview',url:`${origin}/`});
});

test('query, fragments, non-root paths, and non-pageview events are rejected',()=>{
  for(const url of [
    `${origin}/?code=synthetic`,
    `${origin}/#invite=synthetic`,
    `${origin}/locker/synthetic-id`,
    `${origin}/?locker=synthetic-id#content`,
  ]) {
    assert.equal(isPublicEntryUrl(url),false);
    assert.equal(safe(pageview(url)),null);
  }
  assert.equal(safe({type:'event',url:`${origin}/`}),null);
  assert.equal(safe(pageview('https://other.example/')),null);
});

test('only unauthenticated, non-invite entries with no external referrer qualify',()=>{
  assert.equal(safe(pageview(`${origin}/`),{eligible:false}),null);
  assert.equal(safe(pageview(`${origin}/`),{
    referrer:'https://search.example/?private=synthetic',
  }),null);
  assert.deepEqual(safe(pageview(`${origin}/`),{
    referrer:`${origin}/locker/synthetic-id?token=synthetic`,
  }),{type:'pageview',url:`${origin}/`});
});
