import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {convergenceArt,welcomeHTML,startBookshopEffects,returnedShelfHTML} from '../src/a/desk-bookshop.mjs';

test('the welcome has one start action, discloses fixtures and stays compact for returning readers',()=>{
 const fresh=welcomeHTML({api:true,fixture:true});
 assert.equal((fresh.match(/id="shop-start"/g)||[]).length,1);
 assert.match(fresh,/52-book sample model/);
 assert.match(fresh,/data-shop-action="how"/);
 const resumed=welcomeHTML({engaged:true,api:true,fixture:true});
 assert(!resumed.includes('shop-start'));assert(!resumed.includes('convergence-art'));
 assert.match(resumed,/id="page-title"/);
 assert(!welcomeHTML({api:true}).includes('52-book'));
});

test('explanatory artwork is bounded, accessible and self-contained rather than model evidence',()=>{
 const art=convergenceArt();assert(Buffer.byteLength(art)<20000);
 assert.match(art,/aria-labelledby="convergence-title convergence-desc"/);
 assert.match(art,/not a recommendation/);
 assert(!/https?:|<image|<script|<foreignObject/.test(art));
});

test('the process diagram names both inputs and output without inventing books or model results',()=>{
 const art=convergenceArt();
 for(const text of ['Reader 1','Reader 2','Shared shortlist','5 suggestions','5 favorites'])assert(art.includes(text));
 assert.match(art,/role="img" aria-labelledby="convergence-title convergence-desc"/);
 assert(!/replay|weave-book|book-title|bridge-edge/.test(art));
 assert(art.indexOf('Reader 1')<art.indexOf('Shared shortlist'));
});

test('the results echo uses only returned books in their ranked order and adds no competing controls',()=>{
 const books=Array.from({length:7},(_,i)=>({book:{id:`candidate-${i}`,title:`Actual ${i}`}})),seen=[];
 const html=returnedShelfHTML(books,(book,options)=>{seen.push(book.id);assert.equal(options.compact,true);return `<i>${book.title}</i>`;});
 assert.deepEqual(seen,books.slice(0,5).map(result=>result.book.id));
 assert.match(html,/aria-hidden="true"/);assert(!/<button|tabindex|href=/.test(html));
 assert.equal(returnedShelfHTML([],()=>assert.fail('Empty results must not paint books')),'');
});

test('scroll paint is coalesced, clamped and removable, without reading or writing content visibility',()=>{
 const handlers=new Map(),frames=[],classes=[],progress=[];
 const win={scrollY:200,innerHeight:600,addEventListener:(name,fn,options)=>{assert.equal(options.passive,true);handlers.set(name,fn);},removeEventListener:(name,fn)=>{assert.equal(handlers.get(name),fn);handlers.delete(name);},requestAnimationFrame:fn=>frames.push(fn)};
 const doc={documentElement:{scrollHeight:1000,classList:{toggle:(name,on)=>classes.push([name,on])},style:{setProperty:(name,value)=>progress.push([name,value])}}};
 const cleanup=startBookshopEffects({window:win,document:doc});
 assert.equal(handlers.size,1);assert.deepEqual(progress.at(-1),['--reading-progress','0.5']);
 handlers.get('scroll')();handlers.get('scroll')();assert.equal(frames.length,1);
 win.scrollY=900;frames.pop()();assert.deepEqual(progress.at(-1),['--reading-progress','1']);
 win.scrollY=0;handlers.get('scroll')();frames.pop()();assert.deepEqual(classes.at(-1),['shop-scrolled',false]);
 cleanup();assert.equal(handlers.size,0);
});

test('slash shortcut reaches selection search without stealing typing or dialog keys',()=>{
 const source=readFileSync(new URL('../src/a/app.mjs',import.meta.url),'utf8');
 const start=source.lastIndexOf("document.addEventListener('keydown',"),end=source.indexOf("\nif(['/s','/join','/mine']",start);
 assert(start>=0&&end>start);let handler,focused=0,dialog=false,disabled=false;
 const context={state:{stage:'select'},document:{addEventListener:(_name,fn)=>handler=fn,querySelector:()=>dialog},$:()=>({disabled}),focusCatalogueSearch:()=>focused++};
 runInNewContext(source.slice(start,end),context);
 const event=(typing=false)=>({key:'/',target:{closest:()=>typing},preventDefault(){this.prevented=true;}});
 const yes=event();handler(yes);assert.equal(focused,1);assert(yes.prevented);
 handler(event(true));dialog=true;handler(event());dialog=false;disabled=true;handler(event());
 disabled=false;context.state.stage='results';handler(event());assert.equal(focused,1);
});

