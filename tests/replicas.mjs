// Disposable release checks. See LOAD.md for prerequisites and soak modes.
import {fileURLToPath} from 'node:url';
import {boardSession} from './hosts.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {promisify} from 'node:util';
import {execFile, execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {createHistogram} from 'node:perf_hooks';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function freePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(done => listener.close(done));
  return port;
}

const bin = resolve(process.argv[2] || 'rain-app');
const mode = process.argv[3];
const engine = process.argv[4] ?? 'postgres';
const sessions = process.argv[6] ?? 'database';
const seconds = Number(process.argv[5] ?? 120);
const argc=process.argv.length;
const validMode=mode===undefined || mode==='--soak' ||
  (mode==='--hosts' && engine==='postgres' && argc===6) ||
  (mode==='--slow' && argc===5) ||
  (mode==='--failover' && engine==='postgres' && argc===5);
assert.ok(validMode && ['sqlite','postgres'].includes(engine) &&
  Number.isInteger(seconds) && seconds>=5 && seconds<=3600 && argc<=7 && ['cookie','database'].includes(sessions),
  'Usage: node tests/replicas.mjs ./rain-app [--soak sqlite|postgres SECONDS [database|cookie] | --slow sqlite|postgres | --failover postgres | --hosts postgres SECONDS]');
