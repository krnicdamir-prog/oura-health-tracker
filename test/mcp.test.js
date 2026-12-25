import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleMcp,selectHealth} from '../src/mcp.js';
const origin='https://tracker.test',client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect';
const scope='health:read',resource=origin+'/mcp';
const schema=readFileSync(new URL('../migrations/0001_oura.sql',import.meta.url),'utf8');
function dbAdapter(){
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT, role TEXT); CREATE TABLE auth_attempts(occurred_at INTEGER);");
  db.exec(schema);
  return {db,prepare(sql){let params=[];return{bind(...p){params=p;return this;},
    async first(){return db.prepare(sql).get(...params)},async all(){return {results:db.prepare(sql).all(...params)}},
    async run(){return {meta:db.prepare(sql).run(...params)}}}},
    async batch(statements){db.exec('BEGIN');try{const results=[];for(const stmt of statements)results.push(await stmt.run());db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e}}};
}
test('OAuth rejects unauthorized and other users; issues one-use PKCE code, rotates tokens, revokes access',async t=>{
  const DB=dbAdapter();t.after(()=>DB.db.close());
  DB.db.exec("INSERT INTO users VALUES('owner','owner','admin'),('other','other','member');");
  DB.db.exec("INSERT INTO blood_pressure VALUES ('owner','2026-12-01T08:30',130,80,60),('other','2026-12-01T08:30',180,99,70);");
  const env={APP_ORIGIN:origin,DB,OURA_LIVE:'false'};
  const services={authenticated:async(req)=>req.headers.get('X-Test-User')==='owner'?{id:'owner',role:'admin',session_id:'s1',username:'owner'}:req.headers.get('X-Test-User')==='other'?{id:'other',role:'member',session_id:'s2'}:null,ensureSchema:async()=>{}};
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,client);return Response.json({client_id:client,redirect_uris:[redirect],token_endpoint_auth_methods_supported:['none','private_key_jwt']});
  });
  const call=(path,options={})=>handleMcp(new Request(origin+path,options),env,services);
  const post=(path,form,headers={})=>call(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(form)});
  const rpc=(token,body)=>call('/mcp',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,...body})});
  assert.equal((await rpc(null,{method:'tools/list'})).status,401);
  assert.equal((await call('/.well-known/oauth-protected-resource/mcp')).status,200);
  const verifier='a'.repeat(43),challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
  const query={client_id:client,redirect_uri:redirect,response_type:'code',scope,resource,code_challenge_method:'S256',code_challenge:challenge,state:'test-state'};
  const path='/mcp/oauth/authorize?'+new URLSearchParams(query);
  assert.equal((await call(path,{headers:{'X-Test-User':'other'}})).status,403);
  assert.equal((await call(path)).status,303);
  assert.equal((await call('/mcp/oauth/authorize?'+new URLSearchParams({...query,redirect_uri:'https://evil.invalid'}),{headers:{'X-Test-User':'owner'}})).status,400);
  const consent=await call(path,{headers:{'X-Test-User':'owner'}});
  assert.equal(consent.status,200);assert.equal(consent.headers.get('Referrer-Policy'),'strict-origin');assert.ok(consent.headers.get('Content-Security-Policy').includes(redirect));const nonce=(await consent.text()).match(/name="nonce" value="([a-f0-9]+)"/)[1];
  assert.equal((await post('/mcp/oauth/authorize',{nonce,decision:'allow'},{Origin:'https://evil.invalid','X-Test-User':'owner'})).status,403);
  const allowed=await post('/mcp/oauth/authorize',{nonce,decision:'allow'},{Origin:origin,'X-Test-User':'owner'});
  assert.equal(allowed.status,303);const callback=new URL(allowed.headers.get('Location'));
  assert.equal(callback.origin,'https://chatgpt.com');assert.equal(callback.searchParams.get('iss'),origin);
  const code=callback.searchParams.get('code');
  const exchange={client_id:client,resource,grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:redirect};
  assert.equal((await post('/mcp/oauth/token',{...exchange,resource:'https://wrong.test'})).status,400);
  assert.equal((await post('/mcp/oauth/token',{...exchange,code_verifier:'b'.repeat(43)})).status,400);
  const issued=await post('/mcp/oauth/token',exchange);assert.equal(issued.status,200);
  const grant=await issued.json();
  assert.equal((await post('/mcp/oauth/token',exchange)).status,400);
  const list=await (await rpc(grant.access_token,{method:'tools/list'})).json();assert.equal(list.result.tools.length,2);
  assert.ok(list.result.tools.every(x=>x.annotations.readOnlyHint && !x.annotations.destructiveHint));
  const result=await (await rpc(grant.access_token,{method:'tools/call',params:{name:'get_health_data',arguments:{start_date:'2026-12-01',end_date:'2026-12-01'}}})).json();
  assert.deepEqual(JSON.parse(result.result.content[0].text).pressure,[{measured_at:'2026-12-01T08:30',systolic:130,diastolic:80,pulse:60}]);
  const renewed=await post('/mcp/oauth/token',{client_id:client,resource,grant_type:'refresh_token',refresh_token:grant.refresh_token});assert.equal(renewed.status,200);
  const newGrant=await renewed.json();assert.equal((await rpc(grant.access_token,{method:'tools/list'})).status,401);
  assert.equal((await post('/mcp/oauth/token',{client_id:client,resource,grant_type:'refresh_token',refresh_token:grant.refresh_token})).status,400);
  assert.equal((await post('/mcp/revoke',{}, {Origin:origin,'X-Test-User':'owner'})).status,200);
  assert.equal((await rpc(newGrant.access_token,{method:'tools/list'})).status,401);
  assert.equal(DB.db.prepare('SELECT COUNT(*) AS n FROM blood_pressure').get().n,2);
});
test('date selection rejects invalid ranges and never leaks unselected rows',()=>{
  const snapshot={today:'2026-12-25',days:[{day:'2026-12-25',hrv:24,steps:300},{day:'2026-12-24',hrv:23,steps:400}],pressure:[],extraDefinitions:[]};
  assert.equal(selectHealth(snapshot,{start_date:'2026-01-01'}),null);
  assert.equal(selectHealth(snapshot,{start_date:'2026-02-30'}),null);
  assert.equal(selectHealth(snapshot,{fields:['user_id']}),null);
  assert.deepEqual(selectHealth(snapshot,{start_date:'2026-12-25',fields:['hrv']}).days,[{day:'2026-12-25',hrv:24}]);
});