test('mobile shortlist follows the desktop ready and pending state',()=>{
 const source=readFileSync(new URL('../src/a/app.mjs',import.meta.url),'utf8');
 const start=source.indexOf('function applyBusyState(){'),end=source.indexOf('async function connectApi(){',start);
 const desktop={},mobile={};
 const context={state:{a:Array(5),b:Array(5),pending:false,picking:false},apiConnection:{pending:false},
  $:selector=>selector==='#nav-results'?desktop:null,$$:selector=>selector==='[data-shop-action="results"]'?[mobile]:[]};
 runInNewContext(source.slice(start,end),context);
 context.applyBusyState();assert.equal(desktop.disabled,false);assert.equal(mobile.disabled,false);
 context.state.pending=true;context.applyBusyState();assert.equal(desktop.disabled,true);assert.equal(mobile.disabled,true);
 context.state.pending=false;context.state.b=[];context.applyBusyState();assert.equal(mobile.disabled,true);
});

test('mobile navigation closes before delegating to an already active shortlist',()=>{
 const source=readFileSync(new URL('../src/a/app.mjs',import.meta.url),'utf8');
 const start=source.indexOf('function bindBookshop(){'),end=source.indexOf('function journeyProgressHTML(){',start);
 const menu={open:true,removeAttribute(name){assert.equal(name,'open');this.open=false;}},button={dataset:{shopAction:'results'}},motion={};let navigated=0;
 const context={state:{stage:'results'},syncMotionControl(){},$:selector=>({'#motion-toggle':motion,'.mobile-navigation':menu,'#nav-results':{click(){assert.equal(menu.open,false);navigated++;}}}[selector]??null),$$:()=>[button]};
 runInNewContext(source.slice(start,end),context);context.bindBookshop();button.onclick();assert.equal(navigated,1);
});

test('verified catalogue entry is opt-in, names both shelves and explains loading or retry',()=>{
 const landing=welcomeHTML({api:true,showcase:true});
 assert.match(landing,/id="showcase-pair"/);
 assert.match(landing,/mythic fantasy/);
 assert.match(landing,/epic fantasy/);
 assert.match(welcomeHTML({api:true,connecting:true}),/Connecting to the book catalogue/);
 assert.match(welcomeHTML({api:true,disconnected:true}),/Retry connection below/);
 assert.match(landing,/5,000-book Goodreads/);
 assert.match(welcomeHTML({showcase:true,loadingExample:true}),/Loading both example shelves/);
 assert.match(welcomeHTML({showcase:true,exampleFailed:true}),/Try again or choose your own books/);
 for(const opts of [{},{api:true},{api:true,fixture:true},{engaged:true,showcase:true}]){
  assert.doesNotMatch(welcomeHTML(opts),/id="showcase-pair"|5,000-book Goodreads/);
 }
});

test('public entry offers its own 23-book example and manual selection above the shelves',()=>{
 const entry=welcomeHTML();
 assert.match(entry,/Offline sample · 23 books/);
 assert.match(entry,/id="offline-example"/);
 assert.match(entry,/id="shop-start"/);
 assert.match(entry,/data-cover="mistborn"/);
 assert.match(entry,/data-cover="gone-girl"/);
 for(const opts of [{api:true},{api:true,fixture:true},{api:true,showcase:true},{engaged:true}]){
  assert(!welcomeHTML(opts).includes('id="offline-example"'));
 }
});

test('one-device entry remains primary without a working secure shared store',()=>{
 for(const opts of [{api:true},{api:true,fixture:true},{api:true,showcase:true}]){
  const page=welcomeHTML(opts);
  assert.match(page,/id="shop-start" class="primary"/);
  assert.doesNotMatch(page,/href="\/s"|Start together/);
 }
 const remote=welcomeHTML({api:true,remoteReady:true});
 assert.match(remote,/href="\/s">Start together/);
 assert.match(remote,/id="shop-start" class="secondary"/);
});
