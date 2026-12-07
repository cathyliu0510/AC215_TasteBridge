import {escape,toast} from './shared/ui.mjs';
import {shopBrand} from './desk-bookshop.mjs';
import {TasteBridgeClient,mapApiBook} from '../api/client.mjs';
import {cacheApiBooks,enableApiCatalogue} from './shared/catalog.mjs';
import {DeskGalaxy} from './desk-galaxy.mjs';

export function privateToken(){
 const bytes=crypto.getRandomValues(new Uint8Array(32));
 return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
export function invitationFor(owner){
 return crypto.subtle.digest('SHA-256',new TextEncoder().encode(`tastebridge:friend:v1:${owner}`)).then(hash=>btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+','-').replaceAll('/','_').replaceAll('=',''));
}
export function remoteLink(token,base=location.href){
 const url=new URL('/a/?api=1&remote=1',base);url.hash=`reader=${token}`;return url.href;
}
export function startRemote(){
 document.body.dataset.remote='true';
 enableApiCatalogue();
 const root=document.createElement('div');root.id='remote-desk';document.body.append(root);
 const client=new TasteBridgeClient({baseUrl:new URL('/api',location.href).href});
 const key='tastebridge:remote:v1';
 let saved=null;try{saved=JSON.parse(localStorage.getItem(key));}catch{}
 const incoming=new URLSearchParams(location.hash.slice(1)).get('reader');
 let token=incoming||saved?.token||null,invite=incoming===saved?.token||!incoming?saved?.invite:null;
 let snapshot=null,busy=false,error='',notice='',search=[],query='',searching=false,searchEpoch=0,searchTimer,map=null,mapOpen=false,retry=null,storageWarning='',catalogueLabel='Connecting to the catalogue…',operationEpoch=0,polling=false,invalidLink=false;
 const valid=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
 if(!valid(token)){if(incoming){error='This private link is invalid. Ask your friend for a new invitation.';invalidLink=true;}token=null;invite=null;}
 function persist(){
  try{localStorage.setItem(key,JSON.stringify({token,invite}));}catch{storageWarning='This browser cannot remember your link. Bookmark your private return link before closing.';}
  if(token)history.replaceState(null,'',remoteLink(token));
 }
 async function api(path,{body}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch(`/api/sessions${path}`,{method:body?'POST':'GET',credentials:'omit',signal:controller.signal,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
   const data=await response.json();
   if(!response.ok){const failure=new Error(typeof data.detail==='string'?data.detail:'We could not save that. Please try again.');failure.status=response.status;throw failure;}
   return data;
  }catch(e){if(e.status)throw e;throw new Error('Connection interrupted. Your saved books are safe. Reconnect and try again.');}
  finally{clearTimeout(timer);}
 }
 async function adopt(value){snapshot=value;if(value.role===0)invite=await invitationFor(token);persist();}
 async function run(operation,message='Saved.',focus=null){
  if(busy)return;++operationEpoch;busy=true;error='';render();
  try{await adopt(await operation());notice=message;retry=null;toast(message);}
  catch(e){error=e.message;toast(error);retry=operation;if(e.status===404)invalidLink=true;if(e.status===409){try{await adopt(await api('/current'));retry=null;}catch{}}}
  finally{busy=false;render();if(focus)root.querySelector(focus)?.focus();}
 }
 function act(body,message,focus){return run(()=>api('/current',{body}),message,focus);}
 async function create(){
  if(invalidLink){token=null;invite=null;invalidLink=false;}
  if(!token){token=privateToken();invite=await invitationFor(token);persist();}
  return run(()=>api('',{body:{owner:token}}),'Your pair is ready. Share the invitation, then pick your books.','#remote-title');
 }
 async function refresh({join=false}={}){
  if(!token||busy)return;
  await run(()=>api('/current',join?{body:{kind:'join'}}:{}),'Connected. Your progress is saved.');
 }
 function resultsHTML(){
  const result=snapshot.result,total=result.recommendations.length;
  if(!total)return '<section class="remote-outcome"><h2>No suggestions available for this pair</h2><p>Start a new pair with different favorites to try again.</p></section>';
  const chosen=result.recommendations.find(r=>r.book.book_id===snapshot.choice);
  let outcome=chosen?`<section class="remote-outcome"><p>Our next read</p><h2>${escape(chosen.book.title)}</h2><p>You both said yes. This is your highest-ranked mutual yes.</p></section>`:snapshot.complete?`<section class="remote-outcome"><h2>${snapshot.mutual.length?'A shared read is ready':'No shared yes this time'}</h2><p>${snapshot.mutual.length?'Your shared choice is saved.':'No pressure to settle. Start a new pair and try different favorites.'}</p></section>`:`<section class="remote-outcome"><h2>${Object.keys(snapshot.votes).length===total?'Your answers are in. Waiting for your friend.':'Which would you read?'}</h2><p>Answer all ${total} books independently. When both finish, your highest-ranked mutual yes becomes your shared read. Answers are final for this pair.</p></section>`;
  return `${outcome}<div class="remote-section-heading"><h2>Our ${total} suggestions</h2><button id="remote-map-toggle" class="secondary" aria-expanded="${mapOpen}">${mapOpen?'Close':'Explore'} Taste Galaxy</button></div><p>One saved shortlist for both of you · ${escape(result.model_version)} · ${result.aggregation==='least_misery'?'Best fit for the less well-served reader':'Average fit'}</p>${mapOpen?'<div id="remote-map"></div>':''}<div class="remote-results">${result.recommendations.map(r=>{
   const id=r.book.book_id,answer=Object.hasOwn(snapshot.votes,id)?snapshot.votes[id]:null;
   return `<article class="remote-result" id="remote-book-${r.rank}"><p class="remote-eyebrow">Suggestion ${r.rank}</p><h3>${escape(r.book.title)}</h3><p>${escape(r.book.author)}</p><details><summary>Why this book for each reader?</summary><p><strong>Reader A:</strong> ${escape(r.reasons.reader_a.text)}</p><p><strong>Reader B:</strong> ${escape(r.reasons.reader_b.text)}</p></details><fieldset ${busy||answer?'disabled':''}><legend>${answer?`Your answer: ${answer==='yes'?'Yes, I’d read it':answer==='no'?'No, not for me':'Unsure'}`:'Would you read this? Answer once.'}</legend>${['yes','no','unsure'].map(v=>`<button class="${answer===v?'primary':'secondary'}" data-remote-vote="${v}" data-id="${escape(id)}" aria-pressed="${answer===v}">${v==='yes'?'Yes':v==='no'?'No':'Unsure'}</button>`).join('')}</fieldset></article>`;
  }).join('')}</div>`;
 }
 function selectionHTML(){
  const own=snapshot.books,locked=snapshot.ready;
  return `<section class="remote-selection"><h2>${locked?'Your five are ready':'Pick five books you love'}</h2><p>${locked?'Your books are locked. Your friend can finish whenever they like; you can close this tab and return.':'Search by title or author. Your selection saves after every change. Mark ready when all five feel right.'}</p><ol class="remote-picks">${own.map(b=>`<li><span><strong>${escape(b.title)}</strong><small>${escape(b.author)}</small></span>${!locked?`<button class="quiet" data-remote-remove="${escape(b.book_id)}" ${busy?'disabled':''} aria-label="Remove ${escape(b.title)}">Remove</button>`:''}</li>`).join('')}</ol>${!locked?`${snapshot.picks.length===5?`<button id="remote-ready" class="primary" ${busy?'disabled':''}>${busy?'Saving…':'These are my five — I’m ready'}</button><p>Ready locks your favorites for this pair. You’ll both see explanations referencing these books.</p>`:''}${snapshot.picks.length<5?`<form id="remote-search-form" role="search"><label for="remote-search">Find a favorite</label><div class="remote-search-line"><input id="remote-search" type="search" maxlength="100" value="${escape(query)}" placeholder="Book title or author" autocomplete="off"><button class="secondary" type="submit">Search</button></div></form><p id="remote-search-status" role="status">${searching?'Searching…':query&&search.length===0?'No books found. Try a shorter title or the author’s name.':search.length?`${search.length} books found`:''}</p><ul class="remote-search-results">${search.map(b=>`<li><span><strong>${escape(b.title)}</strong><small>${escape(b.author)}</small></span><button class="secondary" data-remote-add="${escape(b.id)}" aria-label="Add ${escape(b.title)}" ${busy||snapshot.picks.includes(b.id)?'disabled':''}>${snapshot.picks.includes(b.id)?'Added':'Add'}</button></li>`).join('')}</ul>`:'<p>Five selected. Review them above, then mark ready.</p>'}`:''}</section>`;
 }
 function render(){
  const active=document.activeElement,focusId=root.contains(active)?active.id:null,selection=active?.selectionStart;
  map?.destroy();map=null;
  const title=!snapshot?'Different places.<br>One next read.':snapshot.result?'Your shared reading desk':`You’re Reader ${snapshot.role===0?'A':'B'}`;
  root.innerHTML=`<a class="skip-link" href="#remote-main">Skip to your reading desk</a><header class="site-header"><a class="brand" href="/a/?api=1" aria-label="TasteBridge home">${shopBrand}</a><a href="/a/?api=1">Same-device desk</a></header><main id="remote-main" class="remote-main" data-session="${Boolean(snapshot)}" tabindex="-1"><p class="remote-eyebrow">TasteBridge · Start together</p><h1 id="remote-title" tabindex="-1">${title}</h1><p class="remote-lead">${snapshot?'Pick your favorites here. Your friend can finish later.':'Invite a friend. Pick five favorites each. Find a book you both want to read — today or whenever you’re ready.'}</p><p class="remote-catalogue">${escape(catalogueLabel)}</p><div id="remote-feedback">${busy?'Saving…':escape(error||notice)}</div>${error?`<div class="remote-error"><button id="remote-retry" class="secondary">Try again</button><button id="remote-refresh" class="quiet">Refresh saved progress</button><p>Invalid or expired invitation? Ask your friend for a new pair, or start your own below.</p></div>`:''}${storageWarning?`<p role="alert">${escape(storageWarning)}</p>`:''}
  ${snapshot?`<section class="remote-progress" aria-label="Pair progress"><div><strong>You · ${snapshot.ready?'Ready':`${snapshot.picks.length}/5 favorites`}</strong><span>${snapshot.result?`${Object.keys(snapshot.votes).length}/${snapshot.result.recommendations.length} answers saved`:'Saved to your private link'}</span></div><div><strong>Your friend · ${snapshot.friend.ready?'Ready':`${snapshot.friend.count}/5 favorites`}</strong><span>${snapshot.result?`${snapshot.friend.votes}/${snapshot.result.recommendations.length} answers saved`:snapshot.friend.joined?'Joined · can finish later':'Invitation not opened yet'}</span></div></section>
  <details class="remote-links" ${!snapshot.friend.joined&&invite?'open':''}><summary>Invite & private return link</summary>${invite?`<label for="remote-invite">Send this invitation to your friend (Reader B)</label><div class="remote-link-row"><input id="remote-invite" readonly value="${escape(remoteLink(invite))}"><button class="secondary" data-copy="remote-invite">Copy invite</button><button class="secondary" id="remote-share">Share</button></div>`:''}<label for="remote-return">Your private return link (Reader ${snapshot.role===0?'A':'B'}) — keep this for yourself</label><div class="remote-link-row"><input id="remote-return" readonly value="${escape(remoteLink(token))}"><button class="secondary" data-copy="remote-return">Copy my link</button></div><p>Bookmark your link to return from any device. Anyone with it can act as you. Only send the invitation to your friend. Duplicate openings use the same reader role.</p></details>${snapshot.result?resultsHTML():selectionHTML()}<p class="remote-expiry">Saved until ${new Date(snapshot.expires_at*1000).toLocaleString()}. This pair expires seven days after it starts.</p><details><summary>Start a different pair</summary><p>Your current pair stays available through its private links until it expires. Save your return link first.</p><button id="remote-new" class="secondary" ${busy?'disabled':''}>Start a new pair</button></details>`:`<ol class="remote-steps"><li>Share an invitation</li><li>Pick five favorites each, at your own pace</li><li>Vote independently on the same five suggestions</li><li>See your shared read</li></ol><button id="remote-create" class="primary" ${busy?'disabled':''}>${busy?'Starting…':'Start together'}</button><p>No account needed. Private links last seven days. Your favorites are shared through the recommendation explanations when both readers are ready.</p><p><a href="/a/?api=1">Sharing one device? Take turns at the desk</a></p>${token?`<button id="remote-new" class="secondary" ${busy?'disabled':''}>Start a new pair</button>`:''}`}</main>`;
  root.querySelector('.skip-link').onclick=event=>{event.preventDefault();const main=root.querySelector('#remote-main');main.focus();main.scrollIntoView();};
  root.querySelector('#remote-create')?.addEventListener('click',create);
  root.querySelector('#remote-new')?.addEventListener('click',()=>{if(busy)return;++operationEpoch;++searchEpoch;clearTimeout(searchTimer);token=null;invite=null;snapshot=null;error='';notice='';query='';search=[];searching=false;retry=null;create();});
  root.querySelector('#remote-retry')?.addEventListener('click',()=>retry?run(retry):refresh({join:true}));
  root.querySelector('#remote-refresh')?.addEventListener('click',()=>refresh({join:true}));
  root.querySelectorAll('[data-copy]').forEach(button=>button.onclick=async()=>{
   const input=root.querySelector(`#${button.dataset.copy}`);input.select();
   try{await navigator.clipboard.writeText(input.value);notice='Link copied.';toast(notice);root.querySelector('#remote-feedback').textContent=notice;button.textContent='Copied';}catch{root.querySelector('#remote-feedback').textContent='Select and copy the link above.';input.focus();}
  });
  root.querySelector('#remote-share')?.addEventListener('click',async()=>{try{if(navigator.share)await navigator.share({title:'Read together on TasteBridge',text:'Join me and choose five favorite books, whenever you’re ready.',url:remoteLink(invite)});else root.querySelector('[data-copy="remote-invite"]').click();}catch{}});
  root.querySelector('#remote-ready')?.addEventListener('click',()=>act({kind:'ready',revision:snapshot.revision},'Your five are ready. Waiting for your friend.','#remote-title'));
  root.querySelectorAll('[data-remote-add]').forEach(button=>button.onclick=()=>act({kind:'picks',revision:snapshot.revision,picks:[...snapshot.picks,button.dataset.remoteAdd]},'Favorite saved.',snapshot.picks.length===4?'#remote-title':'#remote-search'));
  root.querySelectorAll('[data-remote-remove]').forEach(button=>button.onclick=()=>act({kind:'picks',revision:snapshot.revision,picks:snapshot.picks.filter(i=>i!==button.dataset.remoteRemove)},'Favorite removed.','#remote-title'));
  root.querySelectorAll('[data-remote-vote]').forEach(button=>button.onclick=()=>act({kind:'vote',book_id:button.dataset.id,vote:button.dataset.remoteVote},'Your answer is saved.','#remote-title'));
  const searchInput=root.querySelector('#remote-search');
  async function doSearch(){
   const epoch=++searchEpoch;textQuery();searching=true;render();
   try{const found=await client.searchBooks(query,{limit:25});if(epoch!==searchEpoch)return;search=found;error='';}
   catch(e){if(epoch!==searchEpoch)return;error=e.message;}
   finally{if(epoch===searchEpoch){searching=false;render();}}
  }
  function textQuery(){query=(root.querySelector('#remote-search')?.value??query).trim();}
  searchInput?.addEventListener('input',()=>{query=searchInput.value;clearTimeout(searchTimer);searchTimer=setTimeout(doSearch,300);});
  root.querySelector('#remote-search-form')?.addEventListener('submit',event=>{event.preventDefault();clearTimeout(searchTimer);doSearch();});
  root.querySelector('#remote-map-toggle')?.addEventListener('click',()=>{mapOpen=!mapOpen;render();root.querySelector('#remote-map-toggle').focus();});
  if(mapOpen&&snapshot?.result){
   const r=snapshot.result,convert=p=>({id:p.book_id,title:p.title,x:p.x,y:p.y});
   const points=[...r.galaxy.reader_a,...r.galaxy.reader_b];
   cacheApiBooks(points.map(p=>({id:p.book_id,title:p.title,author:'Reader favorite',tags:[]})));
   const results=r.recommendations.map(item=>({rank:item.rank,book:cacheApiBooks([mapApiBook(item.book,{full:true})],{full:true})[0],score:item.score,fitA:item.fit_a,fitB:item.fit_b,position:item.position,reasons:{a:{seedId:item.reasons.reader_a.seed_id,seedTitle:item.reasons.reader_a.seed_title,tags:item.reasons.reader_a.shared_shelves,text:item.reasons.reader_a.text},b:{seedId:item.reasons.reader_b.seed_id,seedTitle:item.reasons.reader_b.seed_title,tags:item.reasons.reader_b.shared_shelves,text:item.reasons.reader_b.text}}}));
   map=new DeskGalaxy(root.querySelector('#remote-map'),{goodreadsModel:!r.model_version.includes('toy'),onInspect:id=>{const rank=r.recommendations.find(x=>x.book.book_id===id)?.rank;root.querySelector(`#remote-book-${rank}`)?.scrollIntoView({behavior:'smooth'});}});
   map.update(r.galaxy.reader_a.map(p=>p.book_id),r.galaxy.reader_b.map(p=>p.book_id),results,null,{a:r.galaxy.reader_a.map(convert),b:r.galaxy.reader_b.map(convert),bridges:r.galaxy.bridges.map(convert)});
  }
  if(focusId){const next=root.querySelector(`#${focusId}`);if(next){next.focus({preventScroll:true});if(selection!=null&&next.type==='search')next.setSelectionRange(selection,selection);}}
 }
 render();if(token){history.replaceState(null,'',remoteLink(token));refresh({join:true});}
 client.health().then(health=>{catalogueLabel=`Connected catalogue · ${health.numBooks.toLocaleString()} books${health.modelVersion.includes('sample')?' · Sample model':health.modelVersion.includes('synthetic')?' · Synthetic training data':''}`;const label=root.querySelector('.remote-catalogue');if(label)label.textContent=catalogueLabel;}).catch(()=>{catalogueLabel='The catalogue is currently unavailable. Try reconnecting.';const label=root.querySelector('.remote-catalogue');if(label)label.textContent=catalogueLabel;});
 setInterval(async()=>{
  if(!token||!snapshot||busy||polling||document.hidden)return;
  const epoch=operationEpoch,requestToken=token;polling=true;
  try{const value=await api('/current');if(epoch!==operationEpoch||requestToken!==token||busy)return;const changed=JSON.stringify(value)!==JSON.stringify(snapshot);snapshot=value;if(changed){notice='Your friend’s progress updated.';toast(notice);render();}}
  catch(e){if(epoch===operationEpoch&&requestToken===token&&!busy&&!error){error=e.message;render();}}
  finally{polling=false;}
 },3000);
 window.addEventListener('online',()=>refresh({join:true}));
 window.addEventListener('hashchange',()=>location.reload());
}
