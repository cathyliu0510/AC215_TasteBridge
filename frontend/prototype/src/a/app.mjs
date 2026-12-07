import {startRemote} from './desk-remote.mjs';
import {remoteAvailability} from './desk-remote-availability.mjs';
import {shopBrand,welcomeHTML,howItWorksHTML,startBookshopEffects,returnedShelfHTML} from './desk-bookshop.mjs';
import {CATALOG,DEMO,byId,recommend,sessionFromURL,seedQuery} from './shared/engine.mjs';
import {enableApiCatalogue} from './shared/catalog.mjs';
import {ApiDesk,API_SAMPLE,connectedExample} from './desk-api.mjs';
import {$,$$,escape,svg,bookTile,bindDialog,toast,makeRecorder,motionPreference,setMotion} from './shared/ui.mjs';
import {DeskGalaxy} from './desk-galaxy.mjs';
import {reconcileRanking} from './desk-ranking.mjs';
import {installBridge} from './shared/bridge.mjs';
import {bothWilling,clearDecision,voteFor,confirmChoice,deferChoice,nextReader,turnOutcome,undoReaderVote} from './desk-decision.mjs';
import {turnCardHTML,voteReceiptHTML,bindTurnDrag,animateCardVote} from './desk-turn-card.mjs';
import {readingShelf,readerName,catalogueSelection,readerEvidenceHTML,shortlistCardHTML} from './desk-presentation.mjs';
import {themeFavorites,favoriteReferences,shortlistText,copyShortlistText,sampleFit} from './desk-interactions.mjs';
import {createDeskSessionStore,restoreDeskDecision} from './desk-session.mjs';
import {matchesBookSearch} from './desk-search.mjs';
import {reviewProgress,visibleReviews,toggleComparison,reconcileComparison,pairReviewHTML,comparisonTrayHTML,comparisonHTML} from './desk-pair-review.mjs';

document.documentElement.dataset.embedded=String(window.parent!==window);
const apiMode=['/s','/join','/mine'].includes(location.pathname)||new URLSearchParams(location.search).get('api')==='1';
if(apiMode)enableApiCatalogue();
const api=apiMode&&/^https?:$/.test(location.protocol)?new ApiDesk(new URL('/api',location.href).href):null;
const apiConnection={pending:apiMode,health:null,error:'',remoteReady:false};
const sessionStore=createDeskSessionStore({storage:()=>window.sessionStorage,api:apiMode});
const recovery=sessionStore.load({search:location.search,knownId:byId});
let pendingRecovery=recovery.snapshot;
let sessionNotice={invalid:'The saved session could not be restored. Choose favorites to begin.',expired:'Your saved session expired after 24 hours. Start a new pair.',missing:'Some saved books are unavailable. Your other favorites are kept.'}[recovery.reason]||'';
const input=pendingRecovery||sessionFromURL({api:apiMode});
const initialView=new URLSearchParams(location.search).get('view');
const explicitView=initialView==='map'||initialView==='shortlist'?initialView:null;
const findData=(attribute,value,root=document)=>$$(`[${attribute}]`,root).find(node=>node.getAttribute(attribute)===value)||null;
let searchTimer,connectionEpoch=0,exampleFailed=false;
const state={comparison:[],comparisonStamp:null,reviewFilter:'all',...input,reader:'a',stage:'select',view:explicitView||'shortlist',query:'',filter:'all',mode:input.mode,results:[],selected:null,votes:{},choice:null,deferred:false,undo:null,handoff:'',exploration:null,samplePair:false,shopStarted:false,pending:false,picking:false,searchBusy:false,searchError:'',searchResults:[],requestError:'',requestedMode:input.mode,galaxy:null,topShelves:null,modelVersion:null,artifactFingerprint:null,feedback:{}};
if(pendingRecovery){state.reader=input.reader;state.view=explicitView||input.view;state.samplePair=input.samplePair;}
if(recovery.reason==='url'){
 // Consume incoming shelf parameters once; later refreshes recover this tab's
 // current picks rather than replaying the original link after they were edited.
 try{const url=new URL(location.href);for(const key of ['a','b','mode'])url.searchParams.delete(key);history.replaceState(history.state,'',url);}catch{sessionNotice='Selections in this link override saved picks when it is reopened.';}
}
const recorder=makeRecorder('reading-desk');
const seenReveals=new Set();
const compactViewport=matchMedia('(max-width: 760px)');
const motionTimers=new WeakMap();
let shelvesOpen=!compactViewport.matches;
let resultMap,pageObserver,detailObserver,lastDetailTrigger,explorerTrigger,shelfObserver,sampleTrigger;
let detailMode='recommendation';
let turnReader='a', turnInFlight=null;
let comparisonBook=null,focusSharedPick=false;
compactViewport.addEventListener('change',event=>{shelvesOpen=!event.matches;const shelves=$('#selected-shelves');if(shelves)shelves.open=shelvesOpen;});
if(!apiMode){
 if(state.a.length===5&&state.b.length===5){state.stage=pendingRecovery?.stage||'results';state.results=recommend(state.a,state.b,state.mode);state.selected=state.results[0]?.book.id??null;}
 finishSessionRecovery();
}

function sessionIdentity(){
 // A recommendation response is authoritative, including a missing fingerprint.
 // Never fill an unverified response identity from an earlier health response.
 return state.modelVersion!==null?{modelVersion:state.modelVersion,artifactFingerprint:state.artifactFingerprint}:{modelVersion:apiConnection.health?.modelVersion??null,artifactFingerprint:apiConnection.health?.artifactFingerprint??null};
}
function persistSession(){
 if(pendingRecovery)return;
 const identity=sessionIdentity();sessionStore.save(state,identity.modelVersion,identity.artifactFingerprint);
 const note=$('#session-status'),status=sessionStatus();if(note&&note.textContent!==status)note.textContent=status;
 const reset=$('#start-over');if(reset)reset.hidden=!state.a.length&&!state.b.length;
}
function sessionStatus(){
 if(!sessionStore.available)return 'This browser cannot save this tab. Refreshing may lose changes or restore an older session.';
 if(pendingRecovery&&apiMode)return apiConnection.error||state.requestError?'Your saved session is kept. Retry to finish restoring it.':'Restoring your saved books…';
 return [sessionNotice,state.a.length||state.b.length?'Saved in this tab for up to 24 hours.':'Your picks stay in this tab for up to 24 hours.'].filter(Boolean).join(' ');
}
function finishSessionRecovery(){
 if(!pendingRecovery)return;
 const saved=pendingRecovery;pendingRecovery=null;
 const identity=sessionIdentity(),recoveryResult=restoreDeskDecision(state,saved,{api:apiMode,...identity});
 if(recoveryResult.changed)sessionNotice=apiMode&&(!saved.artifactFingerprint||!identity.artifactFingerprint)?'Your favorites were restored. The saved model could not be verified; review the shortlist and choose again.':'Your saved favorites were restored. The books or model changed, so review the shortlist and choose again.';
 else if(!sessionNotice)sessionNotice=state.choice?'Your favorites and shared choice were restored.':'Your saved favorites were restored.';
}
function startOver(){
 exampleFailed=false;
 for(const lane of ['health','recommend','search','favorites','pick'])api?.requests.cancel(lane);
 ++connectionEpoch;clearTimeout(searchTimer);pendingRecovery=null;sessionStore.clear();
 Object.assign(state,{comparison:[],comparisonStamp:null,reviewFilter:'all',voteUndo:null,a:[],b:[],reader:'a',stage:'select',view:'shortlist',query:'',filter:'all',mode:'least-misery',requestedMode:'least-misery',results:[],selected:null,votes:{},choice:null,deferred:false,undo:null,handoff:'',exploration:null,samplePair:false,shopStarted:false,pending:false,picking:false,searchBusy:false,searchError:'',searchResults:[],requestError:'',galaxy:null,topShelves:null,modelVersion:null,artifactFingerprint:null,feedback:{}});
 sessionNotice='Your saved books and shared choice were cleared.';apiConnection.pending=false;apiConnection.error='';
 try{const url=new URL(location.href);for(const key of ['a','b','mode','view'])url.searchParams.delete(key);history.replaceState(history.state,'',url);}catch{sessionNotice+=' Clear the book selections from the link before reopening it.';}
 render();window.scrollTo({top:0,behavior:'instant'});titleFocus();
 if(apiMode&&!apiConnection.health)connectApi();
}

