import test from 'node:test';
import assert from 'node:assert/strict';
import {DEMO, byId, recommend} from '../src/a/shared/engine.mjs';
import {clearDecision, confirmChoice, deferChoice, turnOutcome, undoReaderVote, validVoteUndo, voteFor} from '../src/a/desk-decision.mjs';
import {deskSessionSnapshot, parseDeskSession, restoreDeskDecision} from '../src/a/desk-session.mjs';
import {animateCardVote, bindTurnDrag, turnCardHTML, voteReceiptHTML} from '../src/a/desk-turn-card.mjs';

function pair(ids=['one','two','three']) {
 return {...DEMO, mode:'least-misery', reader:'a', stage:'results', view:'shortlist',
  results:ids.map(id=>({book:{id,title:id}})), votes:{}, choice:null, selected:ids[0], deferred:false};
}

test('the first response always hands the same book to the other reader',()=>{
 for (const [who,other] of [['a','b'],['b','a']]) {
  for (const response of ['yes','no','unsure']) {
   const state=pair();
   voteFor(state,'one',who,response);
   assert.deepEqual(turnOutcome(state,'one'),{kind:'handoff',reader:other});
   assert.equal(state.selected,'one'); assert.equal(state.choice,null);
  }
 }
});

test('two interests offer confirmation and a change of mind can restore the actual shared choice',()=>{
 const state=pair();
 voteFor(state,'one','a','yes'); voteFor(state,'one','b','yes');
 assert.deepEqual(turnOutcome(state,'one'),{kind:'confirm'}); assert.equal(state.choice,null);
 assert.ok(confirmChoice(state,'one')); assert.equal(state.voteUndo,null);
 assert.ok(voteFor(state,'one','b','no')); assert.equal(state.choice,null);
 assert.match(voteReceiptHTML(state),/Shared choice cleared/);
 assert.deepEqual(turnOutcome(state,'one'),{kind:'advance',id:'two'});
 assert.equal(undoReaderVote(state).reader,'b'); assert.equal(state.choice,'one');
 assert.deepEqual(state.votes.one,{a:'yes',b:'yes'}); assert.equal(undoReaderVote(state),null);
});

test('a pass in either order skips completed books and never wraps past the last card',()=>{
 for (const [first,second] of [['yes','no'],['no','yes'],['no','unsure'],['no','no']]) {
  const state=pair(); state.votes.two={a:'yes',b:'unsure'};
  voteFor(state,'one','a',first); voteFor(state,'one','b',second);
  assert.deepEqual(turnOutcome(state,'one'),{kind:'advance',id:'three'});
  voteFor(state,'three','a',first); voteFor(state,'three','b',second);
  assert.deepEqual(turnOutcome(state,'three'),{kind:'shortlist'});
  assert.equal(undoReaderVote(state).id,'three');
  assert.equal(state.selected,'three'); assert.deepEqual(state.votes.three,{a:first});
 }
});

test('uncertainty can stay open and a repeated response cannot replace its Undo',()=>{
 const state=pair(['__proto__','constructor']);
 voteFor(state,'__proto__','a','yes'); voteFor(state,'__proto__','b','unsure');
 assert.deepEqual(turnOutcome(state,'__proto__'),{kind:'hold'});
 const receipt=state.voteUndo; voteFor(state,'__proto__','b','unsure');
 assert.equal(state.voteUndo,receipt);
 undoReaderVote(state);
 assert.deepEqual(state.votes['__proto__'],{a:'yes'}); assert.equal({}.a,undefined);
 assert.deepEqual(turnOutcome(state,'constructor'),{kind:'handoff',reader:'a'});
});

test('Undo respects the independently chosen book and any later explicit decision',()=>{
 const state=pair();
 voteFor(state,'one','a','yes'); voteFor(state,'one','b','yes'); confirmChoice(state,'one');
 voteFor(state,'two','b','no'); undoReaderVote(state);
 assert.equal(state.choice,'one'); assert.equal(Object.hasOwn(state.votes,'two'),false);
 deferChoice(state); voteFor(state,'two','a','no'); undoReaderVote(state); assert.equal(state.deferred,true);
 voteFor(state,'two','a','yes'); voteFor(state,'two','b','yes'); confirmChoice(state,'two');
 assert.equal(undoReaderVote(state),null); assert.equal(state.choice,'two');
 clearDecision(state); assert.equal(state.voteUndo,null);
});

