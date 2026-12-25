import {healthSnapshot} from './oura.js';

const CLIENT='https://chatgpt.com/oauth/client.json';
const NATIVE_CLIENT='https://chatgpt.com/oauth/codex/client.json';
const CALLBACK='https://chatgpt.com/connector_platform_oauth_redirect';
const SCOPE='health:read';
const CLOCK=()=>Math.floor(Date.now()/1000);
const bytes=new TextEncoder();
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
const hex=/^[a-f0-9]{64}$/;
const pkce=/^[A-Za-z0-9._~-]{43,128}$/;
const challenge=/^[A-Za-z0-9_-]{43}$/;
const day=/^\d{4}-\d{2}-\d{2}$/;
const sha=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.encode(s)));
const hash=async s=>Array.from(await sha(s),v=>v.toString(16).padStart(2,'0')).join('');
const pkceHash=async s=>btoa(String.fromCharCode(...await sha(s))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'Cache-Control':'no-store, private','Pragma':'no-cache','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
const json=(body,status=200,more={})=>new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...more}});
const html=(body,status=200,extraHeaders={})=>new Response('<!doctype html><html lang="hr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Oura Health Tracker · ChatGPT</title><style>body{font:16px system-ui;background:#f5f7fa;color:#172739;padding:36px 20px}main{max-width:500px;background:white;border:1px solid #dfe5ec;border-radius:16px;margin:auto;padding:28px}h1{font-size:23px}p,li{line-height:1.55}button{font:inherit;background:#215bd8;color:white;border:0;border-radius:9px;padding:12px 16px;cursor:pointer;margin:8px 8px 0 0}.secondary{background:#556778}small{color:#516174}a{color:#215bd8}</style></head><body><main>'+body+'</main></body></html>',{status,headers:{...headers,'Content-Type':'text/html; charset=utf-8',...extraHeaders}});
const redirect=url=>new Response(null,{status:303,headers:{...headers,Location:url}});
const err=(code,status=400)=>json({error:code},status);
const resource=env=>env.APP_ORIGIN+'/mcp';
const metadata=env=>env.APP_ORIGIN+'/.well-known/oauth-protected-resource/mcp';
const originOk=(request,env)=>request.headers.get('Origin')===env.APP_ORIGIN;
const authError=env=>json({error:'invalid_token'},401,{'WWW-Authenticate':'Bearer resource_metadata="'+metadata(env)+'", scope="'+SCOPE+'"'});
const formOk=p=>p&&[CLIENT,NATIVE_CLIENT].includes(p.get('client_id'));
const native=p=>p.get('client_id')===NATIVE_CLIENT;
const validRedirect=(client,uri)=>{
  if(client===CLIENT)return uri===CALLBACK;
  if(client!==NATIVE_CLIENT||typeof uri!=='string')return false;
  // RFC 8252: native apps bind an ephemeral port on the literal loopback address.
  const match=uri.match(/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/callback$/);
  return !!match&&Number(match[1])>=1024&&Number(match[1])<=65535;
};
const canonicalDay=s=>typeof s==='string'&&day.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const shift=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);