function header(){
 const ready=state.a.length===5&&state.b.length===5;
 return `<a class="skip-link" href="#main-content">Skip to book selection and results</a><header class="site-header"><a class="brand" href="./?v=20261201.1&api=${apiMode?1:0}" aria-label="TasteBridge home">${shopBrand}</a><nav class="site-nav" aria-label="Main navigation">${apiConnection.remoteReady?'<a href="/s">Start together</a>':''}<button id="nav-select" class="${state.stage==='select'?'active':''}" ${state.stage==='select'?'aria-current="page"':''}>Pick books</button><button id="nav-results" class="${state.stage==='results'?'active':''}" ${state.stage==='results'?'aria-current="page"':''}>Our shortlist</button><button data-shop-action="how">How it works</button><a class="project-link" href="/project/">The project</a></nav><details class="mobile-navigation"><summary aria-label="Open navigation">${svg('menu')}<span>Menu</span></summary><nav aria-label="Mobile navigation">${apiConnection.remoteReady?'<a href="/s">Start together</a>':''}<button data-shop-action="pick">Pick books</button><button data-shop-action="results" ${ready?'':'disabled'}>Our shortlist</button><button data-shop-action="how">How it works</button><a class="project-link" href="/project/">The project</a></nav></details><span class="reading-progress" aria-hidden="true"></span></header>`;
}
function footer(){return `<footer class="footer-line"><span>${apiMode?`Connected demo · ${apiConnection.health?.numBooks??'…'} books${apiConnection.health?.modelVersion?.startsWith('b2-als-synthetic-')?' · Synthetic training data':apiConnection.health?.modelVersion==='sample-shelf-toy-v1'?' · Sample model':''}`:`Frontend prototype · ${CATALOG.length} sample books`}</span><div class="footer-actions"><button id="motion-toggle" class="quiet" aria-pressed="${motionPreference()}">Reduce motion: ${motionPreference()?'on':'off'}</button><a class="project-link" href="/project/">About the project</a><a id="other-version" class="other-version" href="../b/?v=20261201.1&${apiMode?'':seedQuery(state.a,state.b,state.mode)}">Compare version B</a>${apiMode?'<a href="./?api=0">Use offline demo</a>':''}</div></footer>`;}
function connectionHTML(){
 if(!apiMode)return '';
 if(apiConnection.pending)return '<div class="api-status" role="status"><span class="loading-dot" aria-hidden="true"></span>Connecting to the book catalogue…</div>';
 if(apiConnection.error)return `<div class="api-status api-error" role="status"><p>${escape(apiConnection.error)}</p><button id="retry-api" class="secondary">Retry connection</button></div>`;
 return '';
}
function requestStatusHTML(){
 if(state.pending)return `<div class="api-status ranking-progress" role="status"><span class="loading-dot" aria-hidden="true"></span>${state.stage==='results'?'Updating the ranking for Reader 1 and Reader 2…':'Finding books for both of you…'}</div>`;
 return state.requestError?`<div class="api-status api-error" role="status"><p>${escape(state.requestError)}</p><button id="retry-recommend" class="secondary">Try again</button><button id="replace-picks" class="quiet">Change books</button></div>`:'';
}
function applyBusyState(){
 const busy=apiConnection.pending||state.pending||state.picking;
 $$('[data-book],[data-remove],[data-add-reader],[data-clear-reader],[data-reader],[data-step],[data-filter],[data-search-author],#retry-search,#clear-search,#shop-start,#offline-example,#showcase-pair,#nav-results,#undo-selection,#demo,#sample-inline,#pair-next,#mobile-continue,#mobile-review-shelves').forEach(button=>{if(busy)button.disabled=true;});
 $('#search')?.toggleAttribute('disabled',busy);
 if($('#nav-results'))$('#nav-results').disabled=busy||state.a.length!==5||state.b.length!==5;
 $$('[data-shop-action="results"]').forEach(button=>button.disabled=busy||state.a.length!==5||state.b.length!==5);
 if($('#clear-query'))$('#clear-query').disabled=busy;
 if($('#retry-api'))$('#retry-api').onclick=connectApi;
 if($('#retry-recommend'))$('#retry-recommend').onclick=()=>showResults({mode:state.requestedMode});
 if($('#replace-picks'))$('#replace-picks').onclick=editPicks;
}
async function connectApi(){
 const epoch=++connectionEpoch;apiConnection.pending=true;apiConnection.error='';render();
 try{
  if(!api)throw new Error('Open the connected demo through the local app server.');
  // Optional sessions never block the existing one-device catalogue.
  remoteAvailability().then(availability=>{
   const ready=availability==='ready';
   if(epoch!==connectionEpoch||ready===apiConnection.remoteReady)return;
   apiConnection.remoteReady=ready;render();
  });
  const health=await api.health();if(epoch!==connectionEpoch)return;
  if(apiConnection.health&&(apiConnection.health.modelVersion!==health.modelVersion||apiConnection.health.artifactFingerprint!==health.artifactFingerprint)){enableApiCatalogue();invalidateInput();}
  apiConnection.health=health;
  const ids=[...new Set([...state.a,...state.b])];
  const metadata=await Promise.allSettled(ids.map(id=>api.book(id)));if(epoch!==connectionEpoch)return;
  const missing=ids.filter((id,index)=>metadata[index].status==='rejected'&&metadata[index].reason?.status===404);
  const failed=metadata.find(item=>item.status==='rejected'&&item.reason?.status!==404);if(failed)throw failed.reason;
  if(missing.length){state.a=state.a.filter(id=>!missing.includes(id));state.b=state.b.filter(id=>!missing.includes(id));state.handoff='Some books in this link are unavailable. Your other favorites are kept.';}
  apiConnection.pending=false;
  if(state.a.length===5&&state.b.length===5){render();await showResults();}
  else{finishSessionRecovery();render();}
 }catch(error){if(epoch!==connectionEpoch||error.name==='AbortError')return;apiConnection.pending=false;apiConnection.error=error.message;render();}
}
function revealItems(nodes,context,root=null){
 if(typeof IntersectionObserver!=='function'||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;entry.target.classList.add('is-revealed');seenReveals.add(entry.target.dataset.revealKey);observer.unobserve(entry.target);}},{root,threshold:.08,rootMargin:'0px 0px 24px 0px'});
 nodes.forEach((node,index)=>{const key=`${context}:${node.dataset.book||node.dataset.result||index}`;if(seenReveals.has(key))return;node.dataset.revealKey=key;node.classList.add('reveal-item');node.style.setProperty('--reveal-delay',`${index%4*35}ms`);observer.observe(node);});
 return observer;
}
function render(){
 turnInFlight=null;
 persistSession();
 pageObserver?.disconnect();detailObserver?.disconnect();shelfObserver?.disconnect();resultMap?.destroy();resultMap=null;
 document.documentElement.dataset.shopStage=state.stage;
 document.documentElement.dataset.resultsView=state.stage==='results'&&state.view==='map'&&state.results.length?'map':'shortlist';
 $('#app').innerHTML=header()+`<main id="main-content" class="desk-main" tabindex="-1">${state.stage==='select'?welcomeHTML({engaged:state.shopStarted||state.a.length>0||state.b.length>0,api:apiMode,remoteReady:apiConnection.remoteReady,fixture:apiConnection.health?.modelVersion==='sample-shelf-toy-v1',showcase:showcaseAvailable(),loadingExample:state.picking,exampleFailed,connecting:apiConnection.pending,disconnected:Boolean(apiConnection.error)})+howItWorksHTML():''}<nav class="journey-progress" aria-label="Your shared reading journey">${journeyProgressHTML()}</nav><div class="session-recovery"><p id="session-status" role="status">${escape(sessionStatus())}</p><button id="start-over" class="quiet" ${state.a.length||state.b.length?'':'hidden'}>Start over</button></div>${connectionHTML()}${requestStatusHTML()}${state.stage==='select'?selectHTML():resultsHTML()}${footer()}</main><dialog id="detail-dialog" class="detail-dialog" aria-labelledby="detail-title"><button class="close-dialog" aria-label="Close book details">${svg('close')}</button><div id="detail-body"></div></dialog><dialog id="comparison-dialog" class="pair-comparison-dialog" aria-labelledby="comparison-title"><header class="comparison-dialog-heading"><div><h2 id="comparison-title" tabindex="-1">Weigh two shared reads</h2><p>Read both reasons. Mark each reader’s interest, then choose a book together.</p></div><button id="close-comparison" aria-label="Close comparison">${svg('close')}</button></header><div id="comparison-body"></div></dialog><dialog id="sample-dialog" class="flow-dialog" aria-labelledby="sample-title"><h2 id="sample-title">Try a sample pair?</h2><p>This replaces the favorites you have chosen with an example pair for exploring the demo.</p><div class="flow-actions"><button id="keep-favorites" class="secondary">Keep my books</button><button id="use-sample-pair" class="primary">Use sample pair</button></div></dialog><dialog id="start-over-dialog" class="flow-dialog" aria-labelledby="start-over-title"><h2 id="start-over-title">Start a new pair?</h2><p>Both readers’ favorites and responses will be removed from this tab, along with your shared pick.</p><div class="flow-actions"><button id="keep-session" class="secondary">Keep my books</button><button id="clear-session" class="primary">Clear and start over</button></div></dialog>`;
 $$('a.project-link').forEach(link=>link.addEventListener('click',()=>{link.href=`/project/?${seedQuery(state.a,state.b,state.mode,{api:apiMode})}`;}));
 $('#nav-select').onclick=()=>{state.shopStarted=true;editPicks();focusCatalogueSearch();};
 $('#nav-results').onclick=()=>{if(state.stage==='results'){if(state.view==='map')setResultsView('shortlist',{reveal:true});window.scrollTo({top:0,behavior:'instant'});titleFocus();return;}if(state.a.length!==5||state.b.length!==5)return;showResults();};
 const dialog=$('#detail-dialog');bindDialog(dialog);$('.close-dialog').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{turnInFlight=null;const trigger=lastDetailTrigger;state.exploration=null;requestAnimationFrame(()=>restoreDetailFocus(trigger));});
 dialog.addEventListener('cancel',event=>{if(detailMode==='recommendation'&&state.exploration){event.preventDefault();closeExplorer();}});
 dialog.addEventListener('keydown',event=>{if(detailMode!=='recommendation'||state.exploration||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.target.closest('input,textarea,select,button,a,summary,[contenteditable]'))return;if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();navigateCandidate(event.key==='ArrowLeft'?-1:1);}});
 const comparisonDialog=$('#comparison-dialog');bindDialog(comparisonDialog);
 comparisonDialog.addEventListener('keydown',event=>{
  if(event.key!=='Tab')return;
  const controls=$$('button:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]',comparisonDialog).filter(node=>!node.hidden&&node.getClientRects().length);
  const first=controls[0],last=controls.at(-1),active=document.activeElement;
  if(event.shiftKey&&(active===first||active===$('#comparison-title'))){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&active===last){event.preventDefault();first?.focus();}
 });
 $('#close-comparison').onclick=()=>comparisonDialog.close();comparisonDialog.addEventListener('close',()=>requestAnimationFrame(()=>{
  const target=focusSharedPick?$('#decision-heading'):$('#open-comparison')||$('#page-title');
  if(focusSharedPick)target?.scrollIntoView({block:'center',behavior:'instant'});
  target?.focus({preventScroll:true});focusSharedPick=false;
 }));
 bindJourneyProgress();
 const sampleDialog=$('#sample-dialog');bindDialog(sampleDialog);$('#keep-favorites').onclick=()=>sampleDialog.close();$('#use-sample-pair').onclick=loadSamplePair;sampleDialog.addEventListener('close',()=>{if(sampleTrigger?.isConnected)sampleTrigger.focus({preventScroll:true});});
 const resetDialog=$('#start-over-dialog');bindDialog(resetDialog);$('#start-over').onclick=()=>{resetDialog.showModal();$('#keep-session').focus();};$('#keep-session').onclick=()=>resetDialog.close();$('#clear-session').onclick=startOver;resetDialog.addEventListener('close',()=>$('#start-over')?.focus({preventScroll:true}));
 if(state.stage==='select')bindSelect();else bindResults();
 bindBookshop();trackShelfHeight();applyBusyState();
}
function syncMotionControl(){
 const reduced=motionPreference(),system=matchMedia('(prefers-reduced-motion: reduce)').matches,button=$('#motion-toggle');
 document.documentElement.classList.toggle('reduce-motion',reduced);
 if(button){button.disabled=system;button.setAttribute('aria-pressed',String(reduced));button.textContent=system?'Reduced motion: system':`Reduce motion: ${reduced?'on':'off'}`;button.title=system?'Your system requests reduced motion':'';}
}
function bindBookshop(){
 $('#offline-example')?.addEventListener('click',event=>requestSamplePair(event.currentTarget));
 $('#showcase-pair')?.addEventListener('click',event=>requestSamplePair(event.currentTarget));
 $('#shop-start')?.addEventListener('click',()=>{state.shopStarted=true;render();focusCatalogueSearch({handoff:true});});
 $$('[data-shop-action]').forEach(button=>button.onclick=()=>{
  const action=button.dataset.shopAction;
  $('.mobile-navigation')?.removeAttribute('open');
  if(action==='pick'){$('#nav-select').click();return;}
  if(action==='results'){$('#nav-results').click();return;}
  if(state.stage!=='select')editPicks();
  const section=$('#how-it-works');section.open=true;const target=$('summary',section);target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'instant'});
  $('.mobile-navigation')?.removeAttribute('open');
 });
 syncMotionControl();
 $('#motion-toggle').onclick=()=>{setMotion(!motionPreference());syncMotionControl();};
}
function journeyProgressHTML(){
 const current=state.stage==='results'?'results':state.reader;
 return [['a','Reader 1'],['b','Reader 2'],['results','Choose together']].map(([step,label],index)=>`<button class="${step!=='results'&&state[step].length===5?'is-complete':''}" data-step="${step}" ${current===step?'aria-current="step"':''} ${step==='results'&&(state.a.length!==5||state.b.length!==5)?'disabled':''}><span class="step-index" aria-hidden="true">${step!=='results'&&state[step].length===5?svg('check'):String(index+1)}</span><span class="step-label">${label}${step==='results'?'':` <small>${state[step].length}/5</small>`}</span></button>`).join('');
}
function bindJourneyProgress(){
 $$('[data-step]').forEach(button=>button.onclick=()=>{const step=button.dataset.step;if(step==='results'){if(state.a.length===5&&state.b.length===5)showResults();return;}if(state.stage==='select'){switchReader(step);return;}state.reader=step;editPicks();});
}
function updateJourneyProgress(){const progress=$('.journey-progress');if(!progress)return;progress.innerHTML=journeyProgressHTML();bindJourneyProgress();}
function trackShelfHeight(){
 const panel=$('.pair-panel');document.documentElement.style.removeProperty('--shelf-height');if(!panel)return;
 const measure=()=>document.documentElement.style.setProperty('--shelf-height',`${compactViewport.matches&&!$('.shop-hero')?Math.ceil(panel.getBoundingClientRect().height):0}px`);
 measure();if(typeof ResizeObserver==='function'){shelfObserver=new ResizeObserver(measure);shelfObserver.observe(panel);}
}
function showcaseAvailable(){
 const pair=connectedExample(apiConnection.health);
 return Boolean(apiMode && !apiConnection.pending && !apiConnection.error && pair && pair!==API_SAMPLE);
}
function requestSamplePair(trigger){
 if(state.a.length||state.b.length){sampleTrigger=trigger;$('#sample-dialog').showModal();$('#keep-favorites').focus();return;}
 loadSamplePair();
}
async function loadSamplePair(){
 const sample=apiMode?connectedExample(apiConnection.health):DEMO;
 if(!sample || state.picking || apiConnection.pending || apiConnection.error)return;
 pendingRecovery=null;
 if(apiMode){
  exampleFailed=false;state.picking=true;state.searchError='';render();
  try{await api.favorites(sample.a,sample.b);}
  catch(error){
   if(error.name==='AbortError')return;
   state.picking=false;
   if(sample===API_SAMPLE)state.searchError=error.message;else exampleFailed=true;
   render();$('#showcase-pair')?.focus({preventScroll:true});return;
  }
  state.picking=false;
 }
 state.a=[...sample.a];state.b=[...sample.b];state.samplePair=true;state.undo=null;state.exploration=null;state.handoff='';clearDecision(state);recorder.record('use_demo');await showResults();
}

