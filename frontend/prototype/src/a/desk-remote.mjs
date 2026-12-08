import {escape,toast} from './shared/ui.mjs';
import {shopBrand} from './desk-bookshop.mjs';
import {TasteBridgeClient,mapApiBook} from '../api/client.mjs';
import {cacheApiBooks,enableApiCatalogue} from './shared/catalog.mjs';
import {DeskGalaxy} from './desk-galaxy.mjs';
import {remoteAvailability} from './desk-remote-availability.mjs';

export function privateToken(){
 const bytes=crypto.getRandomValues(new Uint8Array(32));
 return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
export function remoteLink(token,base=location.href,kind='return'){
 const url=new URL(kind==='invite'?'/join':'/mine',base);url.hash=token;return url.href;
}
export function startRemote(){
 document.body.dataset.remote='true';
 enableApiCatalogue();
 const root=document.createElement('div');root.id='remote-desk';document.body.append(root);
 const client=new TasteBridgeClient({baseUrl:new URL('/api',location.href).href});
 const key='tastebridge:remote:v1',tabKey='tastebridge:remote:tab:v2';
 const secure=window.isSecureContext;
 let availability=secure?'checking':'insecure',availabilityEpoch=0;
 let saved=null,tabSaved=null;try{saved=JSON.parse(localStorage.getItem(key));}catch{}try{tabSaved=JSON.parse(sessionStorage.getItem(tabKey));}catch{}
 const fragment=location.hash.slice(1),pendingEntry=history.state?.tastebridgePending;
 const fromFragment=fragment.startsWith('reader=')?new URLSearchParams(fragment).get('reader'):fragment||null;
 const incoming=fromFragment||pendingEntry?.token||null,linkPath=fromFragment?location.pathname:pendingEntry?.path||location.pathname;
 const selectedRecord=history.state?.tastebridgeDesk||tabSaved||saved;
 let token=incoming||selectedRecord?.token||null,invite=null;
 let pendingCreate=Boolean(!incoming&&selectedRecord?.pendingCreate),preserveRemembered=Boolean(incoming?saved?.token&&incoming!==saved.token:selectedRecord?.preserveRemembered);
 let pendingSwitch=Boolean(incoming&&saved?.role===0&&(saved.invitation===incoming||saved.invite===incoming)),inviteCopied=false,returnOpen=false,manualCopy=null,errorKind='',localVotes=Object.create(null),draftVotes=Object.create(null);
 let snapshot=null,busy=false,error='',notice='',search=[],query='',searching=false,searchEpoch=0,searchTimer,map=null,mapOpen=false,retry=null,storageWarning='',catalogueLabel='Connecting to the catalogue…',operationEpoch=0,polling=false,invalidLink=false;
 if(['/join','/mine'].includes(linkPath)&&!incoming){token=null;invite=null;pendingSwitch=false;error=linkPath==='/mine'?'Part of your return link is missing. Open the full private link you saved.':'Part of this link is missing. Open the complete link from your friend’s message.';errorKind='invalid';invalidLink=true;}
 const valid=value=>typeof value==='string'&&/^(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{22})$/.test(value);
 if(!valid(token)){if(incoming){error='Part of this link is missing. Open the complete link from your friend’s message.';errorKind='invalid';invalidLink=true;pendingSwitch=false;}token=null;invite=null;}
 if(incoming&&valid(incoming)){try{history.replaceState({tastebridgePending:{token:incoming,path:linkPath}},'','/s');}catch{}}
 function clearView(){
  ++operationEpoch;++searchEpoch;clearTimeout(searchTimer);inviteCopied=false;manualCopy=null;localVotes=Object.create(null);draftVotes=Object.create(null);mapOpen=false;returnOpen=false;storageWarning='';query='';search=[];searching=false;retry=null;error='';errorKind='';notice='';snapshot=null;preserveRemembered=false;
 }
 function persist(){
  let tabStored=false,durableStored=false;
  const record={token,role:snapshot?.role??(pendingCreate?0:undefined),pendingCreate,preserveRemembered,invitation:snapshot?.role===0?invite:null};
  try{sessionStorage.setItem(tabKey,JSON.stringify(record));tabStored=true;}catch{}
  try{
   const remembered=JSON.parse(localStorage.getItem(key));
   if(!(remembered?.token&&remembered.token!==token&&(preserveRemembered||snapshot?.role===1))){
    localStorage.setItem(key,JSON.stringify(record));saved=record;durableStored=true;
   }
  }catch{}
  storageWarning=durableStored?'':snapshot?.role===1?'Keep your friend’s invitation. Open it again to return, even in another browser.':tabStored?'Saved for this tab only. Copy your private return link before closing.':'This browser cannot remember this side. Copy your private return link before closing.';
  if(token){try{history.replaceState({tastebridgeDesk:record},'',tabStored||durableStored?'/s':remoteLink(token));}catch{}}
 }
 async function api(path,{body}={}){
  if(!secure)throw new Error('Private desks need a secure connection. Open TasteBridge using its HTTPS address.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch(`/api/sessions${path}`,{method:body?'POST':'GET',credentials:'omit',signal:controller.signal,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
   const data=await response.json();
   if(!response.ok){const failure=new Error(typeof data.detail==='string'?data.detail:'We could not save that. Please try again.');failure.status=response.status;throw failure;}
   return data;
  }catch(e){if(e.status)throw e;throw new Error('Connection interrupted. Your saved books are safe. Reconnect and try again.');}
  finally{clearTimeout(timer);}
 }
 async function adopt(value){pendingCreate=false;snapshot=value;invite=value.role===0?value.invitation:null;persist();}
 async function run(operation,message='Saved.',focus=null){
  if(busy)return;++operationEpoch;busy=true;error='';errorKind='';render();
  try{await adopt(await operation());notice=message;retry=null;toast(message);}
  catch(e){error=e.message;errorKind=e.status===410?'expired':e.status===404?'invalid':!e.status||e.status>=500?'connection':'action';toast(error);retry=operation;if([404,410].includes(e.status)){invalidLink=true;pendingSwitch=false;history.replaceState(null,'','/s');}if(e.status===409){try{await adopt(await api('/current'));retry=null;}catch{}}}
  finally{busy=false;render();if(focus)root.querySelector(focus)?.focus();}
 }
 function act(body,message,focus){return run(async()=>{const value=await api('/current',{body});if(body.kind==='vote'){localVotes[body.book_id]=body.vote;delete draftVotes[body.book_id];}return value;},message,focus);}
 async function create(){
  if(!token&&availability!=='ready')return;
  if(invalidLink){clearView();token=null;invite=null;invalidLink=false;}
  if(!token){token=privateToken();invite=null;}
  pendingCreate=true;persist();
  return run(()=>api('',{body:{owner:token,invite_version:2}}),'Your pair is ready. Share the invitation, then pick your books.','#remote-title');
 }
 async function refresh({join=false}={}){
  if(!token||busy)return;
  await run(()=>api('/current',join?{body:{kind:'join'}}:{}),'Connected. Your progress is saved.');
 }
 function resultsHTML(){
  const result=snapshot.result,total=result.recommendations.length;
  if(!total)return '<section class="remote-outcome"><h2>No suggestions available for this pair</h2><p>Start a new pair with different favorites to try again.</p></section>';
  const chosen=result.recommendations.find(r=>r.book.book_id===snapshot.choice);
  let outcome=chosen?`<section class="remote-outcome"><p>Our next read</p><h2>${escape(chosen.book.title)}</h2><p>You both said yes. This is your highest-ranked mutual yes.</p></section>`:snapshot.complete?`<section class="remote-outcome"><h2>${snapshot.mutual.length?'A shared read is ready':'No shared yes this time'}</h2><p>${snapshot.mutual.length?'Your shared choice is saved.':'No pressure to settle. Start a new pair and try different favorites.'}</p></section>`:`<section class="remote-outcome"><h2>${snapshot.answered.length===total?'Your answers are in. Waiting for your friend.':'Which would you read?'}</h2><p>Answer all ${total} books independently. Only a book you both mark Yes can be your match. You can change an answer until you save it.</p></section>`;
  return `${outcome}<div class="remote-section-heading"><h2>Our ${total} suggestions</h2><button id="remote-map-toggle" class="secondary" aria-expanded="${mapOpen}">${mapOpen?'Close':'Explore'} Taste Galaxy</button></div><p>The same five suggestions, saved for both of you. Ranked to find a book that suits you both.</p>${mapOpen?'<div id="remote-map"></div>':''}<div class="remote-results">${result.recommendations.map(r=>{
   const id=r.book.book_id,answer=Object.hasOwn(snapshot.votes,id)?snapshot.votes[id]:localVotes[id],answered=snapshot.answered.includes(id),draft=draftVotes[id];
   return `<article class="remote-result" id="remote-book-${r.rank}"><p class="remote-eyebrow">Suggestion ${r.rank}</p><h3 id="remote-book-title-${r.rank}" tabindex="-1">${escape(r.book.title)}</h3><p>${escape(r.book.author)}</p><details><summary>Why this book for each reader?</summary><p><strong>Reader A:</strong> ${escape(r.reasons.reader_a.text)}</p><p><strong>Reader B:</strong> ${escape(r.reasons.reader_b.text)}</p></details><fieldset ${busy||answered?'disabled':''}><legend>${answered&&!answer?'Your answer is saved':answer?`Your answer: ${answer==='yes'?'Yes, I’d read it':answer==='no'?'No, not for me':'Unsure'}`:'Would you read this next?'}</legend>${['yes','no','unsure'].map(v=>`<button class="${(answer||draft)===v?'primary':'secondary'}" data-remote-vote="${v}" data-id="${escape(id)}" aria-pressed="${(answer||draft)===v}">${v==='yes'?'Yes':v==='no'?'No':'Unsure'}</button>`).join('')}${!answered&&draft?`<button id="remote-save-${r.rank}" class="primary remote-save-answer" data-remote-save="${escape(id)}" data-next-rank="${r.rank<total?r.rank+1:0}">Save answer</button><p class="remote-draft-note" role="status">Not saved yet. Only a book you both mark Yes can be your match.</p><p>You can’t change this after saving.</p>`:''}</fieldset></article>`;
  }).join('')}</div>`;
 }
 function selectionHTML(){
  const own=snapshot.books,locked=snapshot.ready;
  return `<section class="remote-selection"><h2>${locked?'Your five are ready':'Pick five books you love'}</h2><p>${locked?'Your books are locked. You can close this tab and return. Both of you need to finish before this desk closes.':'Search by title or author. Each book saves as you add it.'}</p><ol class="remote-picks">${own.map(b=>`<li><span><strong>${escape(b.title)}</strong><small>${escape(b.author)}</small></span>${!locked?`<button class="quiet" data-remote-remove="${escape(b.book_id)}" ${busy?'disabled':''} aria-label="Remove ${escape(b.title)}">Remove</button>`:''}</li>`).join('')}</ol>${!locked?`${snapshot.picks.length===5?`<button id="remote-ready" class="primary" ${busy?'disabled':''}>${busy?'Saving…':'These are my five — I’m ready'}</button><p>Ready locks your favorites for this pair. You’ll both see explanations referencing these books.</p>`:''}${snapshot.picks.length<5?`<form id="remote-search-form" role="search"><label for="remote-search">Find a favorite</label><div class="remote-search-line"><input id="remote-search" type="search" maxlength="100" value="${escape(query)}" placeholder="Book title or author" autocomplete="off"><button class="primary" type="submit">Search</button></div></form><p id="remote-search-status" role="status">${searching?'Searching…':query&&search.length===0?'No books found. Try a shorter title or the author’s name.':search.length?`${search.length} books found`:''}</p><ul class="remote-search-results">${search.map(b=>`<li><span><strong>${escape(b.title)}</strong><small>${escape(b.author)}</small></span><button class="secondary" data-remote-add="${escape(b.id)}" aria-label="Add ${escape(b.title)}" ${busy||snapshot.picks.includes(b.id)?'disabled':''}>${snapshot.picks.includes(b.id)?'Added':'Add'}</button></li>`).join('')}</ul>`:'<p>Five selected. Review them above, then mark ready.</p>'}`:''}</section>`;
 }
 function dateLabel(){return new Date(snapshot.expires_at*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});}
 function linksHTML(part='all'){
  const compact=inviteCopied||snapshot.friend.count>0;
  const inviteLink=invite?remoteLink(invite,location.href,'invite'):'';
  const wait=snapshot.ready&&!snapshot.result||snapshot.result&&snapshot.answered.length===snapshot.result.recommendations.length&&!snapshot.complete;
  const invitation=`${invite?`<section class="remote-invite-card ${compact?'is-compact':''}" aria-labelledby="remote-invite-title">${compact?`<p id="remote-invite-title">${snapshot.friend.count>0?'Your friend has started':'Invite copied — paste it to your friend.'}</p>`:'<span id="remote-invite-title" class="sr-only">Invitation for your friend</span>'}<input type="hidden" id="remote-invite" value="${escape(inviteLink)}"><div class="remote-invite-actions"><button id="remote-copy-invite" class="${compact?'secondary':'primary'}" data-copy="remote-invite">${compact?'Copy invite again':'Copy invite'}</button>${typeof navigator.share==='function'?'<button class="secondary" id="remote-share">Share…</button>':''}</div>${compact?'':`<p class="remote-invite-preview" aria-label="Private invitation preview">${escape(location.host)}/join · invitation</p>`}</section>`:''}`;
  const recovery=`  <details id="remote-return-section" class="remote-links" ${returnOpen?'open':''}><summary>Switching browsers or devices?</summary>${snapshot.role===0?`<p>Copy your private link and open it there. It opens your side, so don’t send it to your friend.</p><input type="hidden" id="remote-return" value="${escape(remoteLink(token))}"><button id="remote-copy-return" class="secondary" data-copy="remote-return">Copy my private link</button>`:`<p>Open your friend’s invitation in the other browser. Your picks will be waiting.</p><input type="hidden" id="remote-return" value="${escape(remoteLink(token,location.href,'invite'))}">`}</details>
  ${wait?`<div class="remote-nudge"><p>You’re done for now. You can close this tab and return later.</p><button class="secondary" id="remote-reminder">Copy a reminder for my friend</button></div>`:''}
  <div id="remote-manual-copy" ${manualCopy?'':'hidden'}><label for="remote-copy-text">${manualCopy?.kind==='message'?'Copy this message':manualCopy?.kind==='invite'?'Invitation for your friend':'Your private return link'}</label><textarea id="remote-copy-text" readonly rows="3" aria-describedby="remote-copy-help">${escape(manualCopy?.value||'')}</textarea><button id="remote-copy-done" class="secondary">Done</button><p id="remote-copy-help">${matchMedia('(pointer:coarse)').matches?'Press and hold the selected text, then tap Copy.':'Copy the selected text, then paste it where you need it.'}</p></div>`;
  return part==='invite'?invitation:part==='return'?recovery:invitation+recovery;
 }
 function entryHTML(){
  if(['invalid','expired'].includes(errorKind))return `<section class="remote-recovery"><h2>${errorKind==='expired'?'This desk has ended':'Check your invitation'}</h2><p>${errorKind==='expired'?'Ask your friend to start a new desk and send its invitation.':linkPath==='/mine'?'Open the full private return link you saved. Your friend’s invitation opens their side.':'Open the full link from your friend’s message. If it still fails, ask them to copy the invitation again.'}</p>${saved?.token&&saved.token!==token?'<button id="remote-resume-own" class="secondary">Back to my saved desk</button>':''}${saved?.token===token?'<button id="remote-start-again" class="primary">Start a new desk</button>':''}</section>`;
  if(availability !== 'ready'){
   const status = {
    checking: 'Checking the shared desk…',
    disabled: 'This build currently supports one-device reading.',
    insecure: 'Use the HTTPS address to invite a friend.',
    unavailable: 'The shared desk is temporarily unavailable.'
   }[availability];
   const canRetry = availability === 'unavailable' || (availability === 'disabled' && token);
   const keepLink = availability === 'disabled' && token
    ? '<p>Keep your link. You can reopen this desk when shared reading is available.</p>' : '';
   return `<section class="remote-recovery"><p role="status">${status}</p>${keepLink}${canRetry?'<button id="remote-check-again" class="secondary">Try again</button>':''}<p><a href="/a/?api=1">Open the one-device desk</a></p></section>`;
  }
  if(pendingSwitch)return '<section class="remote-recovery"><h2>This is the invitation you sent</h2><p>Your own books are still saved. Open the friend’s side only if you are the invited reader.</p><button id="remote-resume-own" class="primary">Back to my desk</button><button id="remote-join-other" class="secondary">I’m the invited friend</button></section>';
  if(token&&!snapshot&&!pendingCreate&&!invalidLink&&!pendingSwitch)return `<section class="remote-opening"><h2>Opening your books…</h2><p>${errorKind==='connection'?'Still connecting. We’ll keep trying.':'Your saved picks will appear when the connection is ready.'}</p></section>`;
  return `<ol class="remote-steps"><li>Send an invitation</li><li>Pick five favorites each</li><li>Answer five suggestions independently</li><li>See your shared read</li></ol><button id="remote-create" class="primary" ${busy||!secure?'disabled':''}>${busy?'Starting…':'Start and invite a friend'}</button><p>No account needed. The desk lasts seven days. Once you’re both ready, explanations reference both readers’ favorites.</p><p>Were you invited? Open the link in your friend’s message.</p><p><a href="/a/?api=1">Sharing one device? Take turns at the desk</a></p>`;
 }
 async function copyValue(value,kind,button){
  // Keep the clipboard call in the original user gesture (important for Safari).
  try{await navigator.clipboard.writeText(value);manualCopy=null;notice=kind==='invite'?'Copied. Paste it to your friend, then pick your five.':kind==='message'?'Reminder copied. Paste it into your chat.':'Your private link is copied. Keep it for yourself.';if(kind==='invite')inviteCopied=true;render();toast(notice);if(button?.id)root.querySelector(`#${button.id}`)?.focus();}
  catch{manualCopy={value,kind,focusId:button?.id};render();const text=root.querySelector('#remote-copy-text');text.focus();text.select();toast('Copy the selected text below.');}
 }
 function progressHTML(){return `<section class="remote-progress" aria-label="Pair progress"><div><strong>You · ${snapshot.ready?'Ready':`${snapshot.picks.length}/5 favorites`}</strong><span>${snapshot.result?`${snapshot.answered.length}/${snapshot.result.recommendations.length} answers saved`:snapshot.picks.length?'Saved':''}</span></div><div><strong>Your friend · ${snapshot.friend.ready?'Ready':`${snapshot.friend.count}/5 favorites`}</strong><span>${snapshot.result?`${snapshot.friend.votes}/${snapshot.result.recommendations.length} answers saved`:snapshot.friend.count>0?'Picking at their own pace':'Your friend hasn’t picked yet'}</span></div></section>`;}
 function render(){
  const priorReturn=root.querySelector('#remote-return-section');if(priorReturn)returnOpen=priorReturn.open;
  const active=document.activeElement,focusId=root.contains(active)?active.id:null,selection=active?.selectionStart,selectionEnd=active?.selectionEnd;
  map?.destroy();map=null;
  const title=errorKind==='expired'?'This desk has ended':!snapshot?'Find your next read together.':snapshot.result?'Your shared reading desk':snapshot.role===0&&!inviteCopied&&!snapshot.friend.count?'Invite a friend.':'Find a book together.';
  root.innerHTML=`<a class="skip-link" href="#remote-main">Skip to your reading desk</a><header class="site-header"><a class="brand" href="/a/?api=1" aria-label="TasteBridge home">${shopBrand}</a>${snapshot?.role===1?'':'<a href="/a/?api=1">Same-device desk</a>'}</header><main id="remote-main" class="remote-main" data-session="${Boolean(snapshot)}" tabindex="-1"><p class="remote-eyebrow">TasteBridge · Start together</p><h1 id="remote-title" tabindex="-1">${title}</h1><p class="remote-lead">${snapshot?snapshot.result?'Answer the five suggestions independently. Only a book you both mark Yes can be your match.':'You each pick five books you love, then answer five suggestions. A book you both mark Yes becomes your shared read.':'You each pick five books you love, then answer five suggestions. Find a book you both want to read.'}</p><p class="remote-catalogue">${escape(catalogueLabel)}</p><div id="remote-feedback">${busy?!snapshot&&!pendingCreate?'Opening your books…':'Saving…':escape(error)}</div>${error&&errorKind==='connection'?`<div class="remote-error"><p>Your last saved progress is kept. Check your connection and try again.</p><button id="remote-retry" class="secondary">Try now</button></div>`:''}${storageWarning?`<p role="alert">${escape(storageWarning)}</p>`:''}
  ${snapshot&&errorKind!=='expired'?`${snapshot.result?progressHTML():''}
  ${snapshot.role===0?linksHTML('invite'):''}${snapshot.result?resultsHTML():selectionHTML()}${!snapshot.result?progressHTML():''}${linksHTML('return')}<p class="remote-expiry">Finish picking and answering by ${dateLabel()}.</p>${snapshot.role===0?`<details><summary>Start a different pair</summary><p>Your current pair stays available through its private links until it expires. Save your return link first.</p><button id="remote-new" class="secondary" ${busy?'disabled':''}>Start a new pair</button></details>`:''}` : entryHTML()}</main>`;
  root.querySelector('.skip-link').onclick=event=>{event.preventDefault();const main=root.querySelector('#remote-main');main.focus();main.scrollIntoView();};
  root.querySelector('#remote-create')?.addEventListener('click',create);
  root.querySelector('#remote-check-again')?.addEventListener('click',()=>checkAvailability());
  root.querySelector('#remote-start-again')?.addEventListener('click',create);
  root.querySelector('#remote-resume-own')?.addEventListener('click',()=>{const mine=saved.token;clearView();token=mine;pendingSwitch=false;pendingCreate=Boolean(saved.pendingCreate);invalidLink=false;if(pendingCreate)create();else refresh({join:true});});
  root.querySelector('#remote-join-other')?.addEventListener('click',()=>{clearView();preserveRemembered=true;pendingSwitch=false;pendingCreate=false;refresh({join:true});});
  root.querySelector('#remote-new')?.addEventListener('click',()=>{if(busy)return;clearView();token=null;invite=null;pendingSwitch=false;pendingCreate=false;create();});
  root.querySelector('#remote-retry')?.addEventListener('click',()=>retry?run(retry):refresh({join:true}));
  root.querySelector('#remote-refresh')?.addEventListener('click',()=>refresh({join:true}));
  root.querySelector('#remote-copy-done')?.addEventListener('click',()=>{const focus=manualCopy?.focusId;manualCopy=null;render();(focus?root.querySelector(`#${focus}`):root.querySelector('#remote-search'))?.focus();});
  root.querySelectorAll('[data-copy]').forEach(button=>button.onclick=()=>copyValue(root.querySelector(`#${button.dataset.copy}`).value,button.dataset.copy==='remote-invite'?'invite':'return',button));
  root.querySelector('#remote-share')?.addEventListener('click',async()=>{try{await navigator.share({title:'Read together on TasteBridge',text:`Let’s find a book we’d both read. Pick five you love and I’ll pick mine. Finish by ${dateLabel()}.`,url:remoteLink(invite,location.href,'invite')});inviteCopied=true;render();}catch(error){if(error.name!=='AbortError'){notice='Sharing is unavailable here. Use Copy invite.';toast(notice);}}});
  root.querySelector('#remote-reminder')?.addEventListener('click',event=>{const step=snapshot.result?'I’ve answered the five suggestions.':'My five books are in.';copyValue(invite?`${step} Come back before ${dateLabel()}: ${remoteLink(invite,location.href,'invite')}`:`${step} Open your saved TasteBridge desk to finish yours.`, 'message',event.currentTarget);});
  root.querySelector('#remote-ready')?.addEventListener('click',()=>act({kind:'ready',revision:snapshot.revision},'Your five are ready. Waiting for your friend.','#remote-title'));
  root.querySelectorAll('[data-remote-add]').forEach(button=>button.onclick=()=>act({kind:'picks',revision:snapshot.revision,picks:[...snapshot.picks,button.dataset.remoteAdd]},'Favorite saved.',snapshot.picks.length===4?'#remote-title':'#remote-search'));
  root.querySelectorAll('[data-remote-remove]').forEach(button=>button.onclick=()=>act({kind:'picks',revision:snapshot.revision,picks:snapshot.picks.filter(i=>i!==button.dataset.remoteRemove)},'Favorite removed.','#remote-title'));
  root.querySelectorAll('[data-remote-vote]').forEach(button=>button.onclick=()=>{const id=button.dataset.id;draftVotes[id]=button.dataset.remoteVote;render();[...root.querySelectorAll('[data-remote-save]')].find(node=>node.dataset.remoteSave===id)?.focus();});
  root.querySelectorAll('[data-remote-save]').forEach(button=>button.onclick=()=>act({kind:'vote',book_id:button.dataset.remoteSave,vote:draftVotes[button.dataset.remoteSave]},'Your answer is saved.',button.dataset.nextRank!=='0'?`#remote-book-title-${button.dataset.nextRank}`:'#remote-title'));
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
  if(focusId){const next=root.querySelector(`#${focusId}`);if(next){next.focus({preventScroll:true});if(selection!=null&&typeof next.setSelectionRange==='function')next.setSelectionRange(selection,selectionEnd);}}
 }
 async function checkAvailability({background=false}={}){
  const epoch=++availabilityEpoch;
  if(!background){availability='checking';render();}
  const next=await remoteAvailability();
  if(epoch!==availabilityEpoch)return;
  if(background && next===availability)return;
  availability=next;
  if(next === 'ready' && token && !snapshot && !pendingSwitch && !invalidLink){
   if(pendingCreate)await create();
   else await refresh({join:true});
  }else render();
 }
 if(!secure){error='Private desks need a secure connection. Open TasteBridge using its HTTPS address.';token=null;invite=null;}
 render();
 if(secure)checkAvailability();
 client.health().then(health=>{catalogueLabel=`Connected catalogue · ${health.numBooks.toLocaleString()} books${health.modelVersion.includes('sample')?' · Sample model':health.modelVersion.includes('synthetic')?' · Synthetic training data':''}`;const label=root.querySelector('.remote-catalogue');if(label)label.textContent=catalogueLabel;}).catch(()=>{catalogueLabel='The catalogue is currently unavailable. Try reconnecting.';const label=root.querySelector('.remote-catalogue');if(label)label.textContent=catalogueLabel;});
 setInterval(async()=>{
  if(!token || busy || polling || document.hidden || invalidLink)return;
  if(!snapshot && availability !== 'ready'){
   if(availability === 'unavailable')await checkAvailability({background:true});
   return;
  }
  if(pendingSwitch)return;
  if(!snapshot){if(errorKind==='connection'){if(pendingCreate)await create();else await refresh({join:true});}return;}
  const epoch=operationEpoch,requestToken=token;polling=true;
  try{const value=await api('/current');if(epoch!==operationEpoch||requestToken!==token||busy)return;const changed=JSON.stringify(value)!==JSON.stringify(snapshot);snapshot=value;if(errorKind==='connection'){if(retry){const again=retry;retry=null;await run(again,'Reconnected. Your progress is saved.');}else{error='';errorKind='';notice='Reconnected. Your progress is saved.';toast(notice);render();}}else if(changed){notice='Your friend’s progress updated.';toast(notice);render();}}
  catch(e){if(epoch===operationEpoch&&requestToken===token&&!busy&&!error){error=e.message;errorKind=e.status===410?'expired':e.status===404?'invalid':!e.status||e.status>=500?'connection':'action';if([404,410].includes(e.status))invalidLink=true;render();}}
  finally{polling=false;}
 },3000);
 window.addEventListener('online',()=>{
  if(!secure || invalidLink)return;
  if(availability !== 'ready'){checkAvailability();return;}
  if(pendingSwitch)return;
  if(pendingCreate)create();else refresh({join:true});
 });
 window.addEventListener('hashchange',()=>location.reload());
 window.addEventListener('popstate',()=>location.reload());
}
