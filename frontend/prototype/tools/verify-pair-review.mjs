import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {reviewProgress,visibleReviews,reconcileComparison,toggleComparison,comparisonHTML,pairReviewHTML} from '../src/a/desk-pair-review.mjs';
import {voteFor,confirmChoice} from '../src/a/desk-decision.mjs';
import {deskSessionSnapshot,parseDeskSession,restoreDeskDecision} from '../src/a/desk-session.mjs';

const result=id=>({book:{id,title:`Book ${id}`,author:'Author',source:'api',color:'#315d4f'},reasons:{a:{text:'Closest to Reader 1’s favorite.'},b:{text:'Closest to Reader 2’s favorite.'}}});
const results=['one','two','three'].map(result);

test('the actual standalone entry bundles the comparison stylesheet and controls',async()=>{
 const html=await readFile(new URL('../dist/a/index.html',import.meta.url),'utf8');
 assert.match(html,/Source: desk-pair-review.css/);
 assert.match(html,/id="comparison-dialog"/);
 assert.match(html,/id="mobile-continue"/);
});

test('review progress counts only current books and valid independent responses',()=>{
 const votes={one:{a:'yes',b:'yes'},two:{a:'no',b:'unsure'},three:{a:'invalid'},stale:{a:'yes',b:'yes'}};
 assert.deepEqual(reviewProgress(results,votes),{a:2,b:2,mutual:['one'],needs:['three']});
 assert.deepEqual(visibleReviews(results,votes,'mutual').map(r=>r.book.id),['one']);
 assert.deepEqual(visibleReviews(results,votes,'needs').map(r=>r.book.id),['three']);
 assert.equal(visibleReviews(results,votes).length,3);
});
test('comparison is bounded, supports removal when full, and rejects unavailable books',()=>{
 let selected=toggleComparison([],'one',results).ids;
 selected=toggleComparison(selected,'two',results).ids;
 assert.deepEqual(toggleComparison(selected,'three',results),{ids:['one','two'],status:'full'});
 assert.deepEqual(toggleComparison(selected,'one',results),{ids:['two'],status:'removed'});
 assert.deepEqual(toggleComparison(selected,'missing',results),{ids:['one','two'],status:'unavailable'});
});
test('reranked or removed books cannot survive comparison reconciliation',()=>{
 assert.deepEqual(reconcileComparison(['stale','one','one','two','three'],[results[2],results[1]]),['two','three']);
 assert.deepEqual(reconcileComparison(['one','two'],[]),[]);
});
test('opaque prototype-like book IDs remain ordinary books and never inherit responses',()=>{
 const books=[result('__proto__'),result('constructor')];
 assert.deepEqual(reviewProgress(books,{}),{a:0,b:0,mutual:[],needs:['__proto__','constructor']});
 assert.deepEqual(toggleComparison(['__proto__'],'constructor',books).ids,['__proto__','constructor']);
});
test('comparison cannot choose from one interested reader, and explicit confirmation can be revoked',()=>{
 const state={results,votes:{},choice:null};
 voteFor(state,'one','a','yes');
 assert.equal(confirmChoice(state,'one'),false);
 voteFor(state,'one','b','unsure');
 assert.equal(confirmChoice(state,'one'),false);
 voteFor(state,'one','b','yes');
 assert.equal(state.choice,null,'Two interests alone must not choose a book');
 assert.equal(confirmChoice(state,'one'),true);
 assert.match(comparisonHTML(['one','two'],results,state.votes,state.choice),/Chosen together/);
 assert.equal(voteFor(state,'one','a','no'),true);
 assert.equal(state.choice,null);
});
test('comparison-rendered content escapes opaque IDs, book metadata and reasons',()=>{
 const dangerous={book:{id:'" onclick="bad()',title:'<script>bad()</script>',author:'A & B',source:'api',color:'#315d4f'},reasons:{a:{text:'<img src=x onerror=bad()>'},b:{text:'Normal reason'}}};
 const html=comparisonHTML([dangerous.book.id,'two'],[dangerous,results[1]]);
 assert(!html.includes('<script>bad()'));
 assert(!html.includes('<img src=x'));
 assert.match(html,/&quot; onclick=&quot;bad\(\)/);
 assert.match(html,/A &amp; B/);
 assert.equal((html.match(/<select /g)||[]).length,4);
 assert.equal((html.match(/data-compare-choose=/g)||[]).length,2);
});
test('review summary exposes actual response counts and filter state',()=>{
 const html=pairReviewHTML(results,{one:{a:'yes',b:'yes'}},'mutual');
 assert.match(html,/Both interested 1/);
 assert.match(html,/Needs responses 2/);
 assert.match(html,/data-review-filter="mutual" aria-pressed="true"/);
 assert.match(html,/1\/3/);
});
test('a choice made from comparison uses the existing fingerprint-bound session contract',()=>{
 const state={a:['a'],b:['b'],mode:'least-misery',reader:'a',stage:'results',view:'shortlist',results,votes:{},choice:null,selected:'one',deferred:false,samplePair:false,feedback:{},comparison:['one','two']};
 voteFor(state,'one','a','yes');voteFor(state,'one','b','yes');confirmChoice(state,'one');
 const fingerprint='a'.repeat(64);
 const saved=deskSessionSnapshot(state,{api:true,modelVersion:'b2',artifactFingerprint:fingerprint,now:1000});
 assert(!Object.hasOwn(saved,'comparison'),'Comparison UI must not expand persisted personal state');
 const parsed=parseDeskSession(JSON.stringify(saved),{api:true,now:1001}).snapshot;
 const current={...state,votes:{},choice:null};
 restoreDeskDecision(current,parsed,{api:true,modelVersion:'b2',artifactFingerprint:fingerprint});assert.equal(current.choice,'one');
 restoreDeskDecision(current,parsed,{api:true,modelVersion:'b2',artifactFingerprint:'b'.repeat(64)});assert.equal(current.choice,null);
});

test('phone comparison keeps the active book and its two attributed responses',()=>{
 const html=comparisonHTML(['one','two'],results,{two:{a:'yes',b:'unsure'}},null,'two');
 assert.match(html,/data-compare-switch="two" aria-controls="comparison-book-1" aria-pressed="true"/);
 assert.match(html,/id="comparison-book-1" class="pair-comparison-book" data-active="true"/);
 assert.match(html,/Reader 1 interest in Book two/);
 assert.match(html,/Reader 2 interest in Book two/);
 assert(!html.includes('id="see-saved-choice"'));
 assert.match(comparisonHTML(['one','two'],results,{two:{a:'yes',b:'yes'}},'two','two'),/id="see-saved-choice"/);
});