function titleFocus(){(state.view==='map'&&state.results.length?$('#galaxy-title'):$('#page-title'))?.focus({preventScroll:true});}
function editPicks(){state.shopStarted=true;pendingRecovery=null;const changedStage=state.stage!=='select';api?.requests.cancel('recommend');api?.requests.cancel('search');api?.requests.cancel('favorites');api?.requests.cancel('pick');state.picking=false;clearTimeout(searchTimer);state.pending=false;state.requestError='';state.stage='select';state.query='';state.searchResults=[];state.searchBusy=false;state.searchError='';state.filter='all';state.exploration=null;render();if(changedStage)window.scrollTo({top:0,behavior:'instant'});titleFocus();}
function selectionStatus(){if(state.a.length===5&&state.b.length===5)return 'Both shelves are ready. Find your shared reads.';const count=state[state.reader].length;return count===5?`${readerName(state.reader)}’s shelf is ready.`:`Choose ${5-count} more ${count===4?'favorite':'favorites'} for ${readerName(state.reader)}.`;}

function continueLabel(){if(state.a.length===5&&state.b.length===5)return 'Find our shared reads';if(state[state.reader].length<5){const remaining=5-state[state.reader].length;return `Choose ${remaining} more ${remaining===1?'book':'books'}`;}return `Continue to ${readerName(state.reader==='a'?'b':'a')}`;}

