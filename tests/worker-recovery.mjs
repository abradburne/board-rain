// Only used with the disposable database created by replicas.mjs.
import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

export async function workerRecovery({bin,dir,app,sql,pgEnv,stop}) {
  const options = {cwd:dir,env:app,timeout:15000};
  const run = () => JSON.parse(execFileSync(bin,['jobs','run','recovery'],options));
  const state = () => sql("SELECT state || ':' || attempt FROM rain_jobs WHERE dedup='lost'");
  const doctor = () => {
    const r = spawnSync(bin,['doctor'],{...options,env:{...app,RAIN_QUEUES:'idle'}});
    const report = JSON.parse(r.stdout);
    assert.equal(r.status, report.ok ? 0 : 1);
    return report;
  };
  // An empty queue cannot reveal a dead worker through backlog metrics.
  async function heartbeat(queue) {
    const child = spawn(bin,['jobs','worker',queue],{cwd:dir,env:app,stdio:'ignore'});
    await once(child,'spawn');
    try {
      for (let i=0; doctor().workers.missing.includes(queue); i++) {
        assert.ok(i<100 && child.exitCode===null,'Missing heartbeat for '+queue);
        await delay(50);
      }
    } finally { await stop(child,'SIGKILL'); }
  }
  await heartbeat('idle');
  const now = Math.floor(Date.now()/1000);
  const seed = "INSERT INTO rain_jobs(queue,worker,args,dedup,priority,state,run_at,max_attempts,updated_at,attempt,lease_until) VALUES ";
  sql(seed+"('recovery','prune_writes','{}','lost',0,"+
    (pgEnv ? "'available',0,3,"+now+",0,0)" : "'executing',0,3,"+now+",1,"+(now+60)+")"));
  if (pgEnv) {
    // Block the effect after the claim has committed, then kill the claimant.
    const lock = spawn('psql',['-XqAt','-v','ON_ERROR_STOP=1','-d','postgres'],
      {env:pgEnv,cwd:dir,stdio:['pipe','pipe','inherit']});
    let worker;
    try {
      await once(lock,'spawn');
      lock.stdin.write("BEGIN; LOCK TABLE rain_writes IN SHARE MODE; SELECT 1;\n");
      const [ready] = await once(lock.stdout,'data',{signal:AbortSignal.timeout(10000)});
      assert.equal(ready.toString().trim(),'1');
      worker = spawn(bin,['jobs','run','recovery'],{cwd:dir,env:app,stdio:'ignore'});
      await once(worker,'spawn');
      for (let i=0; state()!=='executing:1'; i++) {
        assert.ok(i<100 && worker.exitCode===null,'Job failed to acquire a lease');
        await delay(50);
      }
      await stop(worker,'SIGKILL');
    } finally {
      lock.stdin.end('ROLLBACK;\n');
      if (worker) await stop(worker);
      if (lock.exitCode===null && !lock.signalCode) await once(lock,'exit',{signal:AbortSignal.timeout(10000)});
    }
  }
  assert.equal(run().id,0,'Unexpired lease was stolen');
  assert.equal(state(),'executing:1');
  return async () => {
    // Let a real lease expire during longer runs. Short smoke runs advance
    // only the fixture row instead of changing the server or system clock.
    const wait = Number(sql("SELECT lease_until FROM rain_jobs WHERE dedup='lost'"))-Math.floor(Date.now()/1000);
    if (wait>0) sql("UPDATE rain_jobs SET lease_until=0 WHERE dedup='lost'");

    const report = run();
    assert.ok(report.completed && report.attempt===2);
    assert.equal(state(),'completed:2');
    const elapsed = Number(sql("SELECT seen_at FROM rain_workers WHERE queue='idle'")) < Math.floor(Date.now()/1000)-30;
    if (!elapsed) sql("UPDATE rain_workers SET seen_at=1 WHERE queue='idle'");
    const dead = doctor();
    assert.ok(!dead.ok && dead.workers.missing.includes('idle'));
    await heartbeat('idle');
    const unscheduled = doctor();
    assert.ok(!unscheduled.ok && unscheduled.workers.stale_ticks.includes('prune_writes'));
    await heartbeat('maintenance');
    assert.ok(doctor().ok,'Worker coverage did not recover');
    sql(seed+"('recovery','prune','{}','exhausted',1,'executing',0,1,"+now+",1,0)");
    assert.equal(run().id,0);
    assert.equal(sql("SELECT state || ':' || error FROM rain_jobs WHERE dedup='exhausted'"),'discarded:lease_expired');
    return {heartbeat:elapsed?'elapsed':'advanced',doctor:'recovered',claim:pgEnv?'killed':'seeded',lease:wait>0?'advanced':'elapsed',attempts:2,exhausted:'discarded'};
  };
}
