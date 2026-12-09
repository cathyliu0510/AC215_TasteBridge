import {bookTile, escape, motionPreference, svg} from './shared/ui.mjs';
import {readerConnection} from './desk-interactions.mjs';
import {readerName} from './desk-presentation.mjs';
import {bothWilling, voteLabel} from './desk-decision.mjs';

function shelfEvidence(result, reader, favorites) {
 const {seed, sharedTags} = readerConnection(result, reader, favorites);
 const sameAuthor = result.reasons[reader].sameAuthor === true;
 const tags = sharedTags.map(label=>`<span>${escape(label)}</span>`).join('');
 return `<section class="turn-source reader-${reader}" aria-label="${readerName(reader)} connection">
  <p class="turn-source-label"><span class="reader-line" aria-hidden="true"></span>${readerName(reader)}’s shelf</p>
  <h3>${escape(seed.title)}</h3><p class="turn-source-author">${escape(seed.author)}</p>
  ${sameAuthor ? `<p class="turn-source-author">${escape(result.book.author)} wrote one of these favorites.</p>` : ''}
  <p class="turn-tags"><small>Shared shelves</small>${tags || 'None in this explanation'}</p>
 </section>`;
}

export function voteReceiptHTML(state) {
 const change = state.voteUndo;
 const result = change && state.results.find(({book})=>book.id===change.id);
 if (!result) return '';
 const who = readerName(change.reader), title = escape(result.book.title);
 return `<div class="vote-receipt"><span><strong>${who}: ${voteLabel(change.after)}</strong> · ${title}${change.wasChosen?' · Shared choice cleared':''}</span>
  <button type="button" data-undo-vote aria-label="Undo ${who}’s response to ${title}">${svg('reset')}Undo</button></div>`;
}

export function turnCardHTML(state, result, active) {
 const {book} = result;
 const pair = Object.hasOwn(state.votes,book.id) ? state.votes[book.id] : {};
 const chosen = state.choice === book.id, mutual = bothWilling(pair), answered = Boolean(pair.a && pair.b);
 const who = readerName(active);
 const prompt = chosen ? 'Chosen together' : mutual ? 'You both want to read this.' : who + (answered ? '’s response' : '’s turn');
 const readerButtons = ['a','b'].map(reader=>{
  const response = pair[reader] ? voteLabel(pair[reader]) : active===reader ? 'Your turn' : 'Up next';
  return `<button type="button" class="turn-reader reader-${reader}" data-turn-reader="${reader}"
   aria-label="Edit ${readerName(reader)}’s response: ${response}" aria-pressed="${reader===active}">
   <i aria-hidden="true"></i>${readerName(reader)} <span>${response}</span></button>`;
 }).join('');
 const options = [['no','←','Not interested'],['unsure','','Not sure'],['yes','→','Interested']];
 const buttons = options.map(([value,arrow,label])=>
  `<button type="button" class="turn-vote v-${value}" data-vote="${active}:${value}" aria-label="${who}: ${label}"
   aria-pressed="${pair[active]===value}">${value==='no'?`<i aria-hidden="true">${arrow}</i>`:''}${label}${value==='yes'?`<i aria-hidden="true">${arrow}</i>`:''}</button>`
 ).join('');
 return `<div class="turn-stage">
  <article id="turn-card" class="turn-card" aria-labelledby="detail-title">
   <div class="turn-diagram" role="group" aria-label="Why this book connects both readers">
    ${shelfEvidence(result,'a',state.a)}
    <span class="turn-link from-a" aria-hidden="true"></span>
    <header class="turn-book"><div class="turn-jacket" aria-hidden="true">${bookTile(book,{compact:true})}</div>
     <h2 id="detail-title" tabindex="-1">${escape(book.title)}</h2>
     <p>${escape(book.author)}${book.year==null?'':` · ${escape(book.year)}`}</p></header>
    <span class="turn-link from-b" aria-hidden="true"></span>
    ${shelfEvidence(result,'b',state.b)}
   </div>
   <div class="turn-response"><div class="turn-caption">
    <h3 id="turn-prompt" tabindex="-1">${prompt}</h3>
    <div class="turn-readers" role="group" aria-label="Reader responding">${readerButtons}</div>
   </div><div class="turn-actions" role="group" aria-label="${who}’s response">${buttons}</div>
   <div class="turn-choice" ${mutual?'':'hidden'}>${chosen
    ? `<button id="return-to-results" class="primary">Back to ${state.view==='map'?'galaxy':'shortlist'}</button>`
    : '<button id="confirm-choice" class="primary">Choose this book together</button>'}</div></div>
   <span class="drag-cue drag-no" aria-hidden="true">← Not interested</span>
   <span class="drag-cue drag-yes" aria-hidden="true">Interested →</span>
  </article>
  <span class="turn-wisps" aria-hidden="true"><i></i><i></i><i></i></span>
 </div>`;
}