function readerShelfHTML(reader){return `<section class="reader-summary reader-${reader} ${state.reader===reader?'active':''}"><div class="summary-head"><strong>${readerName(reader)} <span>${state[reader].length}/5</span></strong><button data-reader="${reader}" aria-label="Edit ${readerName(reader)} favorites">${state.reader===reader?'Editing':'Edit'}</button><button class="shelf-clear" data-clear-reader="${reader}" aria-label="Clear ${readerName(reader)}" ${state[reader].length?'':'disabled'}>Clear</button></div><div class="seed-slots">${readingShelf(state[reader],reader)}</div></section>`;}
function selectHTML(){
 return `
 <div id="choose-books" class="desk-workspace"><section class="catalogue reader-${state.reader}" aria-labelledby="pick-title">
 <div class="section-top"><h2 id="pick-title" tabindex="-1">${readerName(state.reader)}’s favorites</h2><div class="reader-tabs" role="group" aria-label="Reader choosing books">${['a','b'].map(reader=>`<button class="reader-${reader} ${state.reader===reader?'active':''}" data-reader="${reader}" aria-pressed="${state.reader===reader}">${readerName(reader)} <span>${state[reader].length}/5</span></button>`).join('')}</div></div>
 <p id="selection-status" class="selection-status" role="status">${selectionStatus()}</p><p id="handoff-note" class="handoff-note" role="status">${escape(state.handoff)}</p>
 <div class="search-shell"><label class="search-field">${svg('search')}<span class="sr-only">Search by book title or author</span><input id="search" aria-describedby="selection-status" maxlength="100" type="search" placeholder="Search titles or authors" autocomplete="off" value="${escape(state.query)}"><kbd class="search-shortcut" aria-hidden="true">/</kbd></label><button id="clear-query" class="search-clear" aria-label="Clear search" ${state.query?'':'hidden'}>${svg('close')}</button></div>
 <div class="catalogue-toolbar"><div class="filter-list" role="group" aria-label="Book category" ${apiMode?'hidden':''}>${[['all','All books'],['fantasy','Fantasy'],['mystery','Mystery'],['bridge','Fantasy & mystery']].map(([id,name])=>`<button data-filter="${id}" class="${state.filter===id?'active':''}" aria-pressed="${state.filter===id}">${name}</button>`).join('')}</div><span id="catalogue-count" class="catalogue-count"></span><button id="demo" class="sample-button" ${apiMode&&apiConnection.health?.modelVersion!=='sample-shelf-toy-v1'?'hidden':''}>Try a sample pair ${svg('reset')}</button></div>
 <p id="catalogue-feedback" role="status"></p><div id="book-grid" class="book-grid"></div><p class="catalogue-footnote">${apiMode?'':'23-book sample catalogue. '}Both readers can choose the same book.</p>
 </section><aside class="pair-panel" aria-label="Selected favorites"><details id="selected-shelves" class="shelf-disclosure" ${shelvesOpen?'open':''}><summary><span>Your books</span><span class="shelf-counts">${shelfCountsHTML()}</span></summary><div class="shelf-content">${['a','b'].map(readerShelfHTML).join('')}<button id="undo-selection" class="quiet" ${state.undo?'':'hidden'}>Undo last change</button></div></details><button id="pair-next" class="pair-next" ${state[state.reader].length<5?'disabled':''}>${continueLabel()} <span aria-hidden="true">→</span></button></aside>${mobilePairActionsHTML()}</div>`;
}
function mobilePairActionsHTML(){return `<div class="mobile-pair-actions" aria-label="Pair selection actions"><button id="mobile-review-shelves"><span>Review your books</span><small>Reader 1 ${state.a.length}/5 · Reader 2 ${state.b.length}/5</small></button><button id="mobile-continue" class="primary" ${state[state.reader].length<5?'disabled':''}>${continueLabel()}</button></div>`;}
function continuePair(){if(state.picking||state.pending||apiConnection.pending||state[state.reader].length<5)return;if(state.a.length===5&&state.b.length===5)showResults();else switchReader(state.reader==='a'?'b':'a',{handoff:true});}
function shelfCountsHTML(){return ['a','b'].map((reader,index)=>`<span aria-label="${readerName(reader)} ${state[reader].length} of 5 books"><i aria-hidden="true">${index+1}</i>${state[reader].length}/5</span>`).join('');}
function bookPickHTML(book){const view=catalogueSelection(book,state.a,state.b,state.reader);return `<button class="book-pick ${view.selected?'is-picked':''}" data-book="${escape(book.id)}" aria-label="${escape(view.ariaLabel)}" aria-pressed="${view.selected}">${bookTile(book,{selected:view.selected})}<span class="pick-metadata"><strong>${escape(book.title)}</strong><small>${escape(book.author)}${book.year==null?'':` · ${escape(book.year)}`}</small></span><span class="book-pick-note">${escape(view.label)}</span></button>`;}
function renderBooks(){
 pageObserver?.disconnect();
 if(apiMode){renderApiBooks();return;}
 const books=CATALOG.filter(book=>(state.filter==='all'||book.kind===state.filter)&&matchesBookSearch(book,state.query));
 $('#catalogue-count').textContent=`${books.length} ${books.length===1?'book':'books'}`;
 const category={fantasy:'Fantasy',mystery:'Mystery',bridge:'Fantasy / Mystery'}[state.filter],query=state.query.trim();
 $('#catalogue-feedback').textContent=query?`${books.length} ${books.length===1?'match':'matches'} for “${query}”${category?` in ${category}`:''}.`:category?`${books.length} ${category} books.`:'';
 $('#book-grid').innerHTML=books.length?books.map(bookPickHTML).join(''):`<div class="empty-message"><p>That book is not in this sample catalogue.</p><p>You can browse the 23 sample books or try an example pair.</p><div class="empty-actions"><button id="clear-search" class="secondary">Browse sample books</button><button id="empty-sample" class="primary">Try a sample pair</button></div></div>`;
 $$('[data-book]').forEach(button=>button.onclick=()=>toggleBook(button.dataset.book));
 $('#clear-search')?.addEventListener('click',()=>clearCatalogueSearch({resetFilter:true}));
 $('#empty-sample')?.addEventListener('click',event=>requestSamplePair(event.currentTarget));
 pageObserver=revealItems($$('[data-book]'),'catalogue');
}
function renderApiBooks(){
 const grid=$('#book-grid');if(!grid)return;
 const books=state.searchResults;
 $('#catalogue-count').textContent=state.searchBusy?'Searching…':state.searchError?'Search unavailable':state.query.trim()?`${books.length} ${books.length===1?'match':'matches'}${books.length===25?' shown':''}`:'';
 $('#catalogue-feedback').textContent=state.picking?'Adding your favorite…':'';
 grid.setAttribute('aria-busy',String(state.searchBusy));
 grid.innerHTML=state.searchBusy?'<div class="empty-message" role="status"><span class="loading-dot" aria-hidden="true"></span> Searching the catalogue…</div>':state.searchError?`<div class="empty-message api-error" role="status"><p>${escape(state.searchError)}</p><button id="retry-search" class="secondary">Retry search</button></div>`:books.length?books.map(bookPickHTML).join(''):state.query.trim()?'<div class="empty-message"><p>No books match that title or author.</p><button id="clear-search" class="secondary">Clear search</button></div>':`<div class="catalogue-start">${svg('search')}<h3>${state[state.reader].length?'Find another favorite':'Start with a favorite'}</h3><p>Search a title or author to add to your shelf.</p>${apiConnection.health?.modelVersion==='sample-shelf-toy-v1'?`<div class="search-suggestions"><span>Try an author</span>${['Tolkien','Agatha Christie','Neil Gaiman'].map(author=>`<button data-search-author="${escape(author)}">${escape(author)}</button>`).join('')}</div>`:''}</div>`;
 $$('[data-book]').forEach(button=>{button.disabled=state.picking||apiConnection.pending;button.onclick=()=>toggleBook(button.dataset.book);});
 $$('[data-search-author]').forEach(button=>button.onclick=()=>{state.query=button.dataset.searchAuthor;$('#search').value=state.query;$('#clear-query').hidden=false;performSearch();$('#search').focus({preventScroll:true});});
 $('#retry-search')?.addEventListener('click',performSearch);
 $('#clear-search')?.addEventListener('click',()=>clearCatalogueSearch());
 pageObserver=revealItems($$('[data-book]'),'api-catalogue');
 applyBusyState();
}
function clearCatalogueSearch({resetFilter=false}={}){
 api?.requests.cancel('search');clearTimeout(searchTimer);
 state.query='';state.searchResults=[];state.searchBusy=false;state.searchError='';
 if(resetFilter){state.filter='all';syncFilters();}
 $('#search').value='';if($('#clear-query'))$('#clear-query').hidden=true;
 renderBooks();$('#search').focus({preventScroll:true});
}
async function performSearch(){
 const query=state.query;state.searchBusy=true;state.searchError='';renderApiBooks();
 try{const books=await api.search(query);if(state.stage!=='select'||query!==state.query)return;state.searchResults=books;state.searchBusy=false;renderApiBooks();}
 catch(error){if(error.name==='AbortError')return;if(query!==state.query||state.stage!=='select')return;state.searchBusy=false;state.searchError=error.message;renderApiBooks();}
}
function syncFilters(){$$('[data-filter]').forEach(button=>{button.classList.toggle('active',button.dataset.filter===state.filter);button.setAttribute('aria-pressed',String(button.dataset.filter===state.filter));});}
function syncCatalogueSelection(){
 $$('[data-book]').forEach(button=>{
  const book=byId(button.dataset.book),view=catalogueSelection(book,state.a,state.b,state.reader);
  button.classList.toggle('is-picked',view.selected);button.setAttribute('aria-pressed',String(view.selected));button.setAttribute('aria-label',view.ariaLabel);$('.book-pick-note',button).textContent=view.label;
  const check=$('.book-check',button);if(view.selected&&!check)$('.book-object',button).insertAdjacentHTML('beforeend',`<span class="book-check">${svg('check')}</span>`);else if(!view.selected)check?.remove();
 });
}
function syncSelectionChrome(){
 updateJourneyProgress();
 $('#pick-title').textContent=`${readerName(state.reader)}’s favorites`;
 $('.catalogue').classList.toggle('reader-a',state.reader==='a');$('.catalogue').classList.toggle('reader-b',state.reader==='b');
 $$('[data-reader]').forEach(button=>{const reader=button.dataset.reader;if(button.closest('.reader-tabs')){button.innerHTML=`${readerName(reader)} <span>${state[reader].length}/5</span>`;button.classList.toggle('active',state.reader===reader);button.setAttribute('aria-pressed',String(state.reader===reader));}else button.textContent=state.reader===reader?'Editing':'Edit';});
 ['a','b'].forEach(reader=>{const summary=$(`.reader-summary.reader-${reader}`);summary.classList.toggle('active',state.reader===reader);$('.summary-head strong',summary).innerHTML=`${readerName(reader)} <span>${state[reader].length}/5</span>`;$('[data-clear-reader]',summary).disabled=state[reader].length===0;});
 $('.shelf-counts').innerHTML=shelfCountsHTML();$('#selection-status').textContent=selectionStatus();$('#handoff-note').textContent=state.handoff;
 $('#nav-results').disabled=state.a.length!==5||state.b.length!==5;
 $('#pair-next').disabled=state[state.reader].length<5;$('#pair-next').innerHTML=`${continueLabel()} <span aria-hidden="true">→</span>`;$('#undo-selection').hidden=!state.undo;
 const mobile=$('#mobile-continue');if(mobile){mobile.disabled=state[state.reader].length<5;mobile.textContent=continueLabel();$('#mobile-review-shelves small').textContent=`Reader 1 ${state.a.length}/5 · Reader 2 ${state.b.length}/5`;}
 $('#other-version').href=`../b/?v=20261201.1&${apiMode?'':seedQuery(state.a,state.b,state.mode)}`;
 persistSession();
}
function updateShelf(reader){const summary=$(`.reader-summary.reader-${reader}`);$('.seed-slots',summary).innerHTML=readingShelf(state[reader],reader);bindShelf(summary);}
function motionHook(node,name,duration=450){
 if(!node||matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.classList.contains('reduce-motion'))return;
 clearTimeout(motionTimers.get(node));node.classList.remove('just-added','just-removed','detail-browse-next','detail-browse-prev','choice-arrived','comparison-reveal','count-changed');
 void node.offsetWidth;node.classList.add(name);motionTimers.set(node,setTimeout(()=>{if(node.isConnected)node.classList.remove(name);motionTimers.delete(node);},duration));
}
function shelfArrival(reader,id,origin){
 const shelf=$(`.reader-summary.reader-${reader}`),target=findData('data-remove',id,shelf)?.closest('.seed-slot');
 motionHook(target,'just-added');
 if(!origin||!target||compactViewport.matches||motionPreference())return;
 const cover=$('.shelf-cover',target),end=cover?.getBoundingClientRect();
 if(!end?.width||end.top<0||end.bottom>innerHeight||origin.bottom<0||origin.top>innerHeight)return;
 const spine=document.createElement('span');
 spine.className='shelf-transfer';spine.setAttribute('aria-hidden','true');
 const x=end.left+end.width/2-9,y=end.top+end.height/2-15;
 Object.assign(spine.style,{left:x+'px',top:y+'px',backgroundColor:byId(id).color});
 document.body.append(spine);
 const dx=origin.left+origin.width/2-x,dy=origin.top+origin.height/2-y;
 const flight=spine.animate([
  {transform:`translate(${dx}px,${dy}px) rotate(-7deg)`,opacity:.82},
  {transform:'translate(0,0) rotate(0)',opacity:1}
 ],{duration:270,easing:'cubic-bezier(.34,.1,.2,1)'});
 flight.finished.then(()=>spine.remove(),()=>spine.remove());
}
function switchReader(reader,{handoff=false}={}){
 if(state.pending||state.picking||apiConnection.pending)return;
 if(state.reader===reader){focusCatalogueSearch();return;}
 state.reader=reader;state.handoff=handoff?`${readerName(reader)}, your turn. The first five are kept.`:`Now editing ${readerName(reader)}.`;
 if(handoff){
  api?.requests.cancel('search');clearTimeout(searchTimer);
  state.query='';state.filter='all';state.searchResults=[];state.searchBusy=false;state.searchError='';
  $('#search').value='';if($('#clear-query'))$('#clear-query').hidden=true;syncFilters();renderBooks();
 }
 syncSelectionChrome();syncCatalogueSelection();focusCatalogueSearch({handoff});recorder.record('switch_reader',{reader});
}
function focusCatalogueSearch({handoff=false}={}){
 const search=$('#search');
 if(compactViewport.matches){
  shelvesOpen=false;$('#selected-shelves').open=false;
  search.focus({preventScroll:true});search.scrollIntoView({block:'center',behavior:'instant'});
 }else search.focus({preventScroll:!handoff});
}
function bindShelf(container){
 $$('[data-add-reader]',container).forEach(button=>button.onclick=()=>switchReader(button.dataset.addReader));
 $$('[data-remove]',container).forEach(button=>button.onclick=()=>{
  const reader=button.closest('.reader-summary').classList.contains('reader-a')?'a':'b',id=button.dataset.remove,index=state[reader].indexOf(id);
  changeFavorites(reader,state[reader].filter(bookId=>bookId!==id));motionHook(findData('data-book',id),'just-removed');
  const remaining=$$(`.reader-summary.reader-${reader} [data-remove]`);(remaining[Math.min(index,remaining.length-1)]||$(`.reader-summary.reader-${reader} [data-reader]`))?.focus({preventScroll:true});recorder.record('remove_seed',{reader});
 });
 const clear=$('[data-clear-reader]',container);if(clear)clear.onclick=()=>{const reader=container.classList.contains('reader-a')?'a':'b';if(!state[reader].length)return;changeFavorites(reader,[]);toast(`${readerName(reader)} cleared. Undo is available.`);};
}
function bindSelect(){
 renderBooks();
 const shelves=$('#selected-shelves');shelves.addEventListener('toggle',()=>{if(shelves.isConnected)shelvesOpen=shelves.open;});
 $('#search').addEventListener('input',event=>{state.query=event.target.value;$('#clear-query').hidden=!state.query;if(!apiMode){renderBooks();return;}api.requests.cancel('search');clearTimeout(searchTimer);state.searchResults=[];state.searchError='';state.searchBusy=Boolean(state.query.trim());renderApiBooks();if(state.query.trim())searchTimer=setTimeout(performSearch,180);});
 $$('[data-reader]').forEach(button=>button.onclick=()=>switchReader(button.dataset.reader));
 $$('[data-filter]').forEach(button=>button.onclick=()=>{state.filter=button.dataset.filter;syncFilters();renderBooks();});
 $$('.reader-summary').forEach(bindShelf);
 $('#undo-selection').onclick=()=>{const change=state.undo;if(!change)return;const restored=change.before.find(id=>!state[change.reader].includes(id));state[change.reader]=[...change.before];state.undo=null;invalidateInput();updateShelf(change.reader);syncSelectionChrome();syncCatalogueSelection();if(restored)shelfArrival(change.reader,restored);motionHook($(`.reader-summary.reader-${change.reader} .summary-head strong span`),'count-changed',320);$('#selected-shelves summary').focus({preventScroll:true});toast('Last selection change undone.');};
 $('#pair-next').onclick=continuePair;
 $('#mobile-continue').onclick=continuePair;$('#mobile-review-shelves').onclick=()=>{shelvesOpen=true;$('#selected-shelves').open=true;const summary=$('#selected-shelves summary');summary.focus({preventScroll:true});summary.scrollIntoView({block:'center',behavior:'instant'});};
 $('#demo').onclick=event=>requestSamplePair(event.currentTarget);
 $('#clear-query').onclick=()=>clearCatalogueSearch();
}
function invalidateInput(){pendingRecovery=null;sessionNotice='';api?.requests.cancel('recommend');state.pending=false;state.requestError='';state.samplePair=false;clearDecision(state);state.results=[];state.selected=null;state.exploration=null;state.galaxy=null;state.topShelves=null;state.modelVersion=null;state.artifactFingerprint=null;}
function changeFavorites(reader,ids){state.shopStarted=true;state.undo={reader,before:[...state[reader]]};state[reader]=[...ids];state.handoff='';invalidateInput();updateShelf(reader);syncSelectionChrome();syncCatalogueSelection();motionHook($(`.reader-summary.reader-${reader} .summary-head strong span`),'count-changed',320);}
async function toggleBook(id){
 if(state.picking)return;
 const ids=state[state.reader],wasSelected=ids.includes(id);
 const origin=findData('data-book',id)?.querySelector('.book-object')?.getBoundingClientRect();
 if(apiMode&&!wasSelected){
  if(ids.length>=5){toast('You picked 5 books. Remove one to choose another.');return;}
  const reader=state.reader;state.picking=true;renderApiBooks();applyBusyState();
  try{await api.requests.run('pick',signal=>api.book(id,{signal}));}catch(error){if(error.name==='AbortError')return;state.picking=false;state.searchError=error.message;render();return;}
  state.picking=false;if(state.reader!==reader)return;render();
 }
 if(!wasSelected&&ids.length>=5){toast('You picked 5 books. Remove one to choose another.');return;}
 changeFavorites(state.reader,wasSelected?ids.filter(bookId=>bookId!==id):[...ids,id]);
 toast(`${wasSelected?'Removed':'Added'} ${byId(id).title}. ${readerName(state.reader)}: ${state[state.reader].length} of 5 favorites.`);
 motionHook(findData('data-book',id),wasSelected?'just-removed':'just-added');
 if(!wasSelected)shelfArrival(state.reader,id,origin);
 if(apiMode)findData('data-book',id)?.focus({preventScroll:true});
 recorder.record(wasSelected?'remove_seed':'add_seed',{reader:state.reader,count:state[state.reader].length});
}
async function showResults({mode=state.mode,rerank=false}={}){
 if(state.picking||apiConnection.pending)return;
 if(state.a.length!==5||state.b.length!==5){toast('Each reader needs 5 books.');return;}
 if(rerank)state.voteUndo=null;
 const previous=new Map($$('.result-card[data-result]').map(card=>[card.dataset.result,card.getBoundingClientRect()]));
 if(!apiMode){
  const next=recommend(state.a,state.b,mode);
  if(rerank)reconcileRanking(state,next,mode);else{state.results=next;state.selected=next[0]?.book.id??null;}
 }else{
  state.pending=true;state.requestError='';state.requestedMode=mode;render();
  try{
   const reply=await api.recommend([...state.a],[...state.b],mode);
   const modelChanged=state.modelVersion!==null&&(state.modelVersion!==reply.modelVersion||state.artifactFingerprint!==(reply.artifactFingerprint??null));
   if(modelChanged)clearDecision(state);
   const summary=reconcileRanking(state,reply.results,reply.mode);
   state.galaxy=reply.galaxy;state.topShelves=reply.topShelves;state.modelVersion=reply.modelVersion;state.artifactFingerprint=reply.artifactFingerprint??null;
   if(modelChanged)toast('The model changed. Review the shortlist and choose again.');
   else if(rerank&&summary.choiceChanged)toast('The shortlist changed. Your previous choice is no longer available.');
  }catch(error){
   if(error.name==='AbortError')return;
   state.pending=false;state.requestError=error.status===404?`${error.message} Change books to replace unavailable favorites.`:rerank?`${error.message} Your previous shortlist is kept.`:error.message;render();return;
  }
  state.pending=false;
 }
 state.requestedMode=state.mode;state.stage=pendingRecovery?.stage||'results';state.query='';state.searchResults=[];state.exploration=null;finishSessionRecovery();recorder.record('show_results',{aggregation:state.mode});render();
 if(rerank){animateRanking(previous);$('#aggregation').focus({preventScroll:true});}else{window.scrollTo({top:0,behavior:'instant'});titleFocus();}
}

