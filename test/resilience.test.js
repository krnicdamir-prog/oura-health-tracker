import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {healthSnapshot, normalizeResilience, syncOura} from '../src/oura.js';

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
        async all() { return {results:stmt().all(...args)}; }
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
    return Response.json({data:kind === 'daily_sleep' ? [{day:start,score:sleepScore}] : []});
  });
  assert.equal(await syncOura(env, 'one'),true);
  assert.deepEqual((await healthSnapshot(env, {id:'one'})).resilience.map(row=>({...row})),
    [{day:measurementDay,level:'solid',stress:0,daytime_recovery:null,sleep_recovery:75}]);
  assert.deepEqual((await healthSnapshot(env, {id:'two'})).resilience,[]);
  denied=true;
  sleepScore=82;
  DB.db.exec("UPDATE oura_connections SET next_sync_at=0 WHERE user_id='one'");
  assert.equal(await syncOura(env,'one'),true);
  const updated=await healthSnapshot(env,{id:'one'});
  assert.equal(updated.connection.state,'ready');
  assert.equal(updated.resilience[0].level,'solid');
  assert.equal(updated.days[0].sleep_score,82);
});
