// Actual public entry point, independent browser storage, two alternating replicas.
// npm install --prefix .integration-runtime/browser playwright@1.65.2
// .integration-runtime/browser/node_modules/.bin/playwright install chromium
// SESSION_DATABASE_URL=postgresql://... node frontend/prototype/tools/remote-browser.mjs
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {openSync} from 'node:fs';
import {createServer,request as requestHttp} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createFrontendServer} from '../scripts/serve.mjs';

const repo=resolve(import.meta.dirname,'../../..');
const {chromium}=await import(pathToFileURL(resolve(repo,'.integration-runtime/browser/node_modules/playwright/index.mjs')));
const evidence=resolve(repo,process.env.REMOTE_EVIDENCE_DIR||'.integration-runtime/remote-evidence');await mkdir(evidence,{recursive:true});
const artifacts=process.env.ARTIFACT_DIR||resolve(repo,'src/backend/sample_artifacts');
const books=JSON.parse(await readFile(resolve(artifacts,'books.json')));
const meta=JSON.parse(await readFile(resolve(artifacts,'meta.json')));
const real=meta.model_version==='b2-als-gr-317756d1a1ad';
const ids=real?[['1540236','113603','1322146','902304','3921305'],['1466917','8134945','171715','1476156','2502879']]:[['w_1001','w_1002','w_1003','w_1004','w_1005'],['w_2001','w_2002','w_2003','w_2004','w_2005']];
const build=spawnSync(process.execPath,[resolve(repo,'frontend/prototype/scripts/build-prototype.mjs')],{cwd:repo,stdio:'inherit'});assert.equal(build.status,0,'Build current source before browser verification');
const database=process.env.SESSION_DATABASE_URL||resolve(repo,'.integration-runtime/browser-sessions.sqlite3');
const ports=[Number(process.env.REMOTE_API_PORT||19216),Number(process.env.REMOTE_API_PORT||19216)+1];
const relayPort=Number(process.env.REMOTE_RELAY_PORT||19218),uiPort=Number(process.env.REMOTE_UI_PORT||14276);
const base=`http://127.0.0.1:${uiPort}`;
let replicas=[],browser,ui,relay,next=0,modelHealth;const replicaHits=[0,0];const checks=[],errors=[];
function launch(port){return spawn(resolve(repo,'src/backend/.venv/bin/python'),['-m','uvicorn','app.main:app','--host','127.0.0.1','--port',String(port),'--no-access-log'],{cwd:resolve(repo,'src/backend'),env:{...process.env,ARTIFACT_DIR:artifacts,SESSION_DATABASE_URL:database,FEEDBACK_PATH:resolve(repo,'.integration-runtime/browser-feedback.jsonl')},stdio:['ignore',openSync(resolve(evidence,`api-${port}.log`),'a'),openSync(resolve(evidence,`api-${port}.log`),'a')]});}
async function healthy(port){for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${port}/health`)).ok)return;}catch{}await delay(100);}throw Error(`API ${port} did not start`);}
async function stop(child){if(!child||child.exitCode!==null)return;child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));}
async function settled(page){await page.waitForFunction(()=>!document.querySelector('#remote-feedback')?.textContent.includes('Saving'));}
async function shot(page,name){await page.screenshot({path:resolve(evidence,`${name}.png`),fullPage:true,mask:[page.locator('#remote-invite:visible'),page.locator('#remote-return:visible')]});}
async function pick(page,id){const book=books.find(b=>b.book_id===id);assert(book,`missing ${id}`);await page.getByLabel('Find a favorite').fill(book.title.slice(0,100));await page.locator('#remote-search-form').getByRole('button',{name:'Search',exact:true}).click();const add=page.locator(`[data-remote-add="${id}"]`);await add.waitFor();await add.click();await settled(page);await page.locator(`[data-remote-remove="${id}"]`).waitFor();}
try{
 replicas=ports.map(launch);await Promise.all(ports.map(healthy));modelHealth=await(await fetch(`http://127.0.0.1:${ports[0]}/health`)).json();
 relay=createServer((req,res)=>{const target=next++%2;replicaHits[target]++;const upstream=requestHttp({host:'127.0.0.1',port:ports[target],path:req.url,method:req.method,headers:req.headers},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});upstream.on('error',()=>{res.writeHead(503,{'Content-Type':'application/json'});res.end('{"detail":"API unavailable"}');});req.pipe(upstream);});
 await new Promise(resolve=>relay.listen(relayPort,'127.0.0.1',resolve));
 ui=createFrontendServer({root:resolve(repo,'frontend/prototype/dist'),apiBase:`http://127.0.0.1:${relayPort}`});await new Promise(resolve=>ui.listen(uiPort,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true});
 const aContext=await browser.newContext({viewport:{width:1280,height:900}});
 const bContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const a=await aContext.newPage(),b=await bContext.newPage();
 for(const page of [a,b]){page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.dismiss());}
 await a.goto(base);await a.getByRole('link',{name:'Start together',exact:false}).first().click();
 await a.getByRole('button',{name:'Start together',exact:true}).click();await a.locator('#remote-invite').waitFor();
 await a.getByRole('link',{name:'Skip to your reading desk'}).focus();await a.keyboard.press('Enter');assert.equal(await a.locator('#remote-main').evaluate(node=>node===document.activeElement),true);
 const invite=await a.locator('#remote-invite').inputValue(),returnA=await a.locator('#remote-return').inputValue();
 assert(!invite.includes('w_')&&!invite.includes('a=')&&!new URL(invite).searchParams.has('reader'));
 assert.notEqual(invite,returnA);
 const freshContext=await browser.newContext();const fresh=await freshContext.newPage();await fresh.goto(returnA);await fresh.locator('#remote-invite').waitFor();assert.equal(await fresh.locator('#remote-invite').inputValue(),invite);await freshContext.close();
 checks.push('Private owner return link reconstructs the same invitation from fresh browser storage; skip link preserves role');await shot(a,'01-invite-desktop');
 await b.goto(invite);await b.getByRole('heading',{name:'You’re Reader B',exact:true}).waitFor();
 await b.locator('#remote-invite').waitFor({state:'detached'});
 assert(await b.locator('body').evaluate(body=>body.scrollWidth<=innerWidth));await shot(b,'02-join-mobile');
 checks.push('Public homepage → Start together → private invitation → separate mobile Reader B');
 await pick(a,ids[0][0]);
 let releasePoll,capturePoll;const pollGate=new Promise(resolve=>releasePoll=resolve),pollCaptured=new Promise(resolve=>capturePoll=resolve);let didHold=false;
 await a.route('**/api/sessions/current',async route=>{if(route.request().method()==='GET'&&!didHold){didHold=true;const response=await route.fetch();capturePoll();await pollGate;await route.fulfill({response});}else await route.continue();});
 await pollCaptured;await pick(a,ids[0][1]);releasePoll();await delay(200);assert.equal(await a.locator('[data-remote-remove]').count(),2);await a.unroute('**/api/sessions/current');
 checks.push('A delayed older poll cannot overwrite a newer saved selection');
 await a.reload();for(const id of ids[0].slice(0,2))await a.locator(`[data-remote-remove="${id}"]`).waitFor();
 for(const id of ids[0].slice(2))await pick(a,id);
 await a.getByRole('button',{name:'These are my five — I’m ready'}).click();await settled(a);
 await a.getByRole('heading',{name:'Your five are ready'}).waitFor();
 await a.close();
 for(const id of ids[1].slice(0,2))await pick(b,id);
 checks.push('Reader A saves five and leaves; Reader B starts later; refresh retains partial picks');
 await stop(replicas[0]);replicas[0]=launch(ports[0]);await healthy(ports[0]);
 await b.reload();for(const id of ids[1].slice(0,2))await b.locator(`[data-remote-remove="${id}"]`).waitFor();
 for(const id of ids[1].slice(2))await pick(b,id);
 await bContext.setOffline(true);await b.getByRole('button',{name:'These are my five — I’m ready'}).click();await b.locator('#remote-feedback').filter({hasText:'Connection interrupted. Your saved books are safe. Reconnect and try again.'}).waitFor();assert.equal(await b.getByRole('heading',{name:'Your five are ready',exact:true}).count(),0);
 await bContext.setOffline(false);await b.locator('#remote-feedback').filter({hasText:'Connected. Your progress is saved.'}).waitFor();
 await b.getByRole('button',{name:'These are my five — I’m ready'}).click();await settled(b);
 checks.push('Offline readiness shows recoverable failure, keeps saved picks, and succeeds after reconnect');
 await b.locator('.remote-result').first().waitFor();assert.equal(await b.locator('.remote-result').count(),5);
 const resumed=await aContext.newPage();resumed.on('pageerror',error=>errors.push(error.message));await resumed.goto(returnA);await resumed.locator('.remote-result').first().waitFor();
 assert.deepEqual(await resumed.locator('.remote-result h3').allTextContents(),await b.locator('.remote-result h3').allTextContents());
 const titles=await b.locator('.remote-result h3').allTextContents();
 checks.push('Alternating backend replicas + replica restart retain progress and return identical shared shortlist');
 await resumed.getByRole('button',{name:'Explore Taste Galaxy'}).click();await resumed.locator('#remote-map svg').first().waitFor();await shot(resumed,'03-shared-galaxy');
 await resumed.getByRole('button',{name:'Close Taste Galaxy'}).click();
 for(const page of [resumed,b])for(let rank=1;rank<=5;rank++){
  await page.locator(`#remote-book-${rank}`).getByRole('button',{name:rank===2?'Yes':'No',exact:true}).click();await settled(page);
 }
 await b.getByRole('heading',{name:titles[1],exact:true}).first().waitFor();
 await resumed.reload();await resumed.getByRole('heading',{name:titles[1],exact:true}).first().waitFor();
 assert.equal(await resumed.locator('.remote-outcome h2').textContent(),await b.locator('.remote-outcome h2').textContent());
 assert(await b.locator('body').evaluate(body=>body.scrollWidth<=innerWidth));await shot(b,'04-shared-result-mobile');
 checks.push('Independent votes produce same highest-ranked mutual yes; final result survives refresh; no mobile horizontal overflow');
 // A duplicate invitation preserves the existing role and answers.
 const duplicate=await bContext.newPage();await duplicate.goto(invite);await duplicate.locator('.remote-result').first().waitFor();assert.equal(await duplicate.locator('fieldset[disabled]').count(),5);
 await duplicate.goto(`${base}/a/?api=1&remote=1#reader=invalid`);await duplicate.getByText('This private link is invalid. Ask your friend for a new invitation.',{exact:true}).waitFor();
 await duplicate.goto(`${base}/a/?api=1&remote=1#reader=${'x'.repeat(43)}`);await duplicate.getByText(/This private link is invalid or has expired/).first().waitFor();
 assert.equal(await duplicate.evaluate(()=>JSON.parse(localStorage.getItem('tastebridge:remote:v1')).token),new URL(invite).hash.slice('#reader='.length));
 await duplicate.goto(`${base}/a/?api=1&remote=1`);await duplicate.locator('.remote-result').first().waitFor();
 checks.push('Duplicate invitation resumes Reader B; malformed and unknown invitations show recovery without losing the remembered pair');
 // Existing same-device actual entry: use the bundled/verified example and Galaxy.
 const local=await aContext.newPage();local.on('pageerror',error=>errors.push(error.message));
 await local.goto(`${base}/a/?api=1`);const example=real?local.getByRole('button',{name:'Try two fantasy readers',exact:true}):local.locator('#demo');await example.waitFor();
 await example.click();
 await local.locator('#nav-results').waitFor();await local.waitForFunction(()=>document.querySelector('#nav-results')?.getAttribute('aria-current')==='page');
 await local.locator('[data-result]').first().click();await local.locator('[data-vote="a:yes"]').click();await local.locator('[data-vote="b:yes"]').click();await local.locator('#confirm-choice').click();await local.getByRole('heading',{name:'Chosen together',exact:true}).waitFor();await local.locator('#return-to-results').click();
 checks.push('Existing same-device verified example, both reader votes and explicit shared choice work through current UI');await shot(local,'05-same-device');
 assert.deepEqual(errors,[]);assert(replicaHits.every(count=>count>10));
 await writeFile(resolve(evidence,'result.json'),JSON.stringify({passed:true,model:meta.model_version,artifactFingerprint:modelHealth.artifact_fingerprint,frontendRelease:JSON.parse(await readFile(resolve(repo,'frontend/prototype/release.json'))).versions[0].sha256,numBooks:books.length,database:database.startsWith('postgres')?'PostgreSQL':'SQLite',replicaHits,checks,browserErrors:errors},null,2)+'\n');
 console.log(JSON.stringify({passed:true,model:meta.model_version,numBooks:books.length,replicaHits,checks,browserErrors:errors},null,2));
}finally{
 await browser?.close();ui?.closeAllConnections();await new Promise(resolve=>ui?.close(resolve)||resolve());relay?.closeAllConnections();await new Promise(resolve=>relay?.close(resolve)||resolve());await Promise.all(replicas.map(stop));
}