function resultsHTML(){
 return `<section class="result-top"><div><h1 id="page-title" tabindex="-1">Your shared shortlist.</h1><p>${state.results.length?`${state.results.length} new ${state.results.length===1?'book':'books'}. `:''}Compare both readers’ reasons, then choose together.</p><button id="open-galaxy" class="secondary galaxy-entry" ${state.pending||!state.results.length?'disabled':''}><span aria-hidden="true">✦</span> Explore the Galaxy map</button></div><div class="result-options" id="result-options">${!state.pending?returnedShelfHTML(state.results,bookTile):''}<div class="result-actions"><button id="edit-picks" class="secondary">Edit favorites</button><details class="shortlist-options" id="shortlist-options"><summary>Copy shortlist</summary><div><button id="copy-shortlist" class="secondary" ${state.pending||!state.results.length?'disabled':''}>Copy titles</button><button id="show-shortlist" class="quiet" ${state.pending||!state.results.length?'disabled':''}>Show text to copy</button></div></details></div></div></section>
 ${!apiMode?'<p class="sample-pair-note">Offline sample · 23 books. '+(state.samplePair?'These are the example shelves. Edit favorites to make them yours.':'These suggestions use your two shelves.')+'</p>':state.samplePair?'<p class="sample-pair-note">You’re exploring an example pair. Choose Edit favorites to make these shelves your own.</p>':''}<p id="copy-status" class="sr-only" role="status"></p><section id="copy-fallback" class="copy-fallback" hidden aria-label="Manual shortlist copy"><p id="copy-help">Select this text and copy it.</p><textarea id="shortlist-text" readonly rows="8" aria-label="Shortlist text to copy"></textarea><div><button id="select-copy-text" class="secondary">Select text</button><button id="close-copy-fallback" class="quiet">Close</button></div></section>
 <div id="decision-panel"></div>
 <section class="results-layout" aria-label="Recommendations" aria-busy="${state.pending}"><div class="results-toolbar"><div class="results-views" role="tablist" aria-label="Explore recommendations"><button id="view-shortlist" role="tab" data-results-view="shortlist" aria-controls="result-list" aria-selected="${state.view==='shortlist'}" tabindex="${state.view==='shortlist'?0:-1}">Shortlist <span>${state.results.length}</span></button><button id="view-map" role="tab" data-results-view="map" aria-controls="taste-map-panel" aria-selected="${state.view==='map'}" tabindex="${state.view==='map'?0:-1}" ${!state.results.length?'disabled':''}><span aria-hidden="true">✦</span>Galaxy map</button></div>
 <div class="mode-control"><label for="aggregation">Rank by</label><select id="aggregation" aria-describedby="ranking-note" ${state.pending?'disabled':''}><option value="least-misery" ${(state.pending?state.requestedMode:state.mode)==='least-misery'?'selected':''}>Balance both readers</option><option value="average" ${(state.pending?state.requestedMode:state.mode)==='average'?'selected':''}>Highest average match</option></select><details class="ranking-help"><summary aria-label="How ranking works">?</summary><p>${rankingExplanation()}</p></details></div></div><p class="ranking-note" id="ranking-note" role="status">${rankingNote()}</p>
 <div id="pair-review" ${state.view==='shortlist'?'':'hidden'}></div><div id="comparison-tray" ${state.view==='shortlist'?'':'hidden'}></div>
 <div id="result-list" class="result-list" role="tabpanel" aria-labelledby="view-shortlist" ${state.view==='shortlist'?'':'hidden'}></div><section id="taste-map-panel" class="taste-map-panel" role="tabpanel" aria-labelledby="view-map" ${state.view==='map'&&state.results.length?'':'hidden'} ${state.pending?'inert':''}><div id="large-map" class="large-map"></div>${state.topShelves?`<details class="reader-theme-details"><summary>Your readers’ themes</summary><div class="reader-taste-summary">${['a','b'].map(reader=>`<p class="reader-${reader}"><strong>${readerName(reader)}</strong><span>${state.topShelves[reader].map(escape).join(' · ')}</span></p>`).join('')}</div></details>`:''}</section></section>`;
}
function resultsTabs(){
 // The root uses the same dataset key for the visual theme, not for navigation.
 return [$('#view-shortlist'),$('#view-map')].filter(Boolean);
}
function setResultsView(view,{focus=false,reveal=false,fromHistory=false}={}){
 if(!['shortlist','map'].includes(view)||state.pending&&!fromHistory||view==='map'&&!state.results.length)return;
 const changed=state.view!==view;
 if(reveal&&!changed){
  if(focus)resultsTabs().find(button=>button.dataset.resultsView===view)?.focus({preventScroll:true});
  return;
 }
 state.view=view;
 document.documentElement.dataset.resultsView=view;
 if(changed&&!fromHistory){
  try{
   const url=new URL(location.href);
   const oldRoute=url.searchParams.get('view');
   if(reveal||oldRoute==='map'||oldRoute==='shortlist'){
    url.searchParams.set('view',view);
    if(url.href!==location.href){
     if(reveal)history.pushState(history.state,'',url);
     else history.replaceState(history.state,'',url);
    }
   }
  }catch{/* Both views remain available when history is unavailable. */}
 }
 persistSession();
 resultsTabs().forEach(button=>{const active=button.dataset.resultsView===view;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;if(active&&focus)button.focus({preventScroll:true});});
 $('#result-list').hidden=view!=='shortlist';$('#taste-map-panel').hidden=view!=='map';
 $('#pair-review').hidden=view!=='shortlist';$('#comparison-tray').hidden=view!=='shortlist';
 if(view==='map'&&changed)resultMap.update(state.a,state.b,state.results,state.selected,state.galaxy,{votes:state.votes,choice:state.choice});
 if(changed&&reveal)window.scrollTo({top:0,behavior:'instant'});
 if(changed)recorder.record('change_results_view',{view});
}
function bindResultsTabs(){
 const tabs=resultsTabs();
 tabs.forEach((button,index)=>{
  button.onclick=()=>setResultsView(button.dataset.resultsView,{reveal:true});
  button.onkeydown=event=>{
   if(event.altKey||event.ctrlKey||event.metaKey||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
   event.preventDefault();
   const next=event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1):tabs[(index+(event.key==='ArrowLeft'?tabs.length-1:1))%tabs.length];
   if(!next?.disabled)setResultsView(next.dataset.resultsView,{focus:true,reveal:true});
  };
 });
}
function restoreResultsRoute(){
 const want=new URLSearchParams(location.search).get('view')==='map'?'map':'shortlist';
 if(state.stage!=='results'){
  state.view=want;
  persistSession();
  return;
 }
 const view=want==='map'&&state.results.length?'map':'shortlist';
 if(view===state.view)return;
 setResultsView(view,{fromHistory:true});
 if(!document.querySelector('dialog[open]'))titleFocus();
}
function rankingNote(){return state.mode==='average'?'Sorts by the average of your two matches.':'Sorts by the weaker of your two matches.';}
function rankingExplanation(){return state.mode==='average'?'A strong match for one reader can outweigh a weaker match for the other. Scores are model similarities, not ratings or probabilities of enjoyment.':'Books score higher when the less-matched reader is a better match. Scores are model similarities, not ratings or probabilities of enjoyment.';}
function animateRanking(previous){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.classList.contains('reduce-motion'))return;
 $$('.result-card[data-result]').forEach(card=>{const before=previous.get(card.dataset.result),after=card.getBoundingClientRect();if(!before||Math.abs(before.top-after.top)<1||before.bottom<0&&after.bottom<0||before.top>innerHeight&&after.top>innerHeight||typeof card.animate!=='function')return;card.animate([{transform:`translateY(${before.top-after.top}px)`},{transform:'translateY(0)'}],{duration:460,easing:'cubic-bezier(.22,1,.36,1)'});});
}