const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
const pose = (x,angle=0,y=0) => `translate(${x}px,${y}px) rotate(${angle}deg)`;

// Buttons and disclosures retain native activation, text inputs and vertical
// scrolling never cast votes. Pointer and button decisions use the same handler.
export function bindTurnDrag(card, onVote, busy) {
 let start = null, dx = 0;
 const threshold = () => clamp(card.clientWidth * .11,58,96);
 function reset() {
  const pointer = start?.pointer;
  start = null; dx = 0;
  delete card.dataset.drag;
  card.style.removeProperty('transform');
  if (pointer != null && card.hasPointerCapture(pointer)) card.releasePointerCapture(pointer);
 }
 card.onpointerdown = event => {
  if (busy() || start || !event.isPrimary || event.button !== 0 ||
      event.target.closest('button,a,summary,input,select') || !matchMedia('(min-width: 761px)').matches) return;
  start = {x:event.clientX,y:event.clientY,pointer:event.pointerId};
  card.setPointerCapture(event.pointerId);
 };
 card.onpointermove = event => {
  if (event.pointerId !== start?.pointer) return;
  dx = event.clientX - start.x;
  if (Math.abs(event.clientY-start.y)>Math.abs(dx)+8) { reset(); return; }
  if (Math.abs(dx)<5) { delete card.dataset.drag; card.style.removeProperty('transform'); return; }
  card.dataset.drag = dx>0?'yes':'no';
  if (!motionPreference()) card.style.transform = pose(clamp(dx*.40,-58,58),clamp(dx*.018,-4,4));
 };
 card.onpointerup = event => {
  if (event.pointerId !== start?.pointer) return;
  const distance = event.clientX-start.x, previousPose = card.style.transform;
  const horizontal = Math.abs(distance)>Math.abs(event.clientY-start.y);
  const accepted = horizontal && Math.abs(distance)>=threshold();
  reset();
  if (accepted) onVote(distance>0?'yes':'no',previousPose);
  else if (previousPose && card.animate && !motionPreference()) card.animate([{transform:previousPose},{transform:pose(0)}],{duration:135});
 };
 card.onpointercancel = reset;
 card.onlostpointercapture = () => { if (start) reset(); };
}

async function animateCardVote(card, vote, leaving, fromPose='') {
 if (motionPreference() || !card.animate) return;
 const sign = vote==='yes'?1:-1;
 const frames = leaving ? [
  {transform:fromPose || pose(0),opacity:1,offset:0},
  {transform:pose(sign*24,sign*1.5),opacity:1,offset:.36},
  {transform:pose(sign*Math.min(card.clientWidth*.45,250),sign*5,8),opacity:0,offset:1}
 ] : [
  {transform:fromPose || pose(0)},
  {transform:vote==='unsure'?pose(0,0,3):pose(sign*19,sign*1.2),offset:.40},
  {transform:pose(0)}
 ];
 const stage = card.parentElement;
 if (leaving) stage.dataset.trail = sign<0?'left':'right';
 try {
  await card.animate(frames,{duration:leaving?330:190,easing:'cubic-bezier(.22,.64,.32,1)',fill:'forwards'}).finished;
 } finally {
  delete stage.dataset.trail;
 }
}

export {animateCardVote};
