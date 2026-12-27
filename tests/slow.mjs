// Test only against the loopback process created by replicas.mjs.
import assert from 'node:assert/strict';
import {get} from 'node:http';
import {connect} from 'node:net';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {createHistogram} from 'node:perf_hooks';

export async function slow(options) {
  const waves=[];
  for (let i=0;i<3;i++) waves.push(await wave(options,i));
  return {schema_version:1,ok:true,engine:options.engine,waves};
}

async function wave({dir,server,url,call,path},index) {
  const ps=promisify(execFile);
  const rss=async()=>Number((await ps('ps',['-p',String(server.pid),'-o','rss='],{timeout:5000})).stdout.trim());
  const asset=join(dir,'assets');
  await mkdir(asset,{recursive:true});
  const bytes=2*1024*1024;
  await writeFile(join(asset,'slow.css'),Buffer.alloc(bytes,32));
  const sockets=[], readers=[];
  const startKB=await rss();
  let peakKB=startKB;
  const latency=createHistogram();
  const port=Number(new URL(url).port);
  try {
    for (let i=0;i<16;i++) {
      const socket=connect(port,'127.0.0.1');
      sockets.push(socket);
      await once(socket,'connect');
      socket.on('error',()=>{});
      socket.resume();
      socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n');
    }
    const start=performance.now();
    for (let i=0;i<8;i++) {
      const req=get(url+'/assets/slow.css',{agent:false,signal:AbortSignal.timeout(30000)});
      req.on('error',()=>{});
      const [res]=await once(req,'response');
      readers.push(res);
      res.pause();
      assert.equal(res.statusCode,200);
      assert.equal(Number(res.headers['content-length']),bytes);
    }
    let writes=0;
    const loaded=performance.now();
    do {
      const t=performance.now();
      const write=latency.count%10===0;
      if (write) {
        const body={title:'Slow '+index+' '+writes++,body:'Test',status:'open'};
        assert.equal((await call(0,path,body,crypto.randomUUID())).title,body.title);
      } else assert.ok((await call(0,path)).items.length>0);
      latency.record(Math.max(1,Math.round((performance.now()-t)*1000)));
      if (latency.count%25===1) peakKB=Math.max(peakKB,await rss());
      await delay(20);
    } while (performance.now()-loaded<12000);
    assert.ok(latency.count>=100);
    const expired=sockets.filter(s=>s.destroyed).length;
    assert.equal(expired,sockets.length,'Idle header slots did not expire');
    const pending=readers.filter(r=>!r.complete).length;
    assert.equal(pending,readers.length);
    await Promise.all(readers.map(async res=>{
      let n=0;
      for await (const chunk of res) n+=chunk.length;
      assert.equal(n,bytes);
    }));
    await delay(250);
    assert.ok((await call(0,path)).items.length>0);
    return {paused_readers:pending,bytes_each:bytes,expired_headers:expired,
      ramp_ms:Math.round(loaded-start),requests:latency.count,writes,p95_ms:latency.percentile(95)/1000,
      p99_ms:latency.percentile(99)/1000,rss_kib:{start:startKB,peak:peakKB,after:await rss()}};
  } finally {
    for (const client of [...sockets,...readers]) client.destroy();
  }
}
