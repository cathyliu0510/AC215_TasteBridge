import {byId,profile,project} from './shared/engine.mjs';
import {escape,svg,bookTile} from './shared/ui.mjs';
import {bothWilling,voteLabel} from './desk-decision.mjs';

const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const MAX_ZOOM=6;
const ORIGINAL_FRAME={zoom:1,x:0,y:0};
const stableJitter=id=>[...id].reduce((sum,letter)=>sum+letter.charCodeAt(0),0);

export function galaxyLayout(a,b,results,galaxy=null){
 const ids=[...new Set([...results.map(result=>result.book.id),...a,...b])];
 const supplied=new Map();
 if(galaxy)for(const point of [...galaxy.a,...galaxy.b,...galaxy.bridges]){
  const old=supplied.get(point.id);
  if(old&&(old.x!==point.x||old.y!==point.y))throw new Error('Conflicting galaxy coordinates.');
  supplied.set(point.id,{x:point.x,y:point.y});
 }
 const raw=ids.map(id=>({id,p:galaxy?supplied.get(id):project(byId(id).vector)}));
 if(raw.some(({p})=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))throw new Error('Missing galaxy coordinates.');
 const xs=raw.map(book=>book.p.x),ys=raw.map(book=>book.p.y);
 const xmin=Math.min(-1,...xs),xmax=Math.max(1,...xs),ymin=Math.min(-1,...ys),ymax=Math.max(1,...ys);
 const convert=point=>({x:85+(point.x-xmin)/(xmax-xmin)*590,y:70+(point.y-ymin)/(ymax-ymin)*255});
 const positions=new Map(raw.map(({id,p})=>{
  const point=convert(p),jitter=galaxy?0:stableJitter(id);
  return [id,galaxy?point:{x:point.x+(jitter%5-2)*7,y:point.y+(Math.floor(jitter/5)%5-2)*6}];
 }));
 // API cluster centers are visual centroids of the displayed favorites. Their
 // coordinates are never treated as reader embeddings or used for scoring.
 const centroid=seeds=>({x:seeds.reduce((sum,id)=>sum+supplied.get(id).x,0)/(seeds.length||1),y:seeds.reduce((sum,id)=>sum+supplied.get(id).y,0)/(seeds.length||1)});
 const centers=galaxy?[convert(centroid(a)),convert(centroid(b))]:[convert(project(profile(a))),convert(project(profile(b)))];
 return {ids,positions,centers};
}

// Compute a camera frame only. The original node coordinates never move.
export function galaxyFrame(points,{width=760,height=430,padding=105,maxZoom=2.25}={}){
 const valid=points.filter(point=>point&&Number.isFinite(point.x)&&Number.isFinite(point.y));
 if(!valid.length)return {zoom:1,x:0,y:0};
 const xs=valid.map(point=>point.x),ys=valid.map(point=>point.y);
 const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
 const zoom=clamp(Math.min((width-2*padding)/Math.max(1,right-left),(height-2*padding)/Math.max(1,bottom-top)),1,maxZoom);
 if(zoom===1)return {zoom:1,x:0,y:0};
 const cx=(left+right)/2,cy=(top+bottom)/2;
 const maxX=width*(zoom-1)/2,maxY=height*(zoom-1)/2;
 return {zoom,x:clamp((width/2-cx)*zoom,-maxX,maxX),y:clamp((height/2-cy)*zoom,-maxY,maxY)};
}

// Fit the displayed books on entry, without stretching their data coordinates.
export function galaxyHomeFrame(positions){
 return galaxyFrame([...positions.values()],{padding:76,maxZoom:2.85});
}
export function galaxyEvidencePath(seed,point,reader){
 const dx=point.x-seed.x,dy=point.y-seed.y,span=Math.hypot(dx,dy),side=reader==='a'?-1:1;
 if(span<=.01){
  const x=seed.x+side*12;
  return `M${seed.x},${seed.y} C${x},${seed.y-8} ${x},${seed.y+8} ${point.x},${point.y}`;
 }
 const bend=side*Math.min(19,span*.24);
 return `M${seed.x},${seed.y} Q${(seed.x+point.x)/2-dy/span*bend},${(seed.y+point.y)/2+dx/span*bend} ${point.x},${point.y}`;
}
export function galaxyHighlight(selected,pointer,keyboard,positions){
 return (positions.has(pointer)&&pointer)||(positions.has(keyboard)&&keyboard)||selected;
}
function boundedOffset(x,y,zoom){
 const dx=380*(zoom-1),dy=215*(zoom-1);
 return dx||dy?{x:clamp(x,-dx,dx),y:clamp(y,-dy,dy)}:{x:0,y:0};
}

