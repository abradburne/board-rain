// Disposable PostgreSQL fixture only. Never accept a database URL from the caller.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {appendFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

export async function failover({app,dir,port,sql,run,pgRun,freePort,urls,launch,servers,stop,call,path,create,watch,fence}) {
  const copy=join(dir,'standby');
  const next=await freePort();
  pgRun('pg_basebackup',['-D',copy,'-X','stream','-R','--checkpoint=fast']);
  await appendFile(join(copy,'postgresql.auto.conf'),"\nport = "+next+"\n");
  run('pg_ctl',['-D',copy,'-l',join(dir,'standby.log'),'-w','start']);
  watch(copy);
  sql("ALTER SYSTEM SET synchronous_standby_names = '*'");
  sql("SELECT pg_reload_conf()");
  for (let i=0; sql("SELECT count(*) FROM pg_stat_replication WHERE state='streaming' AND sync_state='sync'")!=='1'; i++) {
    assert.ok(i<100,'Standby failed to synchronize');
    await delay(100);
  }
  assert.equal(sql('SHOW synchronous_commit'),'on');
  const write = (i,key,title) => call(i,path,{title,body:'Test',status:'open'},key);
  const keys=Array.from({length:64},()=>crypto.randomUUID());
  const acknowledged=[];
  const before=performance.now();
  for (let i=0;i<keys.length;i+=8) {
    acknowledged.push(...await Promise.all(keys.slice(i,i+8).map((key,j)=>write(j%2,key,'Before '+(i+j)))));
  }
  const committed=performance.now();
  const rows=sql('SELECT count(*) FROM issues');
  assert.equal(rows,'65');
  // Keep the same keys even when the commit outcome is unknown to the client.
  const racing=Array.from({length:16},()=>crypto.randomUUID());
  const pending=Promise.allSettled(racing.map((key,i)=>write(i%2,key,'During '+i)));
  await delay(2);
  const start=performance.now();
  fence();
  const observed=await pending;
  const readiness=await Promise.all(urls.map(async url=>{
    try {
      const response=await fetch(url+'/_rain/ready',{signal:AbortSignal.timeout(2000)});
      await response.body?.cancel();
      return response.status;
    } catch { return 0; }
  }));
  assert.ok(readiness.every(status=>status===0 || status===503),'Readiness stayed green after database loss');
  await Promise.all(servers.map(p=>stop(p)));
  run('pg_ctl',['-D',copy,'-w','promote']);
  const promoted=performance.now();
  const env={...app,RAIN_DATABASE_URL:app.RAIN_DATABASE_URL.replace(':'+port+'/',':'+next+'/')};
  const query=q=>pgRun('psql',['-p',String(next),'-XAt','-d','postgres','-c',q]).trim();
  assert.equal(query('SELECT pg_is_in_recovery()'),'f');
  const replicated=Number(query('SELECT count(*) FROM issues'));
  const confirmed=observed.filter(r=>r.status==='fulfilled').length;
  assert.ok(replicated>=Number(rows)+confirmed && replicated<=Number(rows)+racing.length);
  await launch(0,env);
  await launch(1,env);
  await write(0,crypto.randomUUID(),'After');
  const recovered=performance.now();
  await create(1);
  for (const [i,key] of keys.entries()) assert.deepEqual(await write(1-i%2,key,'Before '+i),acknowledged[i]);
  for (const [i,key] of racing.entries()) {
    const result=await write(1-i%2,key,'During '+i);
    if (observed[i].status==='fulfilled') assert.deepEqual(result,observed[i].value);
  }
  assert.equal(query('SELECT count(*) FROM issues'),'82');
  assert.equal(query('SELECT count(distinct title) FROM issues'),'82');
  return {schema_version:1,ok:true,synchronous_writes:keys.length,batch_ms:Math.round(committed-before),
    readiness,promotion_ms:Math.round(promoted-start),first_write_ms:Math.round(recovered-start),racing_acknowledged:confirmed,racing_replicated:replicated-65,replayed:81,issues:82};
}