function bindResults(){
 $('#edit-picks').onclick=editPicks;
 $('#open-galaxy').onclick=()=>{setResultsView('map',{reveal:true});titleFocus();};
 $('#aggregation').onchange=event=>showResults({mode:event.target.value,rerank:true});
 resultMap=new DeskGalaxy($('#large-map'),{
  goodreadsModel:apiConnection.health?.artifactFingerprint==='cb4457b668e3561692d557a44a54378966fc400719120162c2838a76258e0164',
  onSelect:id=>{state.selected=id;persistSession();$$('.result-card[data-result]').forEach(card=>card.classList.toggle('selected',card.dataset.result===id));},
  onInspect:(id,source)=>openDetail(id,{kind:'map',id,source}),onFavorite:(id,source)=>openFavorite(id,{kind:'favorite-map',id,source})
 });
 bindResultsTabs();
 $('#copy-shortlist').onclick=async()=>{
  const status=$('#copy-status'),text=shortlistText(state.results,state.choice),copied=await copyShortlistText(text);
  if(!status.isConnected||$('#copy-status')!==status||state.stage!=='results')return;
  if(shortlistText(state.results,state.choice)!==text){status.textContent='The shortlist changed. Copy it again.';toast('The shortlist changed. Please copy again.');return;}
  status.textContent=copied?'Shortlist copied.':'Clipboard unavailable. Copy the text manually.';
  if(copied){toast('Shortlist copied.');if(!$('#copy-fallback').hidden)$('#copy-help').textContent='This shortlist is also available to copy manually.';}
  else showShortlistText(true);
  $('#shortlist-options').open=false;if(copied)$('#shortlist-options summary').focus({preventScroll:true});
  recorder.record('copy_shortlist',{outcome:copied?'copied':'manual'});
 };
 $('#show-shortlist').onclick=()=>{showShortlistText(false);$('#shortlist-options').open=false;};
 $('#select-copy-text').onclick=()=>{$('#shortlist-text').focus();$('#shortlist-text').select();};
 $('#close-copy-fallback').onclick=()=>{$('#copy-fallback').hidden=true;$('#shortlist-options summary').focus({preventScroll:true});};
 $('#shortlist-text').onkeydown=event=>{if(event.key==='Escape'){$('#copy-fallback').hidden=true;$('#shortlist-options summary').focus({preventScroll:true});}};
 renderResultsContent();
}
function showShortlistText(failed=false){
 const text=shortlistText(state.results,state.choice);$('#copy-fallback').hidden=false;$('#copy-help').textContent=failed?'Clipboard unavailable. Select this text and copy it.':'Select this text and use your copy shortcut.';$('#shortlist-text').value=text;$('#shortlist-text').focus();$('#shortlist-text').select();
}
function decisionHTML(){
 const choice=state.results.find(result=>result.book.id===state.choice),count=state.results.filter(result=>bothWilling(state.votes[result.book.id])).length;
 if(choice)return `<section class="decision-strip confirmed" aria-labelledby="decision-heading"><div class="saved-jacket" aria-hidden="true">${bookTile(choice.book,{compact:true})}</div><div class="decision-copy"><h2 id="decision-heading" tabindex="-1">Your next read</h2><p><strong>${escape(choice.book.title)}</strong><span>${escape(choice.book.author)}</span></p><small class="saved-choice-status">Chosen together${sessionStore.available?' · Saved in this tab':''}</small></div><div class="decision-actions"><button id="review-choice" class="primary">View reasons</button><button id="revoke-choice" class="secondary">Undo choice</button></div>${apiMode?feedbackHTML(choice.book.id):''}</section>`;
 if(state.deferred)return `<section class="decision-strip deferred" aria-labelledby="decision-heading"><div class="decision-copy"><h2 id="decision-heading" tabindex="-1">No book chosen yet</h2><p>Your shortlist is still here.</p></div><button id="reopen-choice" class="secondary">Keep looking</button></section>`;
 if(!count)return '';
 return `<section class="decision-strip open" aria-labelledby="decision-heading"><div class="decision-copy"><h2 id="decision-heading" tabindex="-1">Choose one together</h2>${count?`<p>${count} ${count===1?'book you both want':'books you both want'} to read.</p>`:''}</div><button id="defer-choice" class="quiet">Decide later</button></section>`;
}
function feedbackKey(id){return JSON.stringify([state.modelVersion,state.artifactFingerprint,id]);}
function feedbackHTML(id){
 const status=state.feedback[feedbackKey(id)];
 return `<div class="anonymous-feedback"><p role="status">${status==='sent'?'Anonymous feedback received. Your choice is still yours to change.':status==='pending'?'Sending anonymous feedback…':status==='unknown'?'Delivery could not be confirmed. Your choice is kept here. We won’t resend automatically.':'Your choice is saved in this tab. Sending anonymous feedback shares this book, the model version and “would read”; your individual interests stay here.'}</p><button id="send-feedback" class="quiet" ${status?'disabled':''}>${status==='sent'?'Feedback sent':'Send anonymous feedback'}</button></div>`;
}
async function sendFeedback(){
 const id=state.choice;if(!id||!bothWilling(state.votes[id])||!state.modelVersion)return;
 const key=feedbackKey(id);if(state.feedback[key])return;
 state.feedback[key]='pending';renderResultsContent();
 try{await api.feedback({bookId:id,vote:'would_read',modelVersion:state.modelVersion,artifactFingerprint:state.artifactFingerprint});state.feedback[key]='sent';}
 catch{state.feedback[key]='unknown';}
 if(state.stage==='results'&&!state.pending)renderResultsContent();
}
function bindDecision(){
 $('#send-feedback')?.addEventListener('click',sendFeedback);
 $('#review-choice')?.addEventListener('click',()=>openDetail(state.choice));
 $('#revoke-choice')?.addEventListener('click',()=>{recorder.record('revoke_choice',{rank:state.results.findIndex(result=>result.book.id===state.choice)+1});state.choice=null;state.voteUndo=null;renderResultsContent();$('#decision-heading').focus({preventScroll:true});toast('Choice undone. Your interests are kept.');});
 $('#defer-choice')?.addEventListener('click',()=>{deferChoice(state);renderResultsContent();$('#decision-heading').focus({preventScroll:true});recorder.record('defer_choice');});
 $('#reopen-choice')?.addEventListener('click',()=>{state.deferred=false;state.voteUndo=null;renderResultsContent();const target=state.view==='map'?mapNode(state.selected):findData('data-result',state.selected,$('#result-list'));(target||$('#review-next')||$('#view-map'))?.focus({preventScroll:true});});
}
function renderResultsContent(comparisonFocus=null){
 persistSession();
 if(state.pending){$('#pair-review').hidden=true;$('#comparison-tray').hidden=true;$('#result-list').innerHTML='<div class="empty-message">Updating your shortlist…</div>';$('#decision-panel').innerHTML='';if(state.results.length)resultMap.update(state.a,state.b,state.results,state.selected,state.galaxy,{votes:state.votes,choice:state.choice});return;}
 if(!state.results.length){setResultsView('shortlist');$('#pair-review').hidden=true;$('#comparison-tray').hidden=true;$('#result-list').innerHTML='<div class="empty-message"><p>No new books are available for this pair.</p><p>Your favorites are kept. Change one or more to try again.</p><button id="empty-edit-picks" class="secondary">Change favorites</button></div>';$('#decision-panel').innerHTML='';$('#taste-map-panel').hidden=true;$('#empty-edit-picks').onclick=editPicks;return;}
 pageObserver?.disconnect();$('#decision-panel').innerHTML=decisionHTML();bindDecision();
 renderPairReview();
 const visible=visibleReviews(state.results,state.votes,state.reviewFilter);
 $('#result-list').innerHTML=visible.length?visible.map(result=>{const index=state.results.indexOf(result),id=result.book.id,compared=state.comparison.includes(id);return `<article class="shortlist-entry">${shortlistCardHTML(result,index,{votes:state.votes[id]||{},selected:state.selected===id,chosen:state.choice===id,api:apiMode})}<div class="shortlist-entry-actions"><button data-compare="${escape(id)}" aria-label="${compared?'Remove':'Add'} ${escape(result.book.title)} ${compared?'from':'to'} comparison" aria-pressed="${compared}" ${state.comparison.length===2&&!compared?'disabled':''}>${compared?'In your comparison':'Add to comparison'}</button></div></article>`;}).join(''):`<div class="empty-message"><p>${state.reviewFilter==='mutual'?'No books have two Interested responses yet.':'Every book has a response from both readers.'}</p><p>Your full shortlist and saved interests are kept.</p><button id="show-all-reviews" class="secondary">Show all books</button></div>`;
 $$('[data-compare]',$('#result-list')).forEach(button=>button.onclick=()=>changeComparison(button.dataset.compare));
 $('#show-all-reviews')?.addEventListener('click',()=>{state.reviewFilter='all';renderResultsContent();findData('data-review-filter','all')?.focus({preventScroll:true});});
 $$('.result-card[data-result]',$('#result-list')).forEach(button=>button.onclick=()=>openDetail(button.dataset.result));
 $$('a[href^="../b/"]').forEach(link=>link.href=`../b/?v=20261201.1&${apiMode?'':seedQuery(state.a,state.b,state.mode)}`);
 resultMap.update(state.a,state.b,state.results,state.selected,state.galaxy,{votes:state.votes,choice:state.choice});pageObserver=revealItems($$('.result-card[data-result]',$('#result-list')),'recommendation');
 if(!$('#copy-fallback').hidden)$('#shortlist-text').value=shortlistText(state.results,state.choice);
 if($('#comparison-dialog')?.open)refreshComparison(comparisonFocus);
}
function renderPairReview(){
 const stamp=JSON.stringify([state.a,state.b,state.mode,state.modelVersion,state.artifactFingerprint]);
 if(state.comparisonStamp!==stamp){state.comparison=[];state.reviewFilter='all';state.comparisonStamp=stamp;}
 state.comparison=reconcileComparison(state.comparison,state.results);
 $('#pair-review').hidden=state.view!=='shortlist';$('#pair-review').innerHTML=pairReviewHTML(state.results,state.votes,state.reviewFilter,voteReceiptHTML(state));
 $('#pair-review [data-undo-vote]')?.addEventListener('click',restoreVote);
 $$('[data-review-filter]').forEach(button=>button.onclick=()=>{state.reviewFilter=button.dataset.reviewFilter;renderResultsContent();findData('data-review-filter',state.reviewFilter)?.focus({preventScroll:true});});
 $('#review-next').onclick=()=>{const progress=reviewProgress(state.results,state.votes),id=progress.needs[0]||progress.mutual[0]||state.results[0]?.book.id;if(id)openDetail(id);};
 $('#comparison-tray').hidden=state.view!=='shortlist';$('#comparison-tray').innerHTML=comparisonTrayHTML(state.comparison,state.results);
 $$('[data-compare-remove]').forEach(button=>button.onclick=()=>changeComparison(button.dataset.compareRemove));
 $('#clear-comparison')?.addEventListener('click',()=>{state.comparison=[];renderResultsContent();$('#review-next')?.focus({preventScroll:true});});
 $('#compare-leading')?.addEventListener('click',()=>{
  state.comparison=state.results.slice(0,2).map(result=>result.book.id);
  renderResultsContent();openComparison();
 });
 $('#open-comparison')?.addEventListener('click',openComparison);
}
function openComparison(){
 if(state.pending||state.comparison.length!==2)return;
 comparisonBook=state.comparison[0];focusSharedPick=false;refreshComparison();
 const dialog=$('#comparison-dialog');dialog.showModal();dialog.scrollTop=0;
 $('#comparison-title').focus({preventScroll:true});motionHook($('#comparison-body'),'comparison-reveal');
}
function changeComparison(id){
 const update=toggleComparison(state.comparison,id,state.results);state.comparison=update.ids;renderResultsContent();
 (findData('data-compare',id)||$('#review-next'))?.focus({preventScroll:true});
 toast(update.status==='full'?'Remove one book before adding another.':update.status==='unavailable'?'Choose a book from the current shortlist.':`${state.comparison.length} of 2 books in your comparison.`);
}
function refreshComparison(focus=null){
 const body=$('#comparison-body');body.innerHTML=comparisonHTML(state.comparison,state.results,state.votes,state.choice,comparisonBook);
 $$('[data-compare-switch]',body).forEach(button=>button.onclick=()=>{
  comparisonBook=button.dataset.compareSwitch;refreshComparison();
  findData('data-compare-switch',comparisonBook,body)?.focus({preventScroll:true});
  $('#comparison-dialog').scrollTop=0;motionHook($('.pair-comparison-book[data-active="true"]',body),'comparison-reveal');
 });
 $('#see-saved-choice')?.addEventListener('click',()=>{focusSharedPick=true;$('#comparison-dialog').close();});
 $$('[data-compare-vote]',body).forEach(select=>select.onchange=()=>{const id=select.dataset.compareVote,reader=select.dataset.reviewReader,value=select.value;const revoked=voteFor(state,id,reader,value);comparisonBook=id;renderResultsContent({id,reader});if(revoked)toast('Interest changed. The shared choice was undone.');});
 $$('[data-compare-choose]',body).forEach(button=>button.onclick=()=>{const id=button.dataset.compareChoose;if(!confirmChoice(state,id))return;comparisonBook=id;renderResultsContent({id,chosen:true});motionHook($('#see-saved-choice')?.parentElement,'choice-arrived');toast('Chosen together.');});
 if(focus?.chosen)$('#see-saved-choice')?.focus({preventScroll:true});
 else if(focus){
  const select=$$('[data-compare-vote]',body).find(node=>node.dataset.compareVote===focus.id&&node.dataset.reviewReader===focus.reader);
  select?.focus({preventScroll:true});
 }
}
function mapNode(id,source='inspector'){
 const container=$('#large-map');if(!container)return null;
 const live=(node)=>node?.getClientRects().length?node:null;
 const favoriteAction=area=>area?live(findData('data-map-inspect',id,area)):null;
 const summary=container.querySelector('.galaxy-selection-summary'),inspector=container.querySelector('.galaxy-inspector');
 const saved=source==='saved'?favoriteAction(container.querySelector('.galaxy-saved-pick')):null;
 const review=source==='summary'?favoriteAction(summary)||favoriteAction(inspector):favoriteAction(inspector)||favoriteAction(summary);
 return saved||review||live(findData('data-map-pick',id,container))||live(findData('data-id',id,container));
}
function restoreDetailFocus(trigger){
 if(trigger?.kind==='receipt'&&state.view==='shortlist'){const undo=$('#pair-review [data-undo-vote]');if(undo){undo.focus();return;}}
 let target;if(state.view==='map')target=mapNode(trigger?.id||state.selected,trigger?.source);else if($('#result-list')&&trigger?.kind!=='favorite-map')target=findData('data-result',trigger?.id||state.selected,$('#result-list'));
 if(target?.getClientRects?.().length)target.focus({preventScroll:true});
 else if(state.view==='shortlist'&&$('#review-next'))$('#review-next').focus({preventScroll:true});
 else titleFocus();
}
function detailHTML(result,index){
 const count=state.results.length;
 const adjacent=offset=>escape(state.results[(index+offset+count)%count].book.title);
 return `<div class="turn-toolbar"><span>Book ${index+1} of ${count}</span>
  <nav aria-label="Browse recommendations"><button id="prev-candidate" aria-label="Previous book: ${adjacent(-1)}">← Previous</button>
  <button id="next-candidate" aria-label="Next book: ${adjacent(1)}">Next →</button></nav></div>
  <div class="turn-work">${turnCardHTML(state,result,turnReader)}
  <p class="turn-help">Drag the card or choose a response.</p></div>
  <div class="turn-footer">${voteReceiptHTML(state)}
   <details class="detail-evidence" id="detail-evidence-panel" ${state.exploration?'open':''}><summary>Explore the connections</summary>
   <div class="reasons">${['a','b'].map(reader=>readerEvidenceHTML(result,reader,state[reader],state.exploration)).join('')}</div>
   <section id="evidence-explorer" class="evidence-explorer" hidden></section></details>
  </div>`;
}