// Geometry remains a view of the ranking vectors, never a second ranking.
export function neighboringBook(positions,id,direction){
 const origin=positions.get(id);if(!origin)return null;
 const axis=['ArrowLeft','ArrowRight'].includes(direction)?'x':'y',other=axis==='x'?'y':'x';
 const sign=['ArrowLeft','ArrowUp'].includes(direction)?-1:1;
 return [...positions].filter(([candidate,point])=>candidate!==id&&(point[axis]-origin[axis])*sign>.01)
  .map(([candidate,point])=>({id:candidate,distance:Math.hypot(point.x-origin.x,point.y-origin.y)+Math.abs(point[other]-origin[other])*.7}))
  .sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id))[0]?.id??null;
}
export function mapBookRole(id,a,b,results){
 const rank=results.findIndex(result=>result.book.id===id);
 if(rank>=0)return {kind:'recommendation',label:`Recommendation ${rank+1}`,rank:rank+1};
 const shared=a.includes(id)&&b.includes(id),reader=a.includes(id)?'a':'b';
 return {kind:'favorite',reader:shared?'both':reader,label:shared?'Both readers’ favorite':`Reader ${reader==='a'?'A':'B'} favorite`};
}
export function galaxySelection(ids,results,previous,selected,priorExternal){
 const wasFavorite=ids.includes(previous)&&!results.some(result=>result.book.id===previous);
 return wasFavorite&&selected===priorExternal?previous:ids.includes(selected)?selected:ids[0]??null;
}
// Only numbered annotations move. The dots and evidence paths remain at the
// original projected coordinates, joined to a displaced badge by a leader.
export function packMapCallouts(points,{width,height,gap=40,padding=24,obstacles=[]}={}){
 const placed=new Map(),angles=[0,-Math.PI/2,Math.PI/2,Math.PI,Math.PI/4,-Math.PI/4,Math.PI*3/4,-Math.PI*3/4];
 const fits=point=>point.x>=padding&&point.x<=width-padding&&point.y>=padding&&point.y<=height-padding&&
  [...placed.values()].every(other=>Math.hypot(other.x-point.x,other.y-point.y)>=gap-.001)&&
  obstacles.every(other=>Math.hypot(other.x-point.x,other.y-point.y)>=23);
 for(const point of points){
  let chosen=fits(point)?{x:point.x,y:point.y}:null;
  for(let radius=8;!chosen&&radius<=160;radius+=8)for(const angle of angles){
   const candidate={x:point.x+Math.cos(angle)*radius,y:point.y+Math.sin(angle)*radius};
   if(fits(candidate)){chosen=candidate;break;}
  }
  placed.set(point.id,chosen||{x:point.x,y:point.y});
 }
 return placed;
}

// This is a diagram of the returned explanation references, not a new score,
// geographical position or inference about either reader.
function connectionResponse(result,decision={}){
 const votes=decision.votes?.[result.book.id]||{},ready=bothWilling(votes);
 return {votes,ready,chosen:ready&&decision.choice===result.book.id};
}
function connectionRecommendationHTML(result,index,total,decision={}){
 const {votes,chosen}=connectionResponse(result,decision),responded=Boolean(votes.a||votes.b);
 return `<section class="connection-recommendation" aria-label="Current recommendation"><div class="connection-result-cover" aria-hidden="true">${bookTile(result.book,{compact:true})}</div><div><p class="connection-position">Recommendation ${index+1} of ${total}${chosen?'<strong class="connection-outcome">Chosen together</strong>':''}</p><h3 tabindex="-1" data-connection-title>${escape(result.book.title)}</h3><p class="connection-author">${escape(result.book.author)}</p>${responded?`<p class="connection-responses">${['a','b'].map(reader=>`<span class="reader-${reader}">Reader ${reader==='a'?1:2}: ${voteLabel(votes[reader])}</span>`).join('')}</p>`:''}</div></section>`;
}
export function bookConnectionsHTML(result,index,total,lookup=byId,decision={}){
 const source=reader=>{
  const reason=result.reasons[reader],book=lookup(reason.seedId),number=reader==='a'?1:2;
  const title=reason.seedTitle||book?.title||'Your favorite';
  return `<section class="connection-source reader-${reader}" aria-label="Reader ${number} connection"><p class="connection-reader"><i>${number}</i>Reader ${number}</p><span class="connection-source-label">From your favorite</span><button class="connection-favorite" data-map-inspect="${escape(reason.seedId)}" aria-label="Explore Reader ${number} favorite: ${escape(title)}">${book?`<span class="connection-source-cover" aria-hidden="true">${bookTile(book,{compact:true})}</span>`:''}<span><strong>${escape(title)}</strong>${book?.author?`<small>${escape(book.author)}</small>`:''}</span><span class="connection-open" aria-hidden="true">↗</span></button><p class="connection-theme-label">Shared themes</p><p class="connection-themes">${reason.tags.length?reason.tags.slice(0,3).map(escape).join(' · '):'No shared themes in this explanation'}</p><span class="connection-arrow" aria-hidden="true">${reader==='a'?'→':'←'}</span></section>`;
 };
 const response=connectionResponse(result,decision);
 return `<div class="connection-diagram">${source('a')}${connectionRecommendationHTML(result,index,total,decision)}${source('b')}</div><div class="connection-action"><button class="primary" data-map-inspect="${escape(result.book.id)}">${response.chosen?'Review choice':response.ready?'Review & choose':'Review & respond'} <span aria-hidden="true">→</span></button><p>See the reasons and mark what each reader would read.</p></div>`;
}

