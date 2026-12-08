// Actual public entry point, independent browser storage, two alternating replicas.
// npm install --prefix .integration-runtime/browser playwright@1.65.2
// .integration-runtime/browser/node_modules/.bin/playwright install chromium
// SESSION_DATABASE_URL=postgresql://... node frontend/prototype/tools/remote-browser.mjs
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {openSync} from 'node:fs';
import {createServer,request as requestHttp} from 'node:http';
import {readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {kubernetesReview} from './kubernetes-remote.mjs';
import {createFrontendServer} from '../scripts/serve.mjs';

const repo=resolve(import.meta.dirname,'../../..');
const {chromium}=await import(pathToFileURL(resolve(repo,'.integration-runtime/browser/node_modules/playwright/index.mjs')));
const evidence=resolve(repo,process.env.REMOTE_EVIDENCE_DIR||'.integration-runtime/remote-evidence');await mkdir(evidence,{recursive:true});await rm(resolve(evidence,'result.json'),{force:true});
const artifacts=process.env.ARTIFACT_DIR||resolve(repo,'src/backend/sample_artifacts');
const books=JSON.parse(await readFile(resolve(artifacts,'books.json')));
const meta=JSON.parse(await readFile(resolve(artifacts,'meta.json')));
const real=meta.model_version==='b2-als-gr-317756d1a1ad';
const ids=real?[['1540236','113603','1322146','902304','3921305'],['1466917','8134945','171715','1476156','2502879']]:[['w_1001','w_1002','w_1003','w_1004','w_1005'],['w_2001','w_2002','w_2003','w_2004','w_2005']];
const build=spawnSync(process.execPath,[resolve(repo,'frontend/prototype/scripts/build-prototype.mjs')],{cwd:repo,stdio:'inherit'});assert.equal(build.status,0,'Build current source before browser verification');
const database=process.env.SESSION_DATABASE_URL||resolve(repo,'.integration-runtime/browser-sessions.sqlite3');
const ports=[Number(process.env.REMOTE_API_PORT||19216),Number(process.env.REMOTE_API_PORT||19216)+1];
const relayPort=Number(process.env.REMOTE_RELAY_PORT||19218),uiPort=Number(process.env.REMOTE_UI_PORT||14276);
const external=process.env.REMOTE_BASE_URL||null;
const base=external||`http://127.0.0.1:${uiPort}`;
const kube=external?kubernetesReview():null;
if(external){assert(kube,'External tests require the isolated kind harness');assert(['127.0.0.1','localhost'].includes(new URL(base).hostname));}
let replicas=[],browser,ui,relay,next=0,modelHealth;const replicaHits=[0,0];const checks=[],errors=[];
function launch(port){return spawn(resolve(repo,'src/backend/.venv/bin/python'),['-m','uvicorn','app.main:app','--host','127.0.0.1','--port',String(port),'--no-access-log'],{cwd:resolve(repo,'src/backend'),env:{...process.env,ARTIFACT_DIR:artifacts,SESSION_DATABASE_URL:database,FEEDBACK_PATH:resolve(repo,'.integration-runtime/browser-feedback.jsonl')},stdio:['ignore',openSync(resolve(evidence,`api-${port}.log`),'a'),openSync(resolve(evidence,`api-${port}.log`),'a')]});}
async function healthy(port){for(let i=0;i<100;i++){const child=replicas[ports.indexOf(port)];if(child?.exitCode!==null&&child?.exitCode!==undefined)throw Error(`Test API ${port} exited before health check`);try{if((await fetch(`http://127.0.0.1:${port}/health`)).ok)return;}catch{}await delay(100);}throw Error(`API ${port} did not start`);}
async function stop(child){if(!child||child.exitCode!==null)return;child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));}
async function settled(page){await page.waitForFunction(()=>!document.querySelector('#remote-feedback')?.textContent.includes('Saving'));}
async function shot(page,name){await page.screenshot({path:resolve(evidence,`${name}.png`),fullPage:true,mask:[page.locator('#remote-invite:visible'),page.locator('#remote-return:visible')]});}
async function pick(page,id){const book=books.find(b=>b.book_id===id);assert(book,`missing ${id}`);await page.getByLabel('Find a favorite').fill(book.title.slice(0,100));await page.locator('#remote-search-form').getByRole('button',{name:'Search',exact:true}).click();const add=page.locator(`[data-remote-add="${id}"]`);await add.waitFor();await add.click();await settled(page);await page.locator(`[data-remote-remove="${id}"]`).waitFor();}
try{
 if(external){await kube.validate();modelHealth=await(await fetch(base+'/api/health')).json();}
 else{
 replicas=ports.map(launch);await Promise.all(ports.map(healthy));modelHealth=await(await fetch(`http://127.0.0.1:${ports[0]}/health`)).json();
 relay=createServer((req,res)=>{const target=next++%2;replicaHits[target]++;const upstream=requestHttp({host:'127.0.0.1',port:ports[target],path:req.url,method:req.method,headers:req.headers},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});upstream.on('error',()=>{res.writeHead(503,{'Content-Type':'application/json'});res.end('{"detail":"API unavailable"}');});req.pipe(upstream);});
 await new Promise((resolve,reject)=>{relay.once('error',reject);relay.listen(relayPort,'127.0.0.1',resolve);});
 ui=createFrontendServer({root:resolve(repo,'frontend/prototype/dist'),apiBase:`http://127.0.0.1:${relayPort}`});await new Promise((resolve,reject)=>{ui.once('error',reject);ui.listen(uiPort,'127.0.0.1',resolve);});
 }
 const servedFrontendHash=createHash('sha256').update(await(await fetch(base+'/a/?api=1')).text()).digest('hex');
 assert.equal(servedFrontendHash,JSON.parse(await readFile(resolve(repo,'frontend/prototype/release.json'))).versions[0].sha256,'Browser target must serve the current built source');
 assert.equal(modelHealth.num_books,books.length);
 browser=await chromium.launch({headless:true});
 const aContext=await browser.newContext({viewport:{width:1280,height:900},permissions:['clipboard-read','clipboard-write']});
 const bContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const a=await aContext.newPage(),b=await bContext.newPage();
 for(const page of [a,b]){page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.dismiss());}
 const ordinaryContext=await browser.newContext();const ordinary=await ordinaryContext.newPage();
 await ordinary.route('**/api/ready',route=>route.fulfill({json:{status:'ok',sessions:'disabled'}}));
 const gatedHome=ordinary.waitForResponse(response=>new URL(response.url()).pathname==='/api/ready');
 await ordinary.goto(base);await gatedHome;
 await ordinary.getByRole('button',{name:'Use one device',exact:true}).waitFor();
 assert.equal(await ordinary.getByRole('link',{name:'Start together',exact:false}).count(),0);
 await ordinary.goto(new URL('/s',base).href);
 await ordinary.getByText('This build currently supports one-device reading.',{exact:true}).waitFor();
 assert.equal(await ordinary.getByRole('button',{name:'Start and invite a friend',exact:true}).count(),0);
 await ordinary.getByRole('link',{name:'Open the one-device desk',exact:true}).click();
 await ordinary.getByRole('button',{name:'Use one device',exact:true}).waitFor();
 await ordinaryContext.close();
 checks.push('With shared storage disabled, the connected landing keeps the one-device flow and direct /s has a working way back');
 await a.goto(base);await a.getByRole('link',{name:'Start together',exact:false}).first().click();
 await a.getByRole('button',{name:'Start and invite a friend',exact:true}).click();await a.locator('#remote-invite').waitFor({state:'attached'});
 await a.getByRole('link',{name:'Skip to your reading desk'}).focus();await a.keyboard.press('Enter');assert.equal(await a.locator('#remote-main').evaluate(node=>node===document.activeElement),true);
 const invite=await a.locator('#remote-invite').inputValue(),returnA=await a.locator('#remote-return').inputValue();
 assert.equal(new URL(invite).pathname,'/join');assert.equal(new URL(invite).hash.length,23);assert.equal(new URL(a.url()).hash,'');
 assert(!invite.includes('w_')&&!invite.includes('a=')&&!new URL(invite).searchParams.has('reader'));
 assert.notEqual(invite,returnA);assert.equal(new URL(returnA).pathname,'/mine');
 // A previously issued invitation can be reopened during a rollout or rollback.
 const pausedContext=await browser.newContext();
 const paused=await pausedContext.newPage();
 let storeState='disabled',sessionRequests=0;
 await paused.route('**/api/ready',route=>{
  if(storeState==='ready')return route.continue();
  if(storeState==='unavailable')return route.fulfill({status:503,json:{detail:'Database unavailable'}});
  return route.fulfill({json:{status:'ok',sessions:'disabled'}});
 });
 await paused.route('**/api/sessions/**',route=>{sessionRequests++;return route.continue();});
 await paused.goto(invite);
 await paused.getByText('This build currently supports one-device reading.',{exact:true}).waitFor();
 await paused.getByRole('link',{name:'Open the one-device desk'}).waitFor();
 assert.equal(new URL(paused.url()).hash,'');
 await paused.reload();
 await paused.getByText('Keep your link. You can reopen this desk when shared reading is available.').waitFor();
 assert.equal(sessionRequests,0,'A disabled store must not receive a reader capability');
 storeState='unavailable';
 await paused.getByRole('button',{name:'Try again'}).click();
 await paused.getByText('The shared desk is temporarily unavailable.',{exact:true}).waitFor();
 assert.equal(sessionRequests,0);
 storeState='ready';
 await paused.getByRole('heading',{name:'Find a book together.',exact:true}).waitFor();
 assert.equal(await paused.locator('#remote-invite').count(),0,'Reopen the invited reader’s side');
 await pausedContext.close();
 checks.push('An existing invitation remains recoverable across a disabled rollout and reload; requests resume on the correct side once storage is ready');
 const mobileOwnerContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const mobileOwner=await mobileOwnerContext.newPage();await mobileOwner.goto(returnA);await mobileOwner.locator('#remote-invite').waitFor({state:'attached'});await shot(mobileOwner,'00-invite-mobile');await mobileOwnerContext.close();
 await a.getByRole('button',{name:'Copy invite',exact:true}).click();assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),invite);
 const ownInvite=await aContext.newPage();await ownInvite.goto(invite);await ownInvite.locator('#remote-resume-own').waitFor();assert.equal(new URL(ownInvite.url()).hash,'');await ownInvite.reload();await ownInvite.locator('#remote-resume-own').waitFor();await ownInvite.locator('#remote-resume-own').click();await ownInvite.locator('#remote-invite').waitFor({state:'attached'});assert.equal(await ownInvite.locator('#remote-return').inputValue(),returnA);await ownInvite.close();
 const otherSide=await aContext.newPage();await otherSide.goto(invite);await otherSide.locator('#remote-join-other').click();await otherSide.getByRole('heading',{name:'Find a book together.',exact:true}).waitFor();await otherSide.getByText('Keep your friend’s invitation. Open it again to return, even in another browser.',{exact:true}).waitFor();await otherSide.reload();await otherSide.getByRole('heading',{name:'Find a book together.',exact:true}).waitFor();assert.equal(await otherSide.evaluate(()=>JSON.parse(localStorage.getItem('tastebridge:remote:v1')).token),new URL(returnA).hash.slice(1));await otherSide.close();
 checks.push('Copy invite copies the full compact link; same-browser invitation guard and per-tab roles preserve the owner’s desk');
 const freshContext=await browser.newContext();const fresh=await freshContext.newPage();await fresh.goto(returnA);await fresh.locator('#remote-invite').waitFor({state:'attached'});assert.equal(await fresh.locator('#remote-invite').inputValue(),invite);await freshContext.close();
 checks.push('Private owner return link reconstructs the same invitation from fresh browser storage; skip link preserves role');await shot(a,'01-invite-desktop');
 await b.goto(invite);await b.getByRole('heading',{name:'Find a book together.',exact:true}).waitFor();
 await b.locator('#remote-invite').waitFor({state:'detached'});
 assert(await b.locator('body').evaluate(body=>body.scrollWidth<=innerWidth));assert((await b.locator('#remote-search').boundingBox()).y<420,'Mobile search belongs in the first viewport');assert(await b.locator('#remote-search').evaluate(node=>parseFloat(getComputedStyle(node).fontSize)>=16));await shot(b,'02-join-mobile');
 checks.push('Public homepage → Start together → private invitation → separate mobile Reader B');
 await a.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(Error('test clipboard restriction'))}}));
 await a.locator('#remote-return-section summary').click();await a.locator('#remote-copy-return').click();await a.locator('#remote-copy-text').waitFor();assert.equal(new URL(await a.locator('#remote-copy-text').inputValue()).pathname,'/mine');
 await pick(b,ids[1][0]);await a.locator('.remote-progress>div').nth(1).filter({hasText:'1/5 favorites'}).waitFor();assert(await a.locator('#remote-copy-text').evaluate(node=>node===document.activeElement&&node.selectionEnd===node.value.length));await a.locator('#remote-copy-done').click();await a.locator('#remote-return-section summary').click();await b.locator(`[data-remote-remove="${ids[1][0]}"]`).click();await settled(b);
 await pick(a,ids[0][0]);
 checks.push('Clipboard denial has a selectable manual fallback; a friend-progress refresh preserves focus and selection');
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
 if(kube){await kube.crossRead(new URL(returnA).hash.slice(1),new URL(invite).hash.slice(1));await kube.restart();}
 else{await stop(replicas[0]);replicas[0]=launch(ports[0]);await healthy(ports[0]);}
 await b.reload();for(const id of ids[1].slice(0,2))await b.locator(`[data-remote-remove="${id}"]`).waitFor();
 for(const id of ids[1].slice(2))await pick(b,id);
 await bContext.setOffline(true);await b.getByRole('button',{name:'These are my five — I’m ready'}).click();await b.locator('#remote-feedback').filter({hasText:'Connection interrupted. Your saved books are safe. Reconnect and try again.'}).waitFor();assert.equal(await b.getByRole('heading',{name:'Your five are ready',exact:true}).count(),0);
 await bContext.setOffline(false);await b.locator('#remote-retry').waitFor({state:'detached'});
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
  await page.locator(`#remote-book-${rank}`).getByRole('button',{name:rank===2?'Yes':'No',exact:true}).click();assert.equal(await page.locator(`#remote-book-${rank} fieldset[disabled]`).count(),0,'Selecting an answer must not commit it');await page.locator(`#remote-book-${rank}`).getByText('Not saved yet. Only a book you both mark Yes can be your match.',{exact:true}).waitFor();if(page===resumed&&rank===1)await shot(page,'06-draft-answer');await page.locator(`#remote-book-${rank} [data-remote-save]`).click();await settled(page);
 }
 await b.getByRole('heading',{name:titles[1],exact:true}).first().waitFor();
 await resumed.reload();await resumed.getByRole('heading',{name:titles[1],exact:true}).first().waitFor();
 assert.equal(await resumed.locator('.remote-outcome h2').textContent(),await b.locator('.remote-outcome h2').textContent());
 assert(await b.locator('body').evaluate(body=>body.scrollWidth<=innerWidth));await shot(b,'04-shared-result-mobile');
 checks.push('Independent votes produce same highest-ranked mutual yes; final result survives refresh; no mobile horizontal overflow');
 // A duplicate invitation preserves the existing role and answers.
 const duplicate=await bContext.newPage();await duplicate.goto(invite);await duplicate.locator('.remote-result').first().waitFor();assert.equal(await duplicate.locator('fieldset[disabled]').count(),5);
 await duplicate.goto(`${base}/a/?api=1&remote=1#reader=invalid`);await duplicate.getByText('Part of this link is missing. Open the complete link from your friend’s message.',{exact:true}).waitFor();
 await duplicate.goto(`${base}/a/?api=1&remote=1#reader=${'x'.repeat(43)}`);await duplicate.getByText(/This link was not found/).first().waitFor();
 assert.equal(await duplicate.evaluate(()=>JSON.parse(localStorage.getItem('tastebridge:remote:v1')).token),new URL(invite).hash.slice(1));
 await duplicate.goto(`${base}/a/?api=1&remote=1`);await duplicate.locator('.remote-result').first().waitFor();
 checks.push('Duplicate invitation resumes Reader B; malformed and unknown invitations show recovery without losing the remembered pair');
 // Truncated links must not become a new desk, and old long invitations still work.
 await duplicate.goto(`${base}/join`);await duplicate.getByRole('heading',{name:'Check your invitation',exact:true}).waitFor();assert.equal(await duplicate.locator('#remote-create').count(),0);await duplicate.locator('#remote-resume-own').click();await duplicate.locator('.remote-result').first().waitFor();await duplicate.goto(base+'/mine');await duplicate.getByText('Part of your return link is missing. Open the full private link you saved.',{exact:true}).waitFor();assert.equal(await duplicate.locator('#remote-create').count(),0);await duplicate.locator('#remote-resume-own').click();await duplicate.locator('.remote-result').first().waitFor();
 const legacyOwner=randomBytes(32).toString('base64url'),legacy=await(await fetch(base+'/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({owner:legacyOwner})})).json();const legacyInvite=createHash('sha256').update(`tastebridge:friend:v1:${legacyOwner}`).digest('base64url');assert.equal(legacyInvite.length,43);assert.equal(legacy.invitation.length,22);
 const legacyContext=await browser.newContext();const oldLink=await legacyContext.newPage();await oldLink.goto(`${base}/a/?api=1&remote=1#reader=${legacyInvite}`);await oldLink.getByRole('heading',{name:'Find a book together.',exact:true}).waitFor();await legacyContext.close();
 const otherOwnerTab=await aContext.newPage();await otherOwnerTab.goto(`${base}/mine#${legacyOwner}`);await otherOwnerTab.locator('#remote-invite').waitFor({state:'attached'});await otherOwnerTab.reload();await otherOwnerTab.locator('#remote-invite').waitFor({state:'attached'});assert.equal(await otherOwnerTab.evaluate(()=>JSON.parse(localStorage.getItem('tastebridge:remote:v1')).token),new URL(returnA).hash.slice(1));await otherOwnerTab.close();
 checks.push('Bare /join reports a missing invitation without creating/resuming the wrong desk; legacy 43-character URLs still join');
 // Offline joining scrubs the URL immediately, yet reload can recover its credential.
 const delayedContext=await browser.newContext();const delayed=await delayedContext.newPage();await delayed.route('**/api/sessions/current',route=>route.abort('internetdisconnected'));await delayed.goto(invite);await delayed.locator('#remote-feedback').filter({hasText:'Connection interrupted'}).waitFor();assert.equal(new URL(delayed.url()).hash,'');assert.equal(await delayed.locator('.remote-progress').count(),0);assert.equal(await delayed.locator('[data-remote-add]').count(),0);assert.equal(await delayed.locator('#remote-create').count(),0);await delayed.getByRole('heading',{name:'Opening your books…',exact:true}).waitFor();await delayed.unroute('**/api/sessions/current');await delayed.locator('.remote-result').first().waitFor();await delayedContext.close();
 const remembered=await duplicate.evaluate(()=>localStorage.getItem('tastebridge:remote:v1'));await duplicate.evaluate(()=>localStorage.setItem('tastebridge:remote:v1',JSON.stringify({token:'A'.repeat(43),pendingCreate:true,role:0})));let unexpectedCreate=0;await duplicate.route('**/api/sessions',route=>{unexpectedCreate++;return route.continue();});await duplicate.reload();await duplicate.locator('.remote-result').first().waitFor();assert.equal(unexpectedCreate,0);await duplicate.unroute('**/api/sessions');await duplicate.evaluate(value=>localStorage.setItem('tastebridge:remote:v1',value),remembered);
 const historyContext=await browser.newContext();const navigation=await historyContext.newPage();await navigation.goto(`${base}/join#${legacyInvite}`);await navigation.locator('#remote-search').waitFor();await navigation.goto(`${base}/s#${new URL(invite).hash.slice(1)}`);await navigation.locator('.remote-result').first().waitFor();await navigation.goBack().catch(()=>{});await navigation.locator('#remote-search').waitFor();assert.equal(new URL(await navigation.locator('#remote-return').inputValue()).hash.slice(1),legacyInvite);await pick(navigation,ids[0][0]);await historyContext.close();
 checks.push('A second fragment invitation switches desks; Back restores the prior role and saves new picks to that desk');
 checks.push('Incoming links scrub before offline joins; pending credentials survive reload; tab roles do not inherit another desk’s pending-create flag');
 // A create that never reached the server must resume its idempotent operation.
 const recoveryContext=await browser.newContext({permissions:['clipboard-read','clipboard-write']});const recovery=await recoveryContext.newPage();recovery.on('pageerror',error=>errors.push(error.message));await recovery.goto(base+'/s');
 await recovery.route('**/api/sessions',route=>route.abort('internetdisconnected'));await recovery.getByRole('button',{name:'Start and invite a friend',exact:true}).click();await recovery.locator('#remote-feedback').filter({hasText:'Connection interrupted'}).waitFor();const pendingOwner=await recovery.evaluate(()=>JSON.parse(sessionStorage.getItem('tastebridge:remote:tab:v2')).token);await recovery.unroute('**/api/sessions');await recovery.reload();await recovery.locator('#remote-invite').waitFor({state:'attached'});assert.equal(new URL(await recovery.locator('#remote-return').inputValue()).hash.slice(1),pendingOwner);
 // A server-only transient outage has no browser online event.
 let missedPoll=false;await recovery.route('**/api/sessions/current',route=>{if(route.request().method()==='GET'&&!missedPoll){missedPoll=true;return route.abort('internetdisconnected');}return route.continue();});await recovery.locator('#remote-feedback').filter({hasText:'Connection interrupted'}).waitFor();await recovery.locator('#remote-retry').waitFor({state:'detached'});await recovery.unroute('**/api/sessions/current');
 await recovery.getByRole('button',{name:'Copy invite',exact:true}).click();const previousLink=await recovery.locator('#remote-return').inputValue();await recovery.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(Error('test clipboard restriction'))}}));await recovery.locator('#remote-return-section summary').click();await recovery.locator('#remote-copy-return').click();await recovery.locator('#remote-copy-text').waitFor();await recovery.getByText('Start a different pair',{exact:true}).click();await recovery.locator('#remote-new').click();await recovery.getByRole('button',{name:'Copy invite',exact:true}).waitFor();assert.notEqual(await recovery.locator('#remote-return').inputValue(),previousLink);assert(!await recovery.locator('#remote-copy-text').isVisible());assert(!(await recovery.content()).includes(previousLink));await recoveryContext.close();
 checks.push('Uncertain creation resumes after reload; polling clears recovered connection errors; new desks clear old copied/private-link state');
 // Existing same-device actual entry: use the bundled/verified example and Galaxy.
 const local=await aContext.newPage();local.on('pageerror',error=>errors.push(error.message));
 await local.goto(`${base}/a/?api=1`);const example=real?local.getByRole('button',{name:'Try two fantasy readers',exact:true}):local.locator('#demo');await example.waitFor();
 await example.click();
 await local.locator('#nav-results').waitFor();await local.waitForFunction(()=>document.querySelector('#nav-results')?.getAttribute('aria-current')==='page');
 await local.locator('[data-result]').first().click();await local.locator('[data-vote="a:yes"]').click();await local.locator('[data-vote="b:yes"]').click();await local.locator('#confirm-choice').click();await local.getByRole('heading',{name:'Chosen together',exact:true}).waitFor();await local.locator('#return-to-results').click();
 checks.push('Existing same-device verified example, both reader votes and explicit shared choice work through current UI');await shot(local,'05-same-device');
 assert.deepEqual(errors,[]);if(!kube)assert(replicaHits.every(count=>count>10));
 const kubernetes=kube?await kube.finish(new URL(returnA).hash.slice(1),new URL(invite).hash.slice(1)):null;
 if(kube)checks.push('Isolated Kubernetes: two replicas read the same state; PostgreSQL pod and both backend pods replaced; PVC retained; readiness 503 and liveness 200 during DB outage');
 await writeFile(resolve(evidence,'result.json'),JSON.stringify({passed:true,model:meta.model_version,artifactFingerprint:modelHealth.artifact_fingerprint,frontendRelease:servedFrontendHash,numBooks:books.length,database:kube||database.startsWith('postgres')?'PostgreSQL':'SQLite',replicaHits:kube?null:replicaHits,kubernetes,checks,browserErrors:errors},null,2)+'\n');
 console.log(JSON.stringify({passed:true,model:meta.model_version,numBooks:books.length,replicaHits:kube?null:replicaHits,kubernetes,checks,browserErrors:errors},null,2));
}catch(error){
 if(browser){let index=0;for(const context of browser.contexts())for(const page of context.pages()){
  try{await page.screenshot({path:resolve(evidence,`failure-${index}.png`),fullPage:true,mask:[page.locator('input:visible'),page.locator('textarea:visible')]});await writeFile(resolve(evidence,`failure-${index++}.txt`),(await page.locator('body').innerText()).replace(/https?:\/\/\S+/g,'[link omitted]'));}catch{}
 }}
 throw error;
}finally{
 await browser?.close();ui?.closeAllConnections();await new Promise(resolve=>ui?.close(resolve)||resolve());relay?.closeAllConnections();await new Promise(resolve=>relay?.close(resolve)||resolve());await Promise.all(replicas.map(stop));
}