const pg = engine === 'postgres';
const dir = await mkdtemp(join(tmpdir(), 'board-test-'));
const data = join(dir, 'data');
const env = {PATH:process.env.PATH, LANG:'C'};
const run = (cmd, args) => execFileSync(cmd, args, {cwd:dir,env,timeout:60000,stdio:['ignore','pipe','inherit']});
const servers = [];
const handling = {GET:createHistogram(), POST:createHistogram()};
let active;
let standby;
async function stop(child, signal = "SIGTERM") {
  if (child.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit');
    child.kill(signal);
    const deadline = setTimeout(()=>child.kill('SIGKILL'),5000);
    try { await exited; } finally { clearTimeout(deadline); }
  }
}
try {
  const password = crypto.randomUUID();
  const port = pg ? await freePort() : 0;
  if (pg) {
    const file = join(dir, 'pw');
    await writeFile(file, password + '\n', {mode:0o600});
    run('initdb', ['-D',data,'-U','rain','--auth-local=trust','--auth-host=scram-sha-256','--pwfile='+file]);
    await writeFile(join(data,'postgresql.auto.conf'),
      "listen_addresses = '127.0.0.1'\nunix_socket_directories = ''\nport = "+port+"\n");
    run('pg_ctl', ['-D',data,'-l',join(dir,'log'),'-w','start']);
    active = data;
  }
  const db = join(dir,'test.db');
  const app = {...env, RAIN_REGISTRATION:'open'};
  app.RAIN_SESSION_STORE=sessions;
  if (sessions==='cookie') app.RAIN_SESSION_KEY=randomBytes(32).toString('hex');
  if (pg) app.RAIN_DATABASE_URL='postgres://rain:'+password+'@127.0.0.1:'+port+'/postgres?sslmode=disable';
  else app.RAIN_DB=db;
  const pgRun = (cmd,args) => execFileSync(cmd,['-h','127.0.0.1','-U','rain','-p',String(port),...args],
    {cwd:dir,env:{...env,PGPASSWORD:password},encoding:'utf8',timeout:60000});
  const sql = (query, target=pg?'postgres':db) => (pg ?
    pgRun('psql',['-XAt','-v','ON_ERROR_STOP=1','-d',target,'-c',query]) :
    run('sqlite3',['-batch',target,query]).toString()).trim();
  function restore() {
    const target = pg?'restored':join(dir,'restored.db');
    if (pg) {
      pgRun('pg_dump',['-Fc','-d','postgres','-f','backup.dump']);
      pgRun('createdb',[target]);
      pgRun('pg_restore',['--exit-on-error','-d',target,'backup.dump']);
    } else {
      execFileSync('sqlite3',[db,'.backup restored.db'],{cwd:dir,env});
    }
    const restored = {...app};
    if (pg) restored.RAIN_DATABASE_URL=app.RAIN_DATABASE_URL.replace('/postgres?', '/restored?');
    else restored.RAIN_DB=target;
    for (let i=0;i<2;i++) {
      const migrated = JSON.parse(execFileSync(bin,['migrate'],{cwd:dir,env:restored}));
      assert.ok(migrated.ok && migrated.changed===0);
    }
    execFileSync(bin,['ready'],{cwd:dir,env:restored});
    assert.ok(pg ? restored.RAIN_DATABASE_URL!==app.RAIN_DATABASE_URL : restored.RAIN_DB!==app.RAIN_DB);
    const reset = JSON.parse(execFileSync(bin,['access','reset','--all'],{cwd:dir,env:restored,timeout:15000}));
    assert.ok(reset.ok && reset.action==='reset');
    assert.equal(sql('SELECT count(*) FROM rain_access',target),'0');
    assert.ok(Number(sql('SELECT count(*) FROM rain_access'))>0);
    return {query:q=>sql(q,target),env:restored};
  }
  const migration = JSON.parse(execFileSync(bin,['migrate'],{env:app,cwd:dir}));
  assert.ok(migration.ok && migration.database === engine);
  const urls = [];
  async function launch(i,environment=app) {
    const listener = await freePort();
    const url = 'http://127.0.0.1:'+listener;
    urls[i]=url;
    const server = spawn(bin,['serve'],{cwd:dir,env:{...environment,RAIN_PORT:String(listener)},stdio:['ignore','ignore',mode==='--soak'?'pipe':'ignore']});
    if (mode==='--soak') {
      const lines = createInterface({input:server.stderr});
      lines.on('line', line => {
        // Aggregate only the route time. A killed server can leave a partial line.
        if (!line.startsWith('{')) return;
        let event;
        try { event=JSON.parse(line); } catch { return; }
        if (event.event==='http.request' && event.pattern==='/workspaces/{id}/tickets' &&
            (event.method==='GET' || event.method==='POST') && Number.isSafeInteger(event.through_journal_us))
          handling[event.method].record(Math.max(1,event.through_journal_us));
      });
    }
    servers[i]=server;
    await once(server,'spawn');
    for (let attempt=0; ; attempt++) {
      if (server.exitCode !== null || server.signalCode || attempt === 100) throw Error('Replica failed readiness');
      if (await fetch(url+'/_rain/ready',{signal:AbortSignal.timeout(1000)}).then(async r=>{await r.body?.cancel(); return r.ok;}).catch(()=>false)) break;
      await delay(50);
    }
    return server;
  }
  await launch(0);
  if (pg) await launch(1);
  else urls[1]=urls[0];
  if (mode==='--hosts') {
    const driver=fileURLToPath(new URL('./hosts.mjs',import.meta.url));
    const ports=urls.map(url=>new URL(url).port);
    const {stdout}=await promisify(execFile)(process.execPath,[driver,'--disposable',...ports,String(seconds)],
      {env,cwd:dir,timeout:(seconds+90)*1000});
    const report=JSON.parse(stdout);
    assert.equal(Number(sql('SELECT count(*) FROM issues')),report.nodes.reduce((n,node)=>n+node.write.count,0));
    console.log(JSON.stringify(report));
  } else {
    const {call,path}=await boardSession(urls);
    const key = crypto.randomUUID();
    const create = i => call(i,path,{title:'Shared',body:'Test',status:'open'},key);
    const results = await Promise.all(Array.from({length:16},(_,i)=>create(i%2)));
    for (const result of results) assert.deepEqual(result,results[0]);
    if (mode==='--failover') {
      const {failover} = await import('./failover.mjs');
      const result = await failover({app,dir,port,sql,run,pgRun,freePort,urls,launch,servers,stop,call,path,create,
        watch:location=>{ standby=location; },
        fence:()=>{ run('pg_ctl',['-D',data,'-m','immediate','-w','stop']); active=undefined; }});
      console.log(JSON.stringify(result));
    } else if (mode==='--slow') {
      const {slow} = await import('./slow.mjs');
      console.log(JSON.stringify(await slow({dir,engine,server:servers[0],url:urls[0],call,path})));
    } else if (mode) {
      const {soak} = await import('./soak.mjs');
      const {workerRecovery} = await import('./worker-recovery.mjs');
      const pgEnv = pg ? {...env,PGHOST:'127.0.0.1',PGPORT:String(port),PGPASSWORD:password,PGUSER:'rain'} : null;
      const recover = await workerRecovery({bin,dir,app,sql,pgEnv,stop});
      const report = await soak({engine,seconds,handling,servers,launch,stop,call,path,sql,restore,recover});
      console.log(JSON.stringify({...report,sessions}));
    } else {
      await stop(servers[0]);
      assert.deepEqual(await create(1),results[0]);
      assert.equal((await call(1,path)).items.length,1);
      console.log('Passed shared sessions, 16 concurrent creates, and replay on the surviving replica');
    }
  }
} finally {
  await Promise.all(servers.map(p=>stop(p)));
  for (const location of [standby,active]) {
    if (location) run('pg_ctl',['-D',location,'-m','immediate','-w','stop']);
  }
  await rm(dir,{recursive:true,force:true});
}