// Decorative sky is a separate inert layer, distinct from interactive data marks.
function skyArtwork(){
 let seed=1421;
 const draw=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 const dust=Array.from({length:86},(_,index)=>{
  const x=draw()*760,y=draw()*430,bright=index%9===0;
  const r=bright?.9+draw()*.43:.32+draw()*.48,opacity=bright?.45+draw()*.31:.15+draw()*.34;
  return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" opacity="${opacity.toFixed(2)}"/>`;
 }).join('');
 return `<svg class="galaxy-sky" viewBox="0 0 760 430" preserveAspectRatio="none" aria-hidden="true" focusable="false"><g fill="#d1eaf8">${dust}</g></svg>`;
}

export class DeskGalaxy{
 constructor(container,{onSelect=()=>{},onInspect=()=>{},onFavorite=()=>{},goodreadsModel=false}={}){
  this.container=container;this.onSelect=onSelect;this.onInspect=onInspect;this.onFavorite=onFavorite;
  this.zoom=1;this.offset={x:0,y:0};this.selected=null;this.pointerPreview=null;this.keyboardPreview=null;this.homeFrame=ORIGINAL_FRAME;
  this.lifecycle=new AbortController();
  this.prefix=`${container.id||'taste-map'}-galaxy`;
  container.classList.add('galaxy-workbench');
  container.innerHTML=`<header class="galaxy-masthead"><div><h1 id="galaxy-title" tabindex="-1">Taste Galaxy</h1></div><p>Pick a numbered book to see why it was recommended to both readers.</p></header>
  <div class="galaxy-book-groups" aria-label="The two readers’ original picks"></div><section class="galaxy-layout" aria-label="Explore the taste galaxy"><div class="galaxy-map-column"><div class="galaxy-key" role="group" aria-label="Map legend"><span class="galaxy-key-a"><i aria-hidden="true"></i>Blue: Reader A’s 5 picks</span><span class="galaxy-key-b"><i aria-hidden="true"></i>Coral: Reader B’s 5 picks</span><span class="galaxy-key-bridge"><i aria-hidden="true">#</i><span>1–5: 5 shared recommendations, ranked</span></span></div><nav class="galaxy-shortlist" aria-label="Choose a recommendation"></nav><div class="galaxy-saved-pick" hidden></div><div class="galaxy-selection-summary"></div><div class="galaxy-canvas">
  ${skyArtwork()}
  <svg class="map-svg galaxy-svg" viewBox="0 0 760 430" role="group" aria-label="Book similarity map" aria-describedby="${this.prefix}-help"></svg><div class="galaxy-hover-title" role="tooltip" hidden></div>
  <div class="galaxy-view-controls" role="group" aria-label="Map camera"><button data-zoom="out" aria-label="Zoom out">−</button><output class="galaxy-zoom-level" aria-label="Zoom level">100%</output><button data-zoom="in" aria-label="Zoom in">+</button><button data-zoom="reset" class="galaxy-fit" aria-label="Fit all books">${svg('reset')}<span>Fit all</span></button></div></div>
  <p class="galaxy-help" id="${this.prefix}-help"><strong>Distance:</strong> Nearby books tend to be more alike in the model. Far-apart distances are less reliable. <strong>Lines:</strong> Blue and coral lines trace a suggestion back to a pick from each reader’s shelf. Line length is not a score.</p>
  <details class="galaxy-method"><summary>How the map and ranking work${goodreadsModel?' <span>2D UMAP · cosine distance</span>':''}</summary><div class="galaxy-method-body">${goodreadsModel?'<p><strong>Map:</strong> UMAP takes the 128 values the ALS model learned for each book and gives it two coordinates. It uses cosine similarity to find neighbors. Nearby dots tend to represent similar books; far-apart distances are less reliable.</p><p><strong>Ranking:</strong> We average each reader’s five book vectors, then score candidate books against each reader’s average using cosine similarity in the original 128 dimensions. The default ranking uses the lower of the two scores. Each line points to the closest individual favorite in that original space.</p>':'<p>The display uses two coordinates per book. Recommendation order is calculated separately; the height or length of a line does not set a book’s rank.</p>'}</div></details>
  </div><aside class="galaxy-inspector" aria-label="Selected book"><div class="galaxy-inspector-body"></div></aside></section><span class="galaxy-status sr-only" role="status" aria-live="polite"></span>`;
  this.canvas=container.querySelector('.galaxy-canvas');this.svg=container.querySelector('.galaxy-svg');this.tooltip=container.querySelector('.galaxy-hover-title');
  this.inspector=container.querySelector('.galaxy-inspector-body');this.status=container.querySelector('.galaxy-status');
  const listen=(target,event,handler,options={})=>target.addEventListener(event,handler,{...options,signal:this.lifecycle.signal});

  container.querySelectorAll('[data-zoom]').forEach(button=>listen(button,'click',()=>{
   if(button.dataset.zoom==='reset'){this.moveCamera(this.homeFrame);this.status.textContent='All books in view. Map zoom 100%.';return;}
   this.setZoom(this.zoom+this.homeFrame.zoom*(button.dataset.zoom==='in'?.25:-.25));
   this.status.textContent=`Map zoom ${this.zoomLabel()}.`;
  }));
  const rail=container.querySelector('.galaxy-shortlist');
  listen(rail,'pointerover',event=>{
   const button=event.target.closest('[data-map-pick]');
   if(event.pointerType!=='touch'&&button&&!button.contains(event.relatedTarget))this.showBook(button.dataset.mapPick);
  });
  listen(rail,'pointerout',event=>{
   const button=event.target.closest('[data-map-pick]');
   if(button&&!button.contains(event.relatedTarget))this.hideHover();
  });
  listen(container,'click',event=>{
   const pick=event.target.closest('[data-map-pick]');
   if(pick){this.selectBook(pick.dataset.mapPick,{fromInspector:Boolean(pick.closest('.galaxy-inspector'))});return;}
   const frame=event.target.closest('[data-map-focus]');
   if(frame){this.frameSelection();return;}
   const showSelected=event.target.closest('[data-map-show-selected]');
   if(showSelected){
    const heading=this.inspector.querySelector('h3');
    const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches||this.container.ownerDocument.documentElement.classList.contains('reduce-motion');
    this.inspector.parentElement.scrollIntoView({block:'start',behavior:reduced?'instant':'smooth'});heading?.focus({preventScroll:true});return;
   }
   const inspect=event.target.closest('[data-map-inspect]');
   if(inspect){
    const id=inspect.dataset.mapInspect,source=inspect.closest('.galaxy-selection-summary')?'summary':inspect.closest('.galaxy-saved-pick')?'saved':'inspector';
    this.resultLookup.has(id)?this.onInspect(id,source):this.onFavorite(id,source);
   }
  });
  listen(this.svg,'pointerdown',event=>{
   // Keep one-finger page scrolling native. Panning is a mouse operation;
   // touch users have zoom controls and the full title navigator below.
   if(event.pointerType==='touch'||event.target.closest('.map-node')||event.button!==0)return;
   this.stopCamera();
   this.drag={x:event.clientX,y:event.clientY,ox:this.offset.x,oy:this.offset.y};
   this.svg.setPointerCapture(event.pointerId);this.svg.classList.add('is-dragging');
  });
  listen(this.svg,'pointermove',event=>{
   if(!this.drag)return;
   const rect=this.svg.getBoundingClientRect(),scale=Math.max(.01,Math.min(rect.width/760,rect.height/430));
   this.offset=boundedOffset(this.drag.ox+(event.clientX-this.drag.x)/scale,this.drag.oy+(event.clientY-this.drag.y)/scale,this.zoom);
   this.transform();
  });
  const release=()=>{this.drag=null;this.svg.classList.remove('is-dragging');};
  listen(this.svg,'pointerup',release);listen(this.svg,'pointercancel',release);listen(this.svg,'lostpointercapture',release);
  listen(this.svg,'pointermove',event=>{
   if(this.drag||event.pointerType==='touch')return;
   const hit=event.target.closest('.map-node');
   const nearest=hit?this.pointerBook(event,hit.dataset.id):null;
   if(nearest!==this.pointerPreview){if(nearest)this.showBook(nearest);else this.hideHover();}
  });
  listen(this.svg,'pointerleave',()=>this.hideHover());
  listen(this.svg,'keydown',event=>{
   if(!event.altKey&&!event.ctrlKey&&!event.metaKey&&['+','=','-','0','Home'].includes(event.key)){
    event.preventDefault();const action=event.key==='-'?'out':['0','Home'].includes(event.key)?'reset':'in';
    container.querySelector(`[data-zoom="${action}"]`).click();
   }
  });
  if(typeof ResizeObserver==='function'){
   this.resizeObserver=new ResizeObserver(()=>this.updateHitTargets());this.resizeObserver.observe(this.svg);
  }
 }
 book(id){return this.resultLookup?.get(id)?.book||byId(id);}
 update(a,b,results,selected=null,galaxy=null,decision={}){
  const previous=this.selected;
  this.stopCamera();this.pointerPreview=null;this.keyboardPreview=null;this.a=a;this.b=b;this.results=results;this.decision=decision;
  this.resultLookup=new Map(results.map((result,index)=>[result.book.id,{...result,index}]));
  const {ids,positions}=galaxyLayout(a,b,results,galaxy);this.positions=positions;
  const geometry=JSON.stringify([...positions].sort(([a],[b])=>a.localeCompare(b)));
  if(this.geometry!==geometry){
   this.geometry=geometry;this.homeFrame=galaxyHomeFrame(positions);
   this.zoom=this.homeFrame.zoom;this.offset={x:this.homeFrame.x,y:this.homeFrame.y};
  }
  this.selected=galaxySelection(ids,results,previous,selected,this.externalSelected);
  this.externalSelected=selected;
  const evidencePaths=results.map(result=>['a','b'].map(reader=>{
   const point=positions.get(result.book.id),seed=positions.get(result.reasons[reader].seedId);
   return `<path class="evidence-line" data-result="${escape(result.book.id)}" data-seed="${escape(result.reasons[reader].seedId)}" data-reader="${reader}" d="${galaxyEvidencePath(seed,point,reader)}" pathLength="1" fill="none" stroke="var(--${reader})" opacity="0"/>`;
  }).join('')).join('');
  const nodes=[...ids.filter(id=>!this.resultLookup.has(id)),...ids.filter(id=>this.resultLookup.has(id))].map(id=>{
   const book=this.book(id),point=positions.get(id),role=mapBookRole(id,a,b,results),result=this.resultLookup.get(id);
   const color=result?'var(--gold)':role.reader==='b'?'var(--b)':'var(--a)';
   return `<g class="map-node ${result?'is-bridge':'is-favorite'}" data-id="${escape(id)}" data-reader="${role.reader||'bridge'}" data-selected="${id===this.selected}" data-hover="false" transform="translate(${point.x},${point.y})" tabindex="${id===this.selected?0:-1}" role="button" aria-label="Select ${escape(role.label.toLowerCase())}: ${escape(book.title)}" aria-pressed="${id===this.selected}"><title>${escape(book.title)}</title>${result?'<circle class="node-location" r="2.5" fill="var(--gold)"/><path class="node-leader" d="M0,0 L0,0" fill="none" stroke="var(--gold)"/>':''}<g class="node-badge"><circle class="node-hit" r="23" fill="transparent"/><circle class="node-halo" r="${result?21:13}" fill="${color}" fill-opacity=".13"/><circle class="node-core" r="${result?13:5}" fill="${result?'var(--surface)':color}" stroke="${color}"/>${role.reader==='both'?'<circle class="node-shared" r="8" fill="none" stroke="var(--b)"/>':''}<circle class="node-ring" r="22" fill="none" stroke="${color}" opacity="${id===this.selected?1:0}"/>${result?`<text class="node-number" dominant-baseline="central" text-anchor="middle" fill="var(--gold)">${result.index+1}</text>`:''}<text class="node-label" text-anchor="${point.x>580?'end':point.x<180?'start':'middle'}" fill="var(--ink)" opacity="${id===this.selected?1:0}">${escape(book.title.length>31?book.title.slice(0,28)+'…':book.title)}</text></g></g>`;
  }).join('');
  this.svg.innerHTML=`<desc>Approximate book similarity, without geographic locations or a distance scale. Numbered badges 1 to 5 show shared recommendation ranks; short leaders point to their exact projected locations when badges are close. Blue dots are Reader A’s original picks. Coral dots are Reader B’s original picks. Lines trace the selected explanation references. Use arrow keys between books, then Enter to select.</desc><g class="map-content">${evidencePaths}${nodes}</g>`;
  this.group=this.svg.querySelector('.map-content');this.transform();
  this.svg.querySelectorAll('.map-node').forEach(node=>{
   const id=node.dataset.id;
   node.addEventListener('click',event=>{
    this.stopCamera();
    const target=event.detail>0?this.pointerBook(event,id):id;
    this.selectBook(target);this.node(target)?.focus({preventScroll:true});
   });
   node.addEventListener('keydown',event=>{
    if(event.altKey||event.ctrlKey||event.metaKey)return;
    if(event.key==='Enter'||event.key===' '){event.preventDefault();this.selectBook(id);}
    else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
     event.preventDefault();this.stopCamera();const next=neighboringBook(this.hitPositions||this.positions,id,event.key);
     if(next){this.ensureVisible(next);this.node(next)?.focus({preventScroll:true});}
    }
   });
   node.addEventListener('focus',()=>this.showBook(id,'keyboard'));node.addEventListener('blur',()=>this.hideHover('keyboard'));
  });
  const saved=this.container.querySelector('.galaxy-saved-pick'),choice=this.resultLookup.get(this.decision.choice);
  saved.hidden=!choice;
  saved.innerHTML=choice?`<span>Chosen together</span><button data-map-inspect="${escape(choice.book.id)}">${escape(choice.book.title)} <i aria-hidden="true">↗</i></button>`:'';
  this.renderNavigator();this.renderInspector();this.syncNavigator();this.refreshPreview();
 }
 node(id){return [...this.svg.querySelectorAll('.map-node')].find(node=>node.dataset.id===id);}
 selectBook(id,{fromInspector=false}={}){
  if(!this.positions?.has(id))return;
  this.stopCamera();
  this.selected=id;this.pointerPreview=null;this.keyboardPreview=null;this.ensureVisible(id);
  this.hideHover();this.renderInspector();this.syncNavigator();
  this.status.textContent=`Selected ${this.book(id).title}. ${mapBookRole(id,this.a,this.b,this.results).label}.`;
  if(fromInspector)this.inspector.querySelector('h3')?.focus({preventScroll:true});
  if(this.resultLookup.has(id)){this.externalSelected=id;this.onSelect(id);}
 }
 renderNavigator(){
  const selected=this.selected;
  this.container.querySelector('.galaxy-shortlist').innerHTML=this.results.map((result,index)=>`<button data-map-pick="${escape(result.book.id)}" aria-pressed="${selected===result.book.id}" title="${escape(result.book.title)}"><span class="galaxy-nav-rank">${index+1}</span><span class="galaxy-nav-title">${escape(result.book.title)}</span></button>`).join('');
  const groups=[['a','Reader A',this.a],['b','Reader B',this.b]];
  this.container.querySelector('.galaxy-book-groups').innerHTML=groups.map(([reader,label,ids])=>`<section class="galaxy-title-group reader-${reader}"><h3>${label} <small>${ids.length} picks</small></h3><ol>${ids.map((id,index)=>`<li><button data-map-pick="${escape(id)}" aria-pressed="${id===this.selected}" title="${escape(this.book(id).title)}" aria-label="${escape(this.book(id).title)}"><b aria-hidden="true">${index+1}</b><span>${escape(this.book(id).title.replace(/\s*\([^()]*, #\d+\)$/, ''))}</span>${this.a.includes(id)&&this.b.includes(id)?'<small>Both</small>':''}</button></li>`).join('')}</ol></section>`).join('');
 }
 syncNavigator(){
  this.container.querySelectorAll('[data-map-pick]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.mapPick===this.selected)));
  this.svg.querySelectorAll('.map-node').forEach(node=>{const selected=node.dataset.id===this.selected;node.setAttribute('aria-pressed',String(selected));node.setAttribute('tabindex',selected?'0':'-1');});
 }
 renderInspector(){
  const id=this.selected,book=this.book(id);
  if(!book){this.inspector.innerHTML='<p class="galaxy-empty">Find recommendations to explore your map.</p>';return;}
  const result=this.resultLookup.get(id),role=mapBookRole(id,this.a,this.b,this.results);
  const summary=this.container?.querySelector('.galaxy-selection-summary');
  if(summary){
   const action=result?connectionResponse(result,this.decision):null;
   summary.innerHTML=`<span><small>${result?`Suggestion ${result.index+1} of ${this.results.length}`:escape(role.label)}</small><strong>${escape(book.title)}</strong></span><div class="galaxy-selection-actions"><button type="button" data-map-show-selected>${result?'See connections':'See this favorite'}</button>${result?`<button type="button" data-map-inspect="${escape(id)}">${action.chosen?'Review pick':action.ready?'Review & choose':'Review & respond'}</button>`:''}</div>`;
  }
  const header=`<div class="galaxy-book-heading"><div class="galaxy-inspector-cover" aria-hidden="true">${bookTile(book,{compact:true})}</div><div><p class="galaxy-book-role">${result?`Suggestion ${result.index+1} of ${this.results.length}`:escape(role.label)}</p><h3 tabindex="-1">${escape(book.title)}</h3><p class="galaxy-book-author">${escape(book.author)}</p></div></div>`;
  if(result){
   const {votes,ready,chosen}=connectionResponse(result,this.decision);
   const response=chosen?'Chosen together':ready?'Both interested':'';
   const trail=['a','b'].map(reader=>{const reason=result.reasons[reader],label=votes[reader]?voteLabel(votes[reader]):'';
    return `<section class="galaxy-reference reader-${reader}"><span class="galaxy-reference-reader"><i>${reader==='a'?'A':'B'}</i>Reader ${reader==='a'?'A':'B'}${label?`<span class="galaxy-vote">${escape(label)}</span>`:''}</span><button data-map-pick="${escape(reason.seedId)}" aria-label="Explore Reader ${reader==='a'?'A':'B'} favorite: ${escape(reason.seedTitle||this.book(reason.seedId)?.title||'Your favorite')}">${escape(reason.seedTitle||this.book(reason.seedId)?.title||'Your favorite')}<span aria-hidden="true">↗</span></button><p>${reason.tags.slice(0,3).map(escape).join(' · ')||'No shared themes'}</p></section>`;}).join('');
   this.inspector.innerHTML=header+`${response?`<p class="galaxy-match-status">${response}</p>`:''}<div class="galaxy-inspector-actions"><button class="primary galaxy-inspect-action" data-map-inspect="${escape(id)}">${chosen?'Review shared pick':ready?'Review & choose':'Review & respond'}</button><button class="galaxy-focus-action" data-map-focus>Frame these connections <span aria-hidden="true">⌖</span></button></div><div class="galaxy-reference-list">${trail}</div>`;
  }else{
   const references=this.results.filter(item=>['a','b'].some(reader=>item.reasons[reader].seedId===id));
   this.inspector.innerHTML=header+`<div class="galaxy-favorite-context"><h4>${references.length?'Connected suggestions':'No direct connection'}</h4>${references.length?references.map(item=>`<button data-map-pick="${escape(item.book.id)}"><span>${this.resultLookup.get(item.book.id).index+1}</span>${escape(item.book.title)}</button>`).join(''):'<p>This favorite shapes your recommendations, even when it is not the direct reference in a reason.</p>'}</div><button class="secondary galaxy-inspect-action" data-map-inspect="${escape(id)}">Explore this favorite</button>`;
  }
 }
 showBook(id,source='pointer'){
  if(!this.positions.has(id))return;
  this[source==='keyboard'?'keyboardPreview':'pointerPreview']=id;
  this.refreshPreview();
 }
 hideHover(source='pointer'){
  this[source==='keyboard'?'keyboardPreview':'pointerPreview']=null;
  this.refreshPreview();
 }
 refreshPreview(){
  if(!this.positions)return;
  const id=galaxyHighlight(this.selected,this.pointerPreview,this.keyboardPreview,this.positions);
  const label=(this.pointerPreview||this.keyboardPreview)?this.book(id)?.title:null;
  if(this.tooltip){this.tooltip.hidden=!label;this.tooltip.textContent=label||'';}
  this.paintHighlight(id);
 }
 pointerBook(event,fallback=null){
  if(!Number.isFinite(event?.clientX)||!Number.isFinite(event?.clientY)||!this.positions)return fallback;
  const matrix=this.group?.getScreenCTM();if(!matrix)return fallback;
  const determinant=matrix.a*matrix.d-matrix.b*matrix.c;if(!determinant)return fallback;
  const dx=event.clientX-matrix.e,dy=event.clientY-matrix.f;
  const point={x:(matrix.d*dx-matrix.c*dy)/determinant,y:(matrix.a*dy-matrix.b*dx)/determinant};
  let nearest=null,distance=Infinity;
  for(const [id,position] of this.hitPositions||this.positions){const current=Math.hypot(position.x-point.x,position.y-point.y);if(current<distance){nearest=id;distance=current;}}
  return nearest||fallback;
 }
 paintHighlight(id){
  if(!this.resultLookup)return;
  const isBridge=this.resultLookup.has(id),related=new Set([id]);
  const hasPreviewTrail=isBridge||this.results.some(result=>['a','b'].some(reader=>result.reasons[reader].seedId===id));
  const trailId=hasPreviewTrail?id:this.selected;
  const point=this.positions.get(id);
  if(point&&this.canvas){this.canvas.style.setProperty('--light-x',`${clamp((380+this.offset.x+(point.x-380)*this.zoom)/7.6,12,88)}%`);this.canvas.style.setProperty('--light-y',`${clamp((215+this.offset.y+(point.y-215)*this.zoom)/4.3,12,88)}%`);}
  this.svg.querySelectorAll('.evidence-line').forEach(path=>{
   const active=this.resultLookup.has(trailId)?path.dataset.result===trailId:path.dataset.seed===trailId;
   path.classList.toggle('is-active',active);path.setAttribute('opacity',active?'.8':'0');
   if(active){related.add(path.dataset.seed);related.add(path.dataset.result);}
  });
  this.svg.querySelectorAll('.map-node').forEach(node=>{
   const active=node.dataset.id===id,selected=node.dataset.id===this.selected;
   node.dataset.hover=String(active);node.dataset.selected=String(selected);node.classList.toggle('is-connected',related.has(node.dataset.id));
   node.classList.toggle('is-dimmed',!related.has(node.dataset.id));
   node.querySelector('.node-label').setAttribute('opacity',active||selected?'1':'0');
   node.querySelector('.node-ring').setAttribute('opacity',active||selected?'1':'0');
  });
 }
 frameSelection(){
  const result=this.resultLookup.get(this.selected);
  if(!result)return;
  const points=[this.selected,result.reasons.a.seedId,result.reasons.b.seedId].map(id=>this.positions.get(id));
  this.moveCamera(galaxyFrame(points,{padding:42,maxZoom:Math.min(MAX_ZOOM,this.homeFrame.zoom*1.55)}));
  this.status.textContent=`Framing ${this.book(this.selected).title} and its two reference books.`;
 }
 stopCamera(){
  if(!this.cameraFrame)return;
  globalThis.cancelAnimationFrame?.(this.cameraFrame);this.cameraFrame=0;
  this.transform();
 }
 moveCamera({zoom,x,y}){
  this.stopCamera();
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches||
   this.container.ownerDocument.documentElement.classList.contains('reduce-motion');
  if(reduced||!globalThis.requestAnimationFrame){this.zoom=zoom;this.offset={x,y};this.transform();return;}
  const from={zoom:this.zoom,...this.offset};let start=null;
  const tick=time=>{
   start??=time;
   const progress=Math.min(1,(time-start)/460),ease=1-(1-progress)**3;
   this.zoom=from.zoom+(zoom-from.zoom)*ease;this.offset={x:from.x+(x-from.x)*ease,y:from.y+(y-from.y)*ease};
   this.transform();
   if(progress<1)this.cameraFrame=requestAnimationFrame(tick);
   else this.cameraFrame=0;
  };
  this.cameraFrame=requestAnimationFrame(tick);
 }
 paintCamera(){
  this.group?.setAttribute('transform',`translate(${380+this.offset.x},${215+this.offset.y}) scale(${this.zoom}) translate(-380,-215)`);
 }
 setZoom(next){
  this.stopCamera();
  const value=clamp(next,1,MAX_ZOOM),point=this.positions?.get(this.selected)||{x:380,y:215};
  this.offset=boundedOffset(this.offset.x+(point.x-380)*(this.zoom-value),this.offset.y+(point.y-215)*(this.zoom-value),value);
  this.zoom=value;this.transform();
 }
 ensureVisible(id){
  if(this.zoom===1)return;
  const point=this.positions.get(id),x=380+this.offset.x+(point.x-380)*this.zoom,y=215+this.offset.y+(point.y-215)*this.zoom;
  if(x<50||x>710||y<45||y>385)this.offset=boundedOffset(x<50||x>710?(380-point.x)*this.zoom:this.offset.x,y<45||y>385?(215-point.y)*this.zoom:this.offset.y,this.zoom);
  this.transform();
 }
 zoomLabel(){return `${Math.round(this.zoom/(this.homeFrame?.zoom||1)*100)}%`;}
 transform(){
  this.paintCamera();
  this.updateHitTargets();
  this.container.querySelector('.galaxy-zoom-level').textContent=this.zoomLabel();
  this.container.querySelector('[data-zoom="in"]').disabled=this.zoom>=MAX_ZOOM;
  this.container.querySelector('[data-zoom="out"]').disabled=this.zoom<=1;
 }
 updateHitTargets(){
  const rect=this.svg.getBoundingClientRect(),scale=Math.min(rect.width/760,rect.height/430)*this.zoom;
  if(scale<=0)return;
  this.svg.style.setProperty('--galaxy-scale',String(scale));
  this.svg.querySelectorAll('.map-node').forEach(node=>{
   const bridge=node.classList.contains('is-bridge');
   node.querySelector('.node-hit').setAttribute('r',String(23/scale));
   node.querySelector('.node-core').setAttribute('r',String((bridge?13:5)/scale));
   node.querySelector('.node-halo').setAttribute('r',String((bridge?21:12)/scale));
   node.querySelector('.node-ring').setAttribute('r',String((bridge?19:10)/scale));
   node.querySelector('.node-shared')?.setAttribute('r',String(8/scale));
   node.querySelector('.node-label').setAttribute('y',String((bridge?32:24)/scale));
   node.querySelector('.node-location')?.setAttribute('r',String(2.5/scale));
  });
  this.updateCallouts(rect);
 }
 updateCallouts(rect){
  const matrix=this.group?.getScreenCTM();if(!matrix)return;
  const determinant=matrix.a*matrix.d-matrix.b*matrix.c;if(!determinant)return;
  const anchors=this.results.map(result=>{
   const point=this.positions.get(result.book.id);
   return {id:result.book.id,x:matrix.a*point.x+matrix.c*point.y+matrix.e-rect.left,y:matrix.b*point.x+matrix.d*point.y+matrix.f-rect.top};
  });
  const visible=anchors.filter(point=>point.x>=24&&point.x<=rect.width-24&&point.y>=24&&point.y<=rect.height-24);
  const obstacles=[...this.positions].filter(([id])=>!this.resultLookup.has(id)).map(([,point])=>({
   x:matrix.a*point.x+matrix.c*point.y+matrix.e-rect.left,y:matrix.b*point.x+matrix.d*point.y+matrix.f-rect.top
  }));
  const callouts=packMapCallouts(visible,{width:rect.width,height:rect.height,obstacles});
  this.hitPositions=new Map(this.positions);
  for(const anchor of anchors){
   const callout=callouts.get(anchor.id)||anchor,dx=callout.x-anchor.x,dy=callout.y-anchor.y;
   const offset={x:(matrix.d*dx-matrix.c*dy)/determinant,y:(matrix.a*dy-matrix.b*dx)/determinant};
   const node=this.node(anchor.id),point=this.positions.get(anchor.id);
   node.querySelector('.node-badge').setAttribute('transform',`translate(${offset.x},${offset.y})`);
   node.querySelector('.node-leader').setAttribute('d',`M0,0 L${offset.x},${offset.y}`);
   node.querySelector('.node-leader').setAttribute('opacity',Math.hypot(dx,dy)>1?'.7':'0');
   this.hitPositions.set(anchor.id,{x:point.x+offset.x,y:point.y+offset.y});
  }
 }
 destroy(){this.stopCamera();this.lifecycle.abort();this.resizeObserver?.disconnect();}
}
