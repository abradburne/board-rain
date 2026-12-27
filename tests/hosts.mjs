// Local listeners or loopback SSH forwards to disposable Board hosts only.
import assert from 'node:assert/strict';
import {createHistogram} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';

export async function boardSession(urls) {
  let cookie = '', csrf = '';
  async function call(i, path, body, key) {
    const headers = {origin:urls[i],cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'};
    if (key) headers['Idempotency-Key'] = key;
    const res = await fetch(urls[i]+path, {method:body?'POST':'GET',headers,
      body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
    if (!res.ok) {
      await res.body?.cancel();
      throw Object.assign(new Error(path+' returned '+res.status),{status:res.status});
    }
    const token = res.headers.get('set-cookie');
    if (token) cookie = token.split(';')[0];
    return res.json();
  }
  csrf = (await call(0,'/auth/csrf')).token;
  await call(0,'/auth/register',{name:'Board'+crypto.randomUUID().replaceAll('-','').slice(0,12),password:crypto.randomUUID()});
  csrf = (await call(1,'/auth/csrf')).token;
  const ws = await call(1,'/workspaces',{name:'Shared'},crypto.randomUUID());
  const path = '/workspaces/'+ws.id+'/tickets';
  return {call,path};
}

export async function loadHosts(urls,seconds) {
  assert.ok(Number.isInteger(seconds) && seconds>=5 && seconds<=3600);
  const {call,path}=await boardSession(urls);
  const nodes=urls.map(()=>({read:createHistogram(),write:createHistogram()}));
  const start=performance.now();
  let sent=0,replayed=0;
  async function client() {
    while (performance.now()-start<seconds*1000) {
      const n=sent++;
      const i=(n+Math.floor(n/10))%2;
      const write=n%10===0;
      const body=write?{title:'Ticket '+n,body:'Test',status:'open'}:undefined;
      const key=write?crypto.randomUUID():undefined;
      const t=performance.now();
      const result=await call(i,path,body,key);
      nodes[i][write?'write':'read'].record(Math.max(1,Math.round((performance.now()-t)*1000)));
      if (write) {
        assert.equal(result.title,body.title);
        // Retry a sample on the opposite host to check shared receipts.
        if (n%130===0) {
          assert.deepEqual(await call(1-i,path,body,key),result);
          replayed++;
        }
      } else assert.ok(Array.isArray(result.items));
    }
  }
  await Promise.all(Array.from({length:16},client));
  const elapsed=performance.now()-start;
  const summary=h=>({count:h.count,p95_ms:h.percentile(95)/1000,p99_ms:h.percentile(99)/1000});
  assert.ok(nodes.every(n=>n.read.count && n.write.count));
  assert.ok(replayed);
  return {schema_version:1,ok:true,concurrency:16,requests:sent,elapsed_ms:Math.round(elapsed),
    rps:Math.round(1000*sent/elapsed),replayed,nodes:nodes.map(n=>({read:summary(n.read),write:summary(n.write)}))};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [flag,a,b,duration]=process.argv.slice(2);
  assert.ok(flag==='--disposable' && process.argv.length===6 && a!==b &&
    [a,b].every(p=>/^[1-9][0-9]{3,4}$/.test(p) && +p>=1024 && +p<=65535),
    'Usage: node tests/hosts.mjs --disposable PORT_A PORT_B SECONDS');
  console.log(JSON.stringify(await loadHosts([a,b].map(p=>'http://127.0.0.1:'+p),Number(duration))));
}