test('refresh only restores an Undo matching both the current response and locked export',()=>{
 const state=pair();
 voteFor(state,'one','a','yes'); voteFor(state,'one','b','no');
 const source={api:true,modelVersion:'locked-model',artifactFingerprint:'a'.repeat(64)};
 const saved=deskSessionSnapshot(state,{...source,now:1000});
 const snapshot=parseDeskSession(JSON.stringify(saved),{api:true,now:1001}).snapshot;
 const refreshed=pair(); restoreDeskDecision(refreshed,snapshot,source);
 assert.deepEqual(undoReaderVote(refreshed),state.voteUndo); assert.deepEqual(refreshed.votes.one,{a:'yes'});
 const reranked=pair(['two','three']); restoreDeskDecision(reranked,snapshot,source);
 assert.equal(reranked.voteUndo,null);
 restoreDeskDecision(refreshed,snapshot,{...source,artifactFingerprint:'b'.repeat(64)});
 assert.equal(refreshed.voteUndo,null); assert.deepEqual(refreshed.votes,{});
 const invalid={...saved,voteUndo:{...saved.voteUndo,after:'yes'}};
 assert.equal(parseDeskSession(JSON.stringify(invalid),{api:true,now:1001}).snapshot.voteUndo,null);
 assert.equal(validVoteUndo({...saved.voteUndo,wasChosen:true},saved.candidates,saved.votes,null),null);
});

test('the card attributes real tags to each seed and exposes a textual result when there is no shared tag',()=>{
 const [result]=recommend(DEMO.a,DEMO.b);
 const state={...pair(),results:[result]};
 const a=byId(result.reasons.a.seedId), b=byId(result.reasons.b.seedId);
 const copy={...result,reasons:{a:{...result.reasons.a,sameAuthor:true},b:{...result.reasons.b,tags:['unsupported-tag']}}};
 const card=turnCardHTML(state,copy,'a');
 assert.ok(card.includes(a.title)); assert.ok(card.includes(b.title)); assert.ok(card.includes(result.book.title));
 assert.match(card,/Why this book connects both readers/);
 assert.ok(card.includes(result.book.author+' wrote one of these favorites.'));
 assert.match(card,/None in this explanation/); assert.doesNotMatch(card,/unsupported-tag|\d%/);
 assert.match(card,/data-vote="a:yes"/); assert.doesNotMatch(card,/data-vote="b:yes"/);
 assert.throws(()=>turnCardHTML({...state,a:[]},copy,'a'),/this reader/);
});

// Only emulate the pointer APIs the card consumes. The browser journey also
// exercises actual pointer capture, native buttons and modal focus.
function pointerCard() {
 const captures=new Set(),animations=[];
 const card={clientWidth:800,dataset:{},style:{removeProperty(key){delete this[key];}},
  setPointerCapture:id=>captures.add(id),hasPointerCapture:id=>captures.has(id),releasePointerCapture:id=>captures.delete(id),
  animate(frames,options){animations.push({frames,options});return {finished:Promise.resolve()};},
  parentElement:{dataset:{}}};
 const event=(x,y=0,interactive=false)=>({clientX:x,clientY:y,pointerId:1,isPrimary:true,button:0,
  target:{closest:()=>interactive?{}:null}});
 return {card,event,animations};
}
function motionMode(t,reduced=false) {
 const saved=Object.getOwnPropertyDescriptor(globalThis,'matchMedia');
 Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:query=>({matches:query.includes('min-width')||reduced})});
 t.after(()=>{if(saved)Object.defineProperty(globalThis,'matchMedia',saved);else delete globalThis.matchMedia;});
}
test('a drag votes in the released direction, excludes controls, and cancels on vertical movement or capture loss',t=>{
 motionMode(t);
 const {card,event}=pointerCard(),votes=[];
 let busy=false; bindTurnDrag(card,value=>votes.push(value),()=>busy);
 function drag(dx,dy=0,interactive=false){card.onpointerdown(event(100,0,interactive));card.onpointermove(event(100+dx,dy));card.onpointerup(event(100+dx,dy));}
 drag(45);drag(130,0,true);drag(20,65);
 card.onpointerdown(event(100));card.onpointermove(event(220));card.onpointercancel();card.onpointerup(event(220));
 busy=true;drag(-160);busy=false;drag(160);drag(-160);
 assert.deepEqual(votes,['yes','no']); assert.equal(card.dataset.drag,undefined);
 assert.equal(card.style.transform,undefined);
});

test('reduced motion retains both directional inputs without moving the card or emitting trails',async t=>{
 motionMode(t,true);
 const {card,event,animations}=pointerCard(),votes=[];
 bindTurnDrag(card,value=>votes.push(value),()=>false);
 card.onpointerdown(event(100)); card.onpointermove(event(240));
 assert.equal(card.dataset.drag,'yes'); assert.equal(card.style.transform,undefined);
 card.onpointerup(event(240)); assert.deepEqual(votes,['yes']);
 await animateCardVote(card,'no',true); assert.equal(animations.length,0); assert.deepEqual(card.parentElement.dataset,{});
});

test('handoff leans to the vote and returns while a completed pass exits at its own edge',async t=>{
 motionMode(t);const {card,animations}=pointerCard();
 await animateCardVote(card,'yes',false);
 assert.match(animations[0].frames[1].transform,/translate\(19px,/);
 assert.equal(animations[0].frames.at(-1).transform,'translate(0px,0px) rotate(0deg)');
 const exit=animateCardVote(card,'no',true);
 assert.equal(card.parentElement.dataset.trail,'left');
 await exit; assert.equal(animations[1].frames.at(-1).opacity,0);assert.equal(card.parentElement.dataset.trail,undefined);
});