async function limitedBody(req,limit=16384) {
  const reader=req.body?.getReader();
  if(!reader)return null;
  let size=0,raw='';const decoder=new TextDecoder();
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();return null;}raw+=decoder.decode(value,{stream:true});}
  return raw+decoder.decode();
}
async function readForm(req) {
  if(!(req.headers.get('Content-Type')||'').startsWith('application/x-www-form-urlencoded'))return null;
  const raw=await limitedBody(req,8192);
  if(raw===null)return null;
  const params=new URLSearchParams(raw);
  for(const key of new Set(params.keys()))if(params.getAll(key).length!==1)return null;
  return params;
}
function validAuthorization(p,env) {
  for(const key of new Set(p.keys()))if(p.getAll(key).length!==1)return false;
  return formOk(p)&&validRedirect(p.get('client_id'),p.get('redirect_uri'))&&p.get('response_type')==='code'&&
    p.get('scope')===SCOPE&&p.get('resource')===resource(env)&&p.get('code_challenge_method')==='S256'&&
    challenge.test(p.get('code_challenge')||'')&&typeof p.get('state')==='string'&&p.get('state').length>=1&&p.get('state').length<=1000;
}
function callback(env,p,code,error) {
  const url=new URL(p.redirect_uri??CALLBACK);
  url.searchParams.set('iss',env.APP_ORIGIN);
  url.searchParams.set('state',p.state);
  if(code)url.searchParams.set('code',code);else url.searchParams.set('error',error);
  return redirect(url.href);
}
async function verifyClientDocument(client,uri) {
  if(!validRedirect(client,uri))return false;
  // Codex is explicitly pre-registered against the official metadata document
  // verified 2026-12-25. This fixed public client has no client secret and only
  // the literal native loopback callback is accepted. No arbitrary CIMD URLs,
  // redirect hosts or scopes may be registered through this endpoint.
  if(client===NATIVE_CLIENT)return true;
  // Preserve live verification for the existing ChatGPT web client.
  const response=await fetch(CLIENT,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}});
  if(!response.ok)return false;
  const document=await response.json();
  return document.client_id===CLIENT&&Array.isArray(document.redirect_uris)&&document.redirect_uris.includes(CALLBACK)&&
    (document.token_endpoint_auth_method==='none'||document.token_endpoint_auth_methods_supported?.includes('none'));
}
async function authorize(req,env,services,url) {
  if(req.method!=='GET'&&req.method!=='POST')return err('invalid_request',405);
  if(req.method==='GET'){
    if(!validAuthorization(url.searchParams,env))return html('<h1>Neispravan zahtjev</h1><p>Dopušten je samo privatni ChatGPT konektor s točnim OAuth parametrima.</p>',400);
    const user=await services.authenticated(req,env);
    if(!user)return redirect('/login?next='+encodeURIComponent(url.pathname+url.search));
    if(user.role!=='admin')return html('<h1>Pristup nije dopušten</h1><p>Konektor je dostupan samo vlasničkom računu.</p>',403);
    if(!await verifyClientDocument(url.searchParams.get('client_id'),url.searchParams.get('redirect_uri')).catch(()=>false))return html('<h1>Nije moguće provjeriti ChatGPT</h1><p>Nije odobren pristup podacima. Pokušaj ponovno kasnije.</p>',503);
    await services.ensureSchema(env);
    const nonce=random();
    const p=url.searchParams, values=[await hash(nonce),user.id,user.session_id,p.get('state'),p.get('code_challenge'),CLOCK()+600];
    if(native(p))await env.DB.prepare('INSERT INTO mcp_native_consent(nonce_hash,user_id,session_id,state,challenge,expires_at,redirect_uri) VALUES(?,?,?,?,?,?,?)').bind(...values,p.get('redirect_uri')).run();
    else await env.DB.prepare('INSERT INTO mcp_consent(nonce_hash,user_id,session_id,state,challenge,expires_at) VALUES(?,?,?,?,?,?)').bind(...values).run();
    return html('<h1>Odobri privatni pristup ChatGPT-u</h1><p>Račun: <b>'+escape(user.username)+'</b></p><p>ChatGPT će moći čitati svu dostupnu povijest Oura mjerenja i ručno uneseni tlak. Podaci će se vraćati u ChatGPT kad zatražiš analizu. Ne može mijenjati ili brisati mjerenja niti pristupiti drugim korisnicima.</p><p>Odobrenje zamjenjuje prethodnu vezu za istu aplikaciju (ChatGPT ili Codex). Možeš ga opozvati u izborniku Moj račun.</p><form method="post" action="/mcp/oauth/authorize"><input type="hidden" name="nonce" value="'+nonce+'"><button name="decision" value="allow">Odobri čitanje</button><button name="decision" value="deny" class="secondary">Odbij</button></form>',200,{
      // A same-origin HTML POST needs a non-null Origin; keep the referrer
      // origin-only and avoid sending the OAuth query to another destination.
      'Referrer-Policy':'strict-origin',
      // Some browsers enforce form-action against redirects as well. Allow
      // only this already validated exact callback alongside the form origin.
      'Content-Security-Policy':headers['Content-Security-Policy'].replace("form-action 'self'", "form-action 'self' "+p.get('redirect_uri'))
    });
  }
  if(!originOk(req,env))return html('<h1>Neispravan zahtjev</h1><p>Zaštita obrasca nije potvrdila izvor zahtjeva. Zatvori ovu stranicu i pokreni novo povezivanje iz ChatGPT-a.</p>',403);
  const user=await services.authenticated(req,env), p=await readForm(req);
  if(user?.role!=='admin'||!p||!hex.test(p.get('nonce')||'')||!['allow','deny'].includes(p.get('decision')))return html('<h1>Pristup nije odobren</h1>',403);
  await services.ensureSchema(env);
  const values=[await hash(p.get('nonce')),user.id,user.session_id,CLOCK()];
  const nativeRecord=await env.DB.prepare('DELETE FROM mcp_native_consent WHERE nonce_hash=? AND user_id=? AND session_id=? AND expires_at>? RETURNING state,challenge,redirect_uri').bind(...values).first();
  const record=nativeRecord??await env.DB.prepare('DELETE FROM mcp_consent WHERE nonce_hash=? AND user_id=? AND session_id=? AND expires_at>? RETURNING state,challenge').bind(...values).first();
  if(!record)return html('<h1>Zahtjev je istekao</h1><p>Ponovi povezivanje iz ChatGPT-a.</p>',400);
  if(p.get('decision')==='deny')return callback(env,record,null,'access_denied');
  const code=random();
  const codeValues=[await hash(code),user.id,record.challenge,CLOCK()+120];
  if(nativeRecord)await env.DB.prepare('INSERT INTO mcp_native_codes(code_hash,user_id,challenge,expires_at,redirect_uri) VALUES(?,?,?,?,?)').bind(...codeValues,record.redirect_uri).run();
  else await env.DB.prepare('INSERT INTO mcp_codes(code_hash,user_id,challenge,expires_at) VALUES(?,?,?,?)').bind(...codeValues).run();
  return callback(env,record,code,null);
}
async function token(req,env,services) {
  if(req.method!=='POST')return err('invalid_request',405);
  const p=await readForm(req);
  // Public client using mandatory S256 PKCE; no credentials shared with the model.
  if(!formOk(p))return err('invalid_client',400);
  if(p.get('grant_type')==='authorization_code' ? p.get('resource')!==resource(env) : p.has('resource')&&p.get('resource')!==resource(env))return err('invalid_target');
  if(p.has('scope')&&p.get('scope')!==SCOPE)return err('invalid_scope');
  await services.ensureSchema(env);
  const desktop=native(p),codes=desktop?'mcp_native_codes':'mcp_codes',grants=desktop?'mcp_native_grants':'mcp_grants';
  const access=random(),refresh=random(),now=CLOCK();
  const values=[await hash(access),await hash(refresh),now+3600,now+180*86400];
  if(p.get('grant_type')==='authorization_code'){
    if(!validRedirect(p.get('client_id'),p.get('redirect_uri'))||!hex.test(p.get('code')||'')||!pkce.test(p.get('code_verifier')||''))return err('invalid_grant');
    const match=[await hash(p.get('code')),await pkceHash(p.get('code_verifier')),now];
    if(desktop)match.push(p.get('redirect_uri'));
    const condition=`code_hash=? AND challenge=? AND expires_at>?${desktop?' AND redirect_uri=?':''} AND EXISTS(SELECT 1 FROM users WHERE id=${codes}.user_id AND role='admin')`;
    // Claim and consume the code atomically. Revocation cannot race a token mint.
    const writes=await env.DB.batch([
      env.DB.prepare(`INSERT INTO ${grants}(user_id,access_hash,refresh_hash,access_expires,refresh_expires)
        SELECT user_id,?,?,?,? FROM ${codes} WHERE ${condition}
        ON CONFLICT(user_id) DO UPDATE SET access_hash=excluded.access_hash,refresh_hash=excluded.refresh_hash,
        access_expires=excluded.access_expires,refresh_expires=excluded.refresh_expires`).bind(...values,...match),
      env.DB.prepare(`DELETE FROM ${codes} WHERE ${condition}`).bind(...match)
    ]);
    if(writes[0].meta.changes!==1||writes[1].meta.changes!==1)return err('invalid_grant');
  }else if(p.get('grant_type')==='refresh_token'){
    if(!hex.test(p.get('refresh_token')||''))return err('invalid_grant');
    const result=await env.DB.prepare(`UPDATE ${grants} SET access_hash=?,refresh_hash=?,access_expires=?,refresh_expires=?
      WHERE refresh_hash=? AND refresh_expires>? AND EXISTS(SELECT 1 FROM users WHERE id=${grants}.user_id AND role='admin')`)
      .bind(...values,await hash(p.get('refresh_token')),now).run();
    if(result.meta.changes!==1)return err('invalid_grant');
  }else return err('unsupported_grant_type');
  return json({access_token:access,token_type:'Bearer',expires_in:3600,refresh_token:refresh,scope:SCOPE});
}
const metricKeys=['sleep_score','readiness_score','activity_score','sleep_minutes','deep_minutes','rem_minutes','hrv','lowest_pulse','temperature_delta','steps'];
const tools=[
  {name:'get_health_status',description:'Read the private Oura Tracker sync status, available date coverage, and metric dictionary. Use first to understand which measurements are available and whether historical import is incomplete.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
  {name:'get_health_data',description:'Read owner-authorized daily Oura and manual blood-pressure data. Returns actual measurements only. Select an inclusive date range of up to 90 days; paginate by date for longer history. Includes cardiovascular estimates, HRV, sleep, stress, activity and additional imported indicators. Missing records are missing, not zero.',inputSchema:{type:'object',properties:{start_date:{type:'string',description:'YYYY-MM-DD, inclusive'},end_date:{type:'string',description:'YYYY-MM-DD, inclusive'},fields:{type:'array',maxItems:100,items:{type:'string'},description:'Optional day metric keys, from get_health_status. Cardiovascular, resilience and pressure rows are always included.'}},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}
];
const rpc=(id,result)=>json({jsonrpc:'2.0',id,result});
const rpcError=(id,code,message)=>json({jsonrpc:'2.0',id:id??null,error:{code,message}});
const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const toolError=message=>({isError:true,content:[{type:'text',text:message}]});
function coverage(rows,key='day'){const dates=rows.map(row=>String(row[key]).slice(0,10)).filter(canonicalDay).sort();return {first:dates[0]??null,last:dates.at(-1)??null,count:dates.length};}
export function selectHealth(snapshot,args={}) {
  const end=args.end_date??snapshot.today;
  if(!canonicalDay(end)||end>snapshot.today)return null;
  const start=args.start_date??shift(end,-29);
  if(!canonicalDay(start)||start>end||Date.parse(end)-Date.parse(start)>89*86400000)return null;
  const keys=new Set([...metricKeys,...(snapshot.extraDefinitions??[]).map(x=>x[0])]);
  if(args.fields!==undefined&&(!Array.isArray(args.fields)||args.fields.length>100||args.fields.some(k=>!keys.has(k))))return null;
  const include=args.fields?new Set(args.fields):keys;
  const inRange=(row,key='day')=>row[key]?.slice(0,10)>=start&&row[key]?.slice(0,10)<=end;
  return {today:snapshot.today,requested:{start,end},connection:snapshot.connection,
    days:snapshot.days.filter(row=>inRange(row)).map(row=>Object.fromEntries(Object.entries(row).filter(([k])=>k==='day'||include.has(k)))),
    cardiovascular:(snapshot.cardiovascular??[]).filter(row=>inRange(row)),resilience:(snapshot.resilience??[]).filter(row=>inRange(row)),
    pressure:(snapshot.pressure??[]).filter(row=>inRange(row,'measured_at'))};
}
async function mcp(req,env,services) {
  const bearer=req.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  if(!bearer)return authError(env);
  // Avoid running migrations or reading health data until an OAuth token is verified.
  const accessHash=await hash(bearer),time=CLOCK();
  const readGrant=table=>env.DB.prepare(`SELECT users.id,users.role FROM ${table} JOIN users ON users.id=${table}.user_id WHERE access_hash=? AND access_expires>? AND role='admin'`).bind(accessHash,time).first().catch(()=>null);
  const grant=await readGrant('mcp_grants')??await readGrant('mcp_native_grants');
  if(!grant)return authError(env);
  if(req.method!=='POST')return new Response(null,{status:405,headers:{...headers,Allow:'POST'}});
  if(req.headers.get('Origin')&&req.headers.get('Origin')!=='https://chatgpt.com')return err('forbidden',403);
  let body;try{body=JSON.parse(await limitedBody(req,32768));}catch{return rpcError(null,-32700,'Parse error');}
  if(!body||body.jsonrpc!=='2.0'||typeof body.method!=='string'||Array.isArray(body))return rpcError(body?.id,-32600,'Invalid request');
  if(body.id===undefined)return new Response(null,{status:202,headers});
  const id=body.id;
  if(body.method==='initialize'){
    const supported=['2025-03-26','2025-06-18','2025-11-25'];
    return rpc(id,{protocolVersion:supported.includes(body.params?.protocolVersion)?body.params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'private-oura-health-tracker',version:'1.0.0'}});
  }
  if(body.method==='ping')return rpc(id,{});
  if(body.method==='tools/list')return rpc(id,{tools});
  if(body.method!=='tools/call')return rpcError(id,-32601,'Method not found');
  const name=body.params?.name,args=body.params?.arguments??{};
  if(!tools.some(x=>x.name===name)||!args||typeof args!=='object'||Array.isArray(args))return rpc(id,toolError('Unknown tool or invalid arguments.'));
  // This method is read-only and the user identity is derived solely from the token.
  const s=await healthSnapshot(env,grant);
  if(name==='get_health_status')return rpc(id,result({today:s.today,connection:s.connection,coverage:{daily:coverage(s.days),cardiovascular:coverage(s.cardiovascular??[]),resilience:coverage(s.resilience??[]),pressure:coverage(s.pressure??[],'measured_at')},baseMetricKeys:metricKeys,extraDefinitions:s.extraDefinitions??[],notes:'Sleep durations and extra duration metrics are stored as minutes. Temperature is Celsius. BP is mmHg; PWV is m/s. Do not treat missing data as zero. Historical import may still be incomplete.'}));
  const selected=selectHealth(s,args);
  return rpc(id,selected?result(selected):toolError('Invalid date range or fields. Select at most 90 days, with valid YYYY-MM-DD values and field names.'));
}
export async function handleMcp(req,env,services) {
  const url=new URL(req.url),path=url.pathname;
  const known=['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server','/mcp','/mcp/oauth/authorize','/mcp/oauth/token','/mcp/revoke'];
  if(!known.includes(path))return null;
  if(url.origin!==env.APP_ORIGIN)return err('invalid_request',400);
  if(path.startsWith('/.well-known/')){
    if(req.method!=='GET')return err('invalid_request',405);
    if(path.includes('protected-resource'))return json({resource:resource(env),authorization_servers:[env.APP_ORIGIN],scopes_supported:[SCOPE],bearer_methods_supported:['header']});
    return json({issuer:env.APP_ORIGIN,authorization_endpoint:env.APP_ORIGIN+'/mcp/oauth/authorize',token_endpoint:env.APP_ORIGIN+'/mcp/oauth/token',
      response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],token_endpoint_auth_methods_supported:['none'],
      code_challenge_methods_supported:['S256'],scopes_supported:[SCOPE],authorization_response_iss_parameter_supported:true,client_id_metadata_document_supported:true});
  }
  if(path==='/mcp/oauth/authorize')return authorize(req,env,services,url);
  if(path==='/mcp/oauth/token')return token(req,env,services);
  if(path==='/mcp/revoke'){
    if(req.method!=='POST'||!originOk(req,env))return err('forbidden',403);
    const user=await services.authenticated(req,env);
    if(user?.role!=='admin')return err('forbidden',403);
    await services.ensureSchema(env);
    await env.DB.batch(['mcp_consent','mcp_codes','mcp_grants','mcp_native_consent','mcp_native_codes','mcp_native_grants'].map(table=>env.DB.prepare('DELETE FROM '+table+' WHERE user_id=?').bind(user.id)));
    return html('<h1>Pristup opozvan</h1><p>ChatGPT više ne može preuzimati podatke. Tvoja mjerenja nisu izbrisana.</p><p><a href="/account">Moj račun</a></p>');
  }
  return mcp(req,env,services);
}