function refreshDetail(id,focus){
 const evidenceOpen=$('#detail-evidence-panel')?.open;detailObserver?.disconnect();detailMode='recommendation';const index=state.results.findIndex(result=>result.book.id===id),dialog=$('#detail-dialog');
 const sameBook=dialog.dataset.bookId===id;dialog.dataset.bookId=id;$('#detail-body').innerHTML=detailHTML(state.results[index],index);if(sameBook&&evidenceOpen)$('#detail-evidence-panel').open=true;if(!sameBook)dialog.scrollTop=0;bindDetail(id);renderExplorer();if(focus)$(focus)?.focus({preventScroll:true});
 if(dialog.open)detailObserver=revealItems($$('.reason'),`reason-${id}`,dialog);
}
function openDetail(id,trigger={kind:'result',id},reader=nextReader(state.votes[id])){
 if(!state.results.some(result=>result.book.id===id))return;
 const dialog=$('#detail-dialog');turnReader=reader;if(!dialog.open)lastDetailTrigger=trigger;
 state.selected=id;state.exploration=null;renderResultsContent();refreshDetail(id);recorder.record('open_explanation',{rank:state.results.findIndex(result=>result.book.id===id)+1});
 if(!dialog.open)dialog.showModal();$('.turn-stage').classList.add('deal-in');$('#detail-title').focus({preventScroll:true});detailObserver=revealItems($$('.reason'),`reason-${id}`,dialog);
}
function navigateCandidate(direction){
 if(turnInFlight)return;
 const count=state.results.length,index=state.results.findIndex(result=>result.book.id===state.selected);
 showCandidate(state.results[(index+direction+count)%count].book.id);
}
function showCandidate(id,reader=nextReader(state.votes[id])){
 state.selected=id;state.exploration=null;turnReader=reader;
 if(lastDetailTrigger&&['result','map','map-action'].includes(lastDetailTrigger.kind))lastDetailTrigger.id=id;
 renderResultsContent();refreshDetail(id,'#detail-title');
 $('.turn-stage').classList.add('deal-in');
 recorder.record('open_explanation',{rank:state.results.findIndex(result=>result.book.id===id)+1});
}
function restoreVote(){
 if(turnInFlight)return;
 const change=undoReaderVote(state);
 if(!change)return;
 if($('#detail-dialog').open)showCandidate(change.id,change.reader);
 else openDetail(change.id,undefined,change.reader);
 $('#turn-prompt').focus({preventScroll:true});
 toast(`${readerName(change.reader)}’s last response was undone.`);
}
async function castReaderVote(id,reader,value,fromPose=''){
 const dialog=$('#detail-dialog'),card=$('#turn-card');
 if(turnInFlight||!dialog.open||dialog.dataset.bookId!==id||turnReader!==reader||state.votes[id]?.[reader]===value)return;
 turnInFlight=card;
 voteFor(state,id,reader,value);
 // Update the shortlist and persist even if the user closes the card mid-flight.
 renderResultsContent();
 const outcome=turnOutcome(state,id);
 recorder.record('vote',{rank:state.results.findIndex(result=>result.book.id===id)+1,reader,vote:value});
 card.setAttribute('aria-busy','true');
 try {
  await animateCardVote(card,value,outcome.kind==='advance'||outcome.kind==='shortlist',fromPose);
 } catch {
  // Cancelling presentation (for example by closing the dialog) never cancels a vote.
 } finally {
  if(turnInFlight===card)turnInFlight=null;
 }
 if(!card.isConnected||!dialog.open||dialog.dataset.bookId!==id)return;
 if(outcome.kind==='advance'){showCandidate(outcome.id);return;}
 if(outcome.kind==='shortlist'){
  setResultsView('shortlist');renderResultsContent();lastDetailTrigger={kind:'receipt'};
  dialog.close();toast('Back at your shortlist. Both responses saved.');return;
 }
 if(outcome.kind==='handoff')turnReader=outcome.reader;
 refreshDetail(id,outcome.kind==='confirm'?'#confirm-choice':'#turn-prompt');
}
function bindDetail(id){
 const card=$('#turn-card');
 bindTurnDrag(card,(value,pose)=>castReaderVote(id,turnReader,value,pose),()=>Boolean(turnInFlight));
 $$('[data-turn-reader]',card).forEach(button=>button.onclick=()=>{
  if(turnInFlight||turnReader===button.dataset.turnReader)return;
  turnReader=button.dataset.turnReader;refreshDetail(id,'#turn-prompt');
 });
 $$('[data-vote]',card).forEach(button=>button.onclick=event=>{
  if(event.detail>1)return;
  const [reader,value]=button.dataset.vote.split(':');castReaderVote(id,reader,value);
 });
 card.onkeydown=event=>{if(event.repeat&&(event.key==='Enter'||event.key===' '))event.preventDefault();};
 $('#detail-body [data-undo-vote]')?.addEventListener('click',restoreVote);
 $('#confirm-choice')?.addEventListener('click',()=>{
  if(turnInFlight||!confirmChoice(state,id))return;
  refreshDetail(id,'#return-to-results');renderResultsContent();
  motionHook($('.turn-choice'),'choice-arrived',520);
  recorder.record('confirm_choice',{rank:state.results.findIndex(result=>result.book.id===id)+1});toast('Chosen together.');
 });
 $('#return-to-results')?.addEventListener('click',()=>$('#detail-dialog').close());
 $('#prev-candidate').onclick=()=>navigateCandidate(-1);$('#next-candidate').onclick=()=>navigateCandidate(1);bindEvidence();
}
function bindEvidence(){
 $$('[data-seed]',$('#detail-body')).forEach(button=>button.onclick=()=>{const previous=state.exploration,fromTheme=previous?.kind==='theme'&&button.closest('.theme-favorites')&&button.dataset.reader===previous.reader;explorerTrigger=fromTheme?{kind:'theme',reader:previous.reader,theme:previous.theme}:{kind:'seed',reader:button.dataset.reader,id:button.dataset.seed};state.exploration={kind:'seed',reader:button.dataset.reader,id:button.dataset.seed,parentTheme:fromTheme?previous.theme:null};renderExplorer();$('#explorer-title').focus();});
 $$('[data-theme]',$('#detail-body')).forEach(button=>button.onclick=()=>{const reader=button.dataset.reader,theme=button.dataset.theme;if(state.exploration?.kind==='theme'&&state.exploration.reader===reader&&state.exploration.theme===theme){closeExplorer();return;}explorerTrigger={kind:'theme',reader,theme};state.exploration={kind:'theme',reader,theme};renderExplorer();$('#explorer-title').focus();});
}
function renderExplorer(){
 const region=$('#evidence-explorer');if(!region)return;const exploration=state.exploration,result=state.results.find(item=>item.book.id===state.selected);
 $$('[data-theme]',$('#detail-body')).forEach(button=>button.setAttribute('aria-pressed',String(exploration?.kind==='theme'&&button.dataset.reader===exploration.reader&&button.dataset.theme===exploration.theme)));
 region.hidden=!exploration;if(!exploration){region.innerHTML='';return;}
 const reader=exploration.reader;
 if(exploration.kind==='theme'){
  const matches=themeFavorites(state[reader],exploration.theme);
  region.innerHTML=`<div class="theme-inspector"><h3 id="explorer-title" tabindex="-1">${escape(exploration.theme)}</h3><p>${matches.length} of ${readerName(reader)}’s five favorites share this theme with ${escape(result.book.title)}.</p><div class="theme-favorites">${matches.map(book=>`<button class="evidence-seed" data-seed="${escape(book.id)}" data-reader="${reader}">${escape(book.title)} <span aria-hidden="true">↗</span></button>`).join('')}</div><button id="close-explorer" class="quiet">Back to reasons</button></div>`;
 }else{
  const book=byId(exploration.id),shared=book.tags.filter(theme=>result.book.tags.includes(theme));
  region.innerHTML=`<div class="seed-inspector"><div class="favorite-cover" aria-hidden="true">${bookTile(book,{compact:true})}</div><div class="favorite-info"><p>${readerName(reader)}’s favorite</p><h3 id="explorer-title" tabindex="-1">${escape(book.title)}</h3><p>${escape(book.author)}${book.year==null?'':` · ${book.year}`}</p><p>${shared.length?`Shared themes with ${escape(result.book.title)}: ${shared.map(escape).join(' · ')}.`:'No shared themes with this recommendation.'}</p>${exploration.parentTheme?'<button id="back-to-theme" class="secondary">Back to shared theme</button>':''}<button id="close-explorer" class="quiet">Back to reasons</button></div></div>`;
 }
 $('#close-explorer').onclick=closeExplorer;
 $('#back-to-theme')?.addEventListener('click',()=>{state.exploration={kind:'theme',reader,theme:exploration.parentTheme};renderExplorer();$('#explorer-title').focus();});bindEvidence();
}
function closeExplorer(){
 const trigger=explorerTrigger;state.exploration=null;renderExplorer();
 const target=trigger?.kind==='seed'?$$('[data-seed]',$('#detail-body')).find(node=>node.dataset.seed===trigger.id&&node.dataset.reader===trigger.reader):$$('[data-theme]',$('#detail-body')).find(button=>button.dataset.reader===trigger?.reader&&button.dataset.theme===trigger?.theme);
 (target||$('#detail-title'))?.focus({preventScroll:true});
}
function openFavorite(id,trigger){
 const book=byId(id);if(!book||!state.a.includes(id)&&!state.b.includes(id))return;
 const dialog=$('#detail-dialog'),readers=['a','b'].filter(reader=>state[reader].includes(id)),links=favoriteReferences(state.results,id);lastDetailTrigger=trigger;detailMode='favorite';state.exploration=null;detailObserver?.disconnect();delete dialog.dataset.bookId;
 $('#detail-body').innerHTML=`<section class="favorite-inspector"><div class="favorite-cover" aria-hidden="true">${bookTile(book)}</div><div class="favorite-info"><p>${readers.map(readerName).join(' and ')} favorite</p><h2 id="detail-title" tabindex="-1">${escape(book.title)}</h2><p>${escape(book.author)}${book.year==null?'':` · ${book.year}`}</p><div class="evidence-tags">${book.tags.map(theme=>`<span>${escape(theme)}</span>`).join('')}</div><h3>Connected recommendations</h3><div class="favorite-links">${links.length?links.map(item=>`<button class="evidence-seed" data-candidate="${escape(item.result.book.id)}"><strong>${escape(item.result.book.title)}</strong><span>Reference for ${item.readers.map(readerName).join(' and ')}</span></button>`).join(''):'<p>No current explanation uses this favorite as its direct reference.</p>'}</div><button id="close-favorite" class="secondary">Back to taste galaxy</button></div></section>`;
 $$('[data-candidate]',$('#detail-body')).forEach(button=>button.onclick=()=>openDetail(button.dataset.candidate));$('#close-favorite').onclick=()=>dialog.close();
 if(!dialog.open)dialog.showModal();$('#detail-title').focus({preventScroll:true});
}

