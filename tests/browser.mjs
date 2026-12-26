// Run against a fresh loopback server and an empty database for every suite.
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {resolve, join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';

const listener = createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const port = listener.address().port;
const url = 'http://127.0.0.1:' + port;
await new Promise(done => listener.close(done));
const dir = await mkdtemp(resolve('.blood/browser-'));
const server = spawn(resolve(process.argv[2] || '.blood/rain-dev'), ['dev'], {
  env: {PATH:process.env.PATH, RAIN_PORT:String(port), RAIN_DB:join(dir,'test.db'), RAIN_REGISTRATION:'open'},
  stdio:['ignore','ignore','inherit']
});
const errors = [];
server.on('error', e => errors.push(e.message));
let browser;
try {
  for (let i=0; i<100; i++) {
    if (errors.length || server.exitCode !== null) throw Error('Board failed to start');
    if (await fetch(url).then(r => r.ok).catch(() => false)) break;
    await delay(50);
  }
  assert.equal(server.exitCode, null);
  browser = await chromium.launch({channel:'chrome',headless:true});
  const password = crypto.randomUUID();
  async function session(action, width) {
    const page = await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) { super(...args); window.lastSocket = this; }
      };
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    const id = await page.evaluate(async ({action,password}) => {
      const {api} = await import('/assets/rain.js');
      return (await api[action]({name:'BoardTester',password})).id;
    }, {action,password});
    assert.equal(id, 1);
    await page.reload();
    await page.waitForSelector('#board-root');
    return page;
  }
  const a = await session('register',1280);
  await a.click('#btn-new-ws');
  await a.fill('#ws-name-input','Workspace');
  await a.click('#form-ws button[type=submit]');
  await a.waitForSelector('#ws-list [data-ws-id="1"]');
  const b = await session('login',390);
  await b.waitForSelector('#live-pill:not(.off)', {state:'attached'});
  await a.click('#btn-new-ticket');
  await a.fill('#t-title','Sample');
  await a.fill('#t-body','Hello');
  // Commit the first write, then lose its response. Retry through the real form.
  const keys = [];
  await a.route('**/workspaces/1/tickets', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(route.request().headers()['idempotency-key']);
    const response = await route.fetch();
    assert.equal(response.status(),201);
    if (keys.length === 1) return route.abort('failed');
    assert.equal(response.headers()['idempotency-replayed'],'true');
    await route.fulfill({response});
  });
  await a.click('#form-ticket button[type=submit]');
  await a.waitForFunction(() => document.getElementById('ticket-err').textContent.length > 0);
  await a.click('#form-ticket button[type=submit]');
  await a.waitForSelector('#modal-ticket.open',{state:'detached'});
  assert.equal(keys.length,2);
  assert.ok(keys[0] && keys[0] === keys[1]);
  await b.waitForSelector('.card');
  await a.waitForSelector('.card');
  await b.locator('.card').press('Enter');
  await a.click('.card');
  await a.fill('#comment-input','First');
  await a.click('#form-comment button');
  await b.waitForSelector('.comment-item');
  await a.selectOption('#edit-status','done');
  await a.click('#form-edit-ticket button');
  await b.waitForFunction(() => document.getElementById('cnt-done').textContent === '1');
  assert.equal(await b.locator('.card').count(),1);
  assert.equal(await b.locator('.comment-item').count(),1);
  await b.fill('#edit-body','Stale');
  await b.click('#form-edit-ticket button');
  await b.waitForFunction(() => document.getElementById('edit-err').textContent.includes('Ticket changed'));
  await b.keyboard.press('Escape');
  await b.waitForSelector('#drawer-wrap.open',{state:'detached'});
  await b.evaluate(() => window.lastSocket.close());
  await b.waitForSelector('#live-pill.off',{state:'attached'});
  await b.context().setOffline(true);
  await a.fill('#edit-title','Changed while offline');
  await a.click('#form-edit-ticket button');
  await b.context().setOffline(false);
  await b.waitForSelector('#live-pill:not(.off)',{state:'attached'});
  await b.locator('.card').filter({hasText:'Changed while offline'}).waitFor();
  await b.reload();
  await b.waitForSelector('.card');
  // Exercise the browser cursor loop with deterministic second pages.
  async function paginate(path, total, size, makeItem) {
    await b.route(url + path + '?*', route => {
      const second = new URL(route.request().url()).searchParams.has('after');
      const items = Array.from({length:second ? total-size : size}, (_,i) => makeItem(i+1+(second ? size : 0)));
      return route.fulfill({json:{items,meta:{next:second ? null : path + '?after=2'}}});
    });
  }
  await paginate('/workspaces',51,50,id=>({id,name:'Workspace '+id}));
  await paginate('/workspaces/1/tickets',101,100,id=>({id,title:'Sample '+id,body:'Body',status:id===101?'done':'open',workspace_id:1,author_id:1}));
  await paginate('/tickets/101/comments',101,100,id=>({id,body:'Comment '+id,author_id:1,issue_id:101}));
  await b.reload();
  await b.waitForFunction(() => document.querySelectorAll('.card').length === 101);
  assert.equal(await b.locator('#ws-list [data-ws-id]').count(),51);
  await b.locator('.card').filter({hasText:'Sample 101'}).press('Enter');
  await b.waitForFunction(() => document.querySelectorAll('.comment-item').length === 101);
  assert.deepEqual(errors,[]);
  console.log('Board browser tests passed');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.pid) {
    const done = once(server,'exit');
    server.kill();
    await done;
  }
  await rm(dir,{recursive:true,force:true});
}