test('Codex native OAuth permits only verified loopback callback, binds exact port and client, and requires owner consent',async t=>{
  const DB=dbAdapter();t.after(()=>DB.db.close());
  DB.db.exec("INSERT INTO users VALUES('owner','owner','admin'),('other','other','member');");
  const nativeClient='https://chatgpt.com/oauth/codex/client.json',local='http://127.0.0.1:49153/callback';
  const env={APP_ORIGIN:origin,DB,OURA_LIVE:'false'};
  const services={authenticated:async req=>req.headers.get('X-Test-User')==='owner'?{id:'owner',role:'admin',session_id:'s1',username:'owner'}:null,ensureSchema:async()=>{}};
  t.mock.method(globalThis,'fetch',async url=>{
    throw new Error('No external network is available for pre-registered Codex client');
  });
  const call=(path,options={})=>handleMcp(new Request(origin+path,options),env,services);
  const post=(path,form,headers={})=>call(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(form)});
  const owner={'X-Test-User':'owner',Origin:origin};
  const verifier='d'.repeat(43),challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
  const query={client_id:nativeClient,redirect_uri:local,response_type:'code',scope,resource,code_challenge_method:'S256',code_challenge:challenge,state:'native-test'};
  const authorize=(q,headers={})=>call('/mcp/oauth/authorize?'+new URLSearchParams(q),{headers});
  for(const uri of ['https://example.test/callback','http://127.0.0.1.evil.test:49153/callback','http://127.0.0.1:49153/other','http://127.0.0.1:49153/callback?x=1',redirect,'http://127.0.0.1:80/callback'])assert.equal((await authorize({...query,redirect_uri:uri},owner)).status,400);
  assert.equal((await authorize({...query,client_id:client},owner)).status,400);
  assert.equal((await authorize(query)).status,303);
  const consent=await authorize(query,owner);assert.equal(consent.status,200);assert.equal(consent.headers.get('Referrer-Policy'),'strict-origin');assert.ok(consent.headers.get('Content-Security-Policy').includes("form-action 'self' "+local));
  const nonce=(await consent.text()).match(/name="nonce" value="([a-f0-9]+)"/)[1];
  assert.equal((await post('/mcp/oauth/authorize',{nonce,decision:'allow'},{...owner,Origin:'null'})).status,403);
  const allowed=await post('/mcp/oauth/authorize',{nonce,decision:'allow'},owner);assert.equal(allowed.status,303);
  const cb=new URL(allowed.headers.get('Location'));assert.equal(cb.origin,'http://127.0.0.1:49153');assert.equal(cb.pathname,'/callback');assert.equal(cb.searchParams.get('iss'),origin);
  const exchange={client_id:nativeClient,resource,grant_type:'authorization_code',code:cb.searchParams.get('code'),code_verifier:verifier,redirect_uri:local};
  assert.equal((await post('/mcp/oauth/token',{...exchange,redirect_uri:'http://127.0.0.1:49154/callback'})).status,400);
  assert.equal((await post('/mcp/oauth/token',{...exchange,client_id:client,redirect_uri:redirect})).status,400);
  assert.equal((await post('/mcp/oauth/token',{...exchange,resource:'https://wrong.test'})).status,400);
  const issued=await post('/mcp/oauth/token',exchange);assert.equal(issued.status,200);const grant=await issued.json();
  assert.equal((await post('/mcp/oauth/token',exchange)).status,400);
  const read=async token=>call('/mcp',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
  assert.equal((await read(grant.access_token)).status,200);
  const refresh={resource,grant_type:'refresh_token',refresh_token:grant.refresh_token};
  assert.equal((await post('/mcp/oauth/token',{...refresh,client_id:client})).status,400);
  const renewed=await post('/mcp/oauth/token',{...refresh,client_id:nativeClient});assert.equal(renewed.status,200);const newGrant=await renewed.json();
  assert.equal((await read(grant.access_token)).status,401);assert.equal((await read(newGrant.access_token)).status,200);
  assert.equal((await post('/mcp/revoke',{},owner)).status,200);assert.equal((await read(newGrant.access_token)).status,401);
});