installBridge({
 read:()=>({a:[...state.a],b:[...state.b],mode:state.mode,stage:state.stage,fixture:apiMode?(state.modelVersion||apiConnection.health?.modelVersion||'api'):'manual-tags-v1',recommendations:state.results.map(result=>result.book.id)}),
 apply:async data=>{
  pendingRecovery=null;
  api?.requests.cancel('favorites');api?.requests.cancel('pick');api?.requests.cancel('search');clearTimeout(searchTimer);state.picking=false;state.searchBusy=false;state.searchError='';
  api?.requests.cancel('recommend');state.pending=false;state.a=data.a;state.b=data.b;state.mode=data.mode;state.samplePair=false;clearDecision(state);state.undo=null;state.handoff='';state.exploration=null;state.query='';state.searchResults=[];state.filter='all';state.reader='a';state.stage='select';state.results=[];state.selected=null;render();
  if(state.a.length===5&&state.b.length===5)await showResults();
 },
 find:()=>showResults()
});

syncMotionControl();
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',syncMotionControl);
startBookshopEffects();
if(!['/s','/join','/mine'].includes(location.pathname)&&new URLSearchParams(location.search).get('remote')!=='1')window.addEventListener('popstate',restoreResultsRoute);
document.addEventListener('keydown',event=>{if(event.key!=='/'||event.ctrlKey||event.metaKey||event.altKey||event.defaultPrevented||event.target.closest('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]'))return;if(state.stage==='select'&&!$('#search')?.disabled){event.preventDefault();focusCatalogueSearch();}});
if(['/s','/join','/mine'].includes(location.pathname)||new URLSearchParams(location.search).get('remote')==='1')startRemote();
else{recorder.record('start');render();if(apiMode)connectApi();}
