import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {healthSnapshot, normalizeResilience, normalizeCardio, normalizePressure, savePressure, importPressure, syncOura} from '../src/oura.js';

const schema = readFileSync(new URL('../migrations/0001_oura.sql', import.meta.url), 'utf8');
test('validates dates and tiers, preserves zero and does not invent missing contributors', () => {
  const values = normalizeResilience([
    null,
    {day:'2026-12-11', level:'solid', contributors:{stress:0, daytime_recovery:'80', sleep_recovery:55}},
    {day:'2026-12-12', level:'strong'},
    {day:'2026-12-13', level:'unknown'},
    {day:'2026-12-14', level:'solid'}
  ], '2026-12-11', '2026-12-13');
  assert.deepEqual([...values], [
    ['2026-12-11',['solid', 0, null, 55]],
    ['2026-12-12',['strong',null,null,null]]
  ]);
});

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE auth_attempts(occurred_at INTEGER);');
  db.exec(schema);
  db.exec(schema); // Repeatable for a deployed database.
  return {
    db,
    prepare(sql) {
      let args = [];
      const stmt = () => db.prepare(sql);
      return {
        bind(...input) { args = input; return this; },
        async first() { return stmt().get(...args); },
        async run() { return {meta:stmt().run(...args)}; },
        async all() { return /^\s*(INSERT|UPDATE|DELETE)/i.test(sql) ? {results:[],meta:stmt().run(...args)} : {results:stmt().all(...args)}; }
      };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.all());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}

test('sync persists private scores; a 403 from Resilience does not block sleep or clear existing data', async t => {
  const DB = d1();
  t.after(() => DB.db.close());
  const env = {DB, OURA_LIVE:'true', OURA_CLIENT_ID:'test', OURA_CLIENT_SECRET:'test',
    AUTH_MASTER_KEY:'synthetic test key: never used with a real service', APP_ORIGIN:'https://test.invalid'};
  const keyBytes = new TextEncoder();
  const root = await crypto.subtle.importKey('raw', keyBytes.encode(env.AUTH_MASTER_KEY), 'HKDF', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey({name:'HKDF', hash:'SHA-256', salt:keyBytes.encode(env.APP_ORIGIN),
    info:keyBytes.encode('oura-health-tracker/token-encryption/v1')}, root, {name:'AES-GCM',length:256}, false, ['encrypt']);
  for (const id of ['one','two']) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:keyBytes.encode(id+':gen:access')}, aes, keyBytes.encode('test-token'));
    const token = Buffer.from(iv).toString('base64url') + '.' + Buffer.from(bytes).toString('base64url');
    DB.db.prepare('INSERT INTO users VALUES (?)').run(id);
    DB.db.prepare('INSERT INTO oura_connections(user_id,generation,access_token,refresh_token,expires_at,next_sync_at) VALUES (?,?,?,?,?,0)')
      .run(id,'gen',token,'unused',Math.floor(Date.now()/1000)+3600);
  }
  let denied = false;
  let sleepScore = 77;
  let measurementDay;
  t.mock.method(globalThis, 'fetch', async url => {
    const kind = url.pathname.split('/').pop();
    if (kind === 'daily_resilience') {
      assert.equal(url.searchParams.has('fields'),false);
      measurementDay = url.searchParams.get('start_date');
      if (denied) return new Response(null,{status:403});
      return Response.json({data:[{day:measurementDay,level:'solid',contributors:{stress:0,sleep_recovery:75}}]});
    }
    const start = url.searchParams.get('start_date');
    if (kind === 'daily_cardiovascular_age' || kind === 'vO2_max') {
      if (denied) return new Response(null,{status:403});
      return Response.json({data:[kind === 'daily_cardiovascular_age'?{day:start,pulse_wave_velocity:7.4,vascular_age:54}:{day:start,vo2_max:38}]});
    }
    return Response.json({data:kind === 'daily_sleep' ? [{day:start,score:sleepScore}] : []});
  });
  assert.equal(await syncOura(env, 'one'),true);
  assert.deepEqual((await healthSnapshot(env, {id:'one'})).resilience.map(row=>({...row})),
    [{day:measurementDay,level:'solid',stress:0,daytime_recovery:null,sleep_recovery:75}]);
  assert.deepEqual((await healthSnapshot(env, {id:'two'})).resilience,[]);
  const first=(await healthSnapshot(env,{id:'one'})).cardiovascular;
  assert.equal(first.length,1);
  assert.equal(first[0].pulse_wave_velocity,7.4);
  assert.equal(first[0].vascular_age,54);
  assert.equal(first[0].vo2_max,38);
  assert.deepEqual((await healthSnapshot(env,{id:'two'})).cardiovascular,[]);
  assert.ok(await savePressure(env,{id:'one'},{measured_at:measurementDay+'T08:30',systolic:130,diastolic:81,pulse:57}));
  assert.ok(await savePressure(env,{id:'one'},{measured_at:measurementDay+'T08:30',systolic:129,diastolic:80,pulse:null}));
  assert.equal((await healthSnapshot(env,{id:'one'})).pressure[0].systolic,129);
  assert.deepEqual((await healthSnapshot(env,{id:'two'})).pressure,[]);
  denied=true;
  sleepScore=82;
  DB.db.exec("UPDATE oura_connections SET next_sync_at=0 WHERE user_id='one'");
  assert.equal(await syncOura(env,'one'),true);
  const updated=await healthSnapshot(env,{id:'one'});
  assert.equal(updated.connection.state,'ready');
  assert.equal(updated.resilience[0].level,'solid');
  assert.equal(updated.days[0].sleep_score,82);
  assert.equal(updated.cardiovascular[0].pulse_wave_velocity,7.4);
});


