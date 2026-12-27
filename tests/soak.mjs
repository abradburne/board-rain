// Optional release load and recovery test, called by replicas.mjs.
// Timing and accounting exclude setup, migration and backup verification.
import assert from 'node:assert/strict';
import {createHistogram,monitorEventLoopDelay} from 'node:perf_hooks';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';

function summary(h) {
  return {count:h.count, ...Object.fromEntries([50,95,99,100].map(p=>['p'+p+'_ms',h.percentile(p)/1000]))};
}

export async function soak({engine,seconds,handling,servers,launch,stop,call,path,sql,restore,recover}) {
  const concurrency = 16;
  const pg = engine === 'postgres';
  const reads = createHistogram(), writes = createHistogram();
  const before = Number(sql('select seq from rain_live_clock'));
  let sent = 0, retries = 0, restarts = 0, peakKB = 0, firstKB, lastKB;
  let failed = false;
  const ps = promisify(execFile);
  const sample = async () => {
    const pids = servers.filter(p=>p.exitCode===null && !p.signalCode).map(p=>p.pid);
    if (!pids.length) return;
    const {stdout:rows} = await ps('ps',['-o','rss=','-p',pids.join(',')],{timeout:5000});
    lastKB = rows.trim().split(/\s+/).reduce((n,x)=>n+Number(x),0);
    firstKB ??= lastKB;
    peakKB = Math.max(peakKB,lastKB);
  };
  await sample();
  let sampling, missedSamples = 0;
  const timer = setInterval(()=>{
    if (!sampling) sampling = sample().catch(()=>{ missedSamples++; }).finally(()=>{ sampling=undefined; });
  },5000);
  const lag = monitorEventLoopDelay({resolution:10});
  lag.enable();
  handling.GET.reset();
  handling.POST.reset();
  const start = performance.now();
  const end = start + seconds*1000;
  let lostAt, recoveredMs, restarting;
  let available = pg ? [0,1] : [0];
  async function client() {
    while (!failed && performance.now()<end) {
      const seq = sent++;
      const write = seq%10===0;
      const key = write ? crypto.randomUUID() : undefined;
      const body = write ? {title:'Load '+seq,body:'Test',status:'open'} : undefined;
      const t = performance.now();
      if (lostAt===undefined && t>=start+seconds*500) {
        lostAt=t;
        if (pg) {
          servers[0].kill('SIGKILL');
          available=[1];
        } else {
          restarting = stop(servers[0],'SIGKILL').then(()=>launch(0));
          await restarting;
          restarting = undefined;
          restarts++;
        }
      }
      for (let attempt=0; ;attempt++) {
        try {
          if (restarting) await restarting;
          const index = available[(Math.floor(seq/10)+seq+attempt)%available.length];
          const result = await call(index,path,body,key);
          if (write) assert.equal(result.title,body.title);
          else assert.ok(Array.isArray(result.items));
          const now = performance.now();
          if (lostAt && recoveredMs===undefined && t>=lostAt && write) recoveredMs = now-lostAt;
          (write?writes:reads).record(Math.max(1,Math.round((now-t)*1000)));
          break;
        } catch (err) {
          if (attempt===2 || !(err instanceof TypeError || err.name==='TimeoutError' || err.status===503)) throw err;
          retries++;
          await delay(50*(attempt+1));
        }
      }
    }
  }
  const tasks = Array.from({length:concurrency},()=>client().catch(err=>{failed=true; throw err}));
  const results = await Promise.allSettled(tasks);
  const elapsed = performance.now()-start;
  clearInterval(timer);
  lag.disable();
  await sampling;
  const error = results.find(r=>r.status==='rejected');
  if (error) throw error.reason;
  await sample();
  assert.equal(reads.count+writes.count,sent);
  assert.ok(writes.count>0);
  assert.ok(recoveredMs!==undefined);
  const restartStart = performance.now();
  for (const p of servers) await stop(p,'SIGKILL');
  const reboot = await launch(0);
  restarts++;
  const restartedMs = performance.now()-restartStart;
  const server = {reads:summary(handling.GET),writes:summary(handling.POST)};
  assert.ok(server.reads.count>0 && server.writes.count>0);
  const first = await call(0,path);
  assert.ok(first.items.length>0);
  await stop(reboot);
  const counts = query => query("select count(*) || ',' || count(distinct title) from issues");
  const expected = writes.count+1;
  assert.equal(counts(sql),expected+','+expected);
  assert.equal(Number(sql('select count(*) from rain_writes where result_id>0')),expected+1);
  assert.equal(Number(sql('select seq from rain_live_clock'))-before,writes.count);
  const worker = await recover();
  const {query:restored,env} = restore();
  const isolated = await launch(0,env);
  await assert.rejects(call(0,path),err=>err.status===401);
  await stop(isolated);
  assert.equal(restored("SELECT state FROM rain_jobs WHERE dedup='lost'"),'completed');
  assert.equal(counts(restored),counts(sql));
  assert.equal(restored('select seq from rain_live_clock'),sql('select seq from rain_live_clock'));
  assert.equal(restored('select count(*) from rain_writes'),sql('select count(*) from rain_writes'));
  return {schema_version:1,ok:true,engine,concurrency,elapsed_ms:Math.round(elapsed),
    requests:sent,rps:Math.round(1000*sent/elapsed),reads:summary(reads),writes:summary(writes),retries,
    handler:server,load_generator_event_loop_max_ms:Math.round(lag.max/1e6),missedSamples,
    server_rss_kib:{first:firstKB,peak:peakKB,last:lastKB},listener_loss_to_write_ms:Math.round(recoveredMs),
    restarts,restart_ms:Math.round(restartedMs),issues:expected,worker,restored:true,restored_session_rejected:true};
}