test('cardiovascular normalization retains real numbers and latest VO2 measurement; rejects invalid pressure',()=>{
  const values=normalizeCardio('vO2_max',[
    {day:'2026-12-01',timestamp:'2026-12-01T10:00:00Z',vo2_max:38},
    {day:'2026-12-01',timestamp:'2026-12-01T09:00:00Z',vo2_max:37},
    {day:'2026-12-02',vo2_max:0}, {day:'2026-12-03',vo2_max:'38'}
  ],'2026-12-01','2026-12-03');
  assert.deepEqual([...values],[['2026-12-01',[38]]]);
  assert.equal(normalizePressure({measured_at:'2026-02-30T12:00',systolic:130,diastolic:80},'2026-12-25'),null);
  assert.equal(normalizePressure({measured_at:'2026-12-25T08:00',systolic:80,diastolic:130},'2026-12-25'),null);
  assert.deepEqual(normalizePressure({measured_at:'2026-12-25T08:00',systolic:130,diastolic:80},'2026-12-25'),{measured_at:'2026-12-25T08:00',systolic:130,diastolic:80,pulse:null});
});

test('additional summaries preserve missing values, units and independent daily data', async()=>{
  const {normalizeExtra}=await import('../src/extra.js');
  const end='2026-12-25', start='2026-12-01';
  assert.deepEqual([...normalizeExtra('daily_spo2',[{day:end,spo2_percentage:{average:97.8},breathing_disturbance_index:0}],start,end)],[[end,{spo2_avg:97.8,breathing_disturbance:0}]]);
  assert.deepEqual([...normalizeExtra('sleep',[{day:end,type:'long_sleep',total_sleep_duration:25000,awake_time:3600,average_breath:14.5},{day:end,type:'nap',total_sleep_duration:500,average_breath:22}],start,end)],[[end,{sleep_average_breath:14.5,sleep_awake_time:60}]]);
  assert.deepEqual([...normalizeExtra('daily_stress',[{day:end,stress_high:3600,recovery_high:0}],start,end)],[[end,{stress_stress_high:60,stress_recovery_high:0}]]);
  assert.deepEqual([...normalizeExtra('heartrate',[{timestamp:end+'T08:00:00Z',bpm:60,source:'awake'},{timestamp:end+'T09:00:00Z',bpm:80,source:'awake'}],start,end)],[[end,{heart_mean:70,heart_min:60,heart_max:80,heart_awake:70,heart_samples:2}]]);
});


test('bulk pressure import keeps previous values, preserves old history and isolates accounts', async t=>{
  const DB=d1();t.after(()=>DB.db.close());const env={DB};
  DB.db.exec("INSERT INTO users VALUES ('first'),('second')");
  const rows=[{measured_at:'2020-03-01T10:00',systolic:120,diastolic:78,pulse:null},{measured_at:'2020-03-02T10:00',systolic:126,diastolic:80,pulse:60}];
  assert.deepEqual(await importPressure(env,{id:'first'},{rows}),{inserted:2,skipped:0});
  assert.deepEqual(await importPressure(env,{id:'first'},{rows:[{...rows[0],systolic:150},rows[1]]}),{inserted:0,skipped:2});
  assert.equal(await importPressure(env,{id:'first'},{rows:[rows[0],{...rows[1],measured_at:'bad'}]}),null);
  assert.deepEqual((await healthSnapshot(env,{id:'first'})).pressure.map(row=>({...row})),[rows[1],rows[0]]);
  assert.deepEqual((await healthSnapshot(env,{id:'second'})).pressure,[]);
});
