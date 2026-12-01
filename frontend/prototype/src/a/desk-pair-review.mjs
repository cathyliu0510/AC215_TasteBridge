import {escape,bookTile,reasonHTML} from './shared/ui.mjs';
import {VOTE_OPTIONS,bothWilling} from './desk-decision.mjs';
import {readerName} from './desk-presentation.mjs';

const responses=new Set(VOTE_OPTIONS.map(([value])=>value));
const opinions=(votes,id)=>Object.hasOwn(votes,id)?votes[id]:{};
export function reviewProgress(results,votes={}){
 const progress={a:0,b:0,mutual:[],needs:[]};
 for(const {book} of results){
  const pair=opinions(votes,book.id);
  for(const reader of ['a','b'])if(responses.has(pair[reader]))progress[reader]++;
  if(bothWilling(pair))progress.mutual.push(book.id);
  if(!responses.has(pair.a)||!responses.has(pair.b))progress.needs.push(book.id);
 }
 return progress;
}
export function reconcileComparison(ids,results){
 const available=new Set(results.map(result=>result.book.id));
 return [...new Set(ids)].filter(id=>available.has(id)).slice(0,2);
}
export function toggleComparison(ids,id,results){
 const current=reconcileComparison(ids,results);
 if(!results.some(result=>result.book.id===id))return {ids:current,status:'unavailable'};
 if(current.includes(id))return {ids:current.filter(value=>value!==id),status:'removed'};
 if(current.length===2)return {ids:current,status:'full'};
 return {ids:[...current,id],status:'added'};
}
export function visibleReviews(results,votes,filter='all'){
 const progress=reviewProgress(results,votes);
 const ids=filter==='mutual'?progress.mutual:filter==='needs'?progress.needs:null;
 return ids?results.filter(result=>ids.includes(result.book.id)):results;
}
export function pairReviewHTML(results,votes,filter='all',receipt=''){
 const progress=reviewProgress(results,votes),count=results.length;
 return `<section class="pair-review" aria-label="Review together"><div class="pair-review-intro"><div><h2>Find a book you both want</h2><p>Open a book to respond, or add two to compare.</p></div><button id="review-next" class="primary">${progress.needs.length?'Review next book':'Revisit a book'}</button></div><div class="pair-review-progress" aria-label="Reader responses">${['a','b'].map(reader=>`<span class="reader-${reader}">${readerName(reader)} <strong>${progress[reader]}/${count}</strong> responded</span>`).join('')}</div><div class="pair-review-filters" role="group" aria-label="Filter your shortlist">${[['all',`All ${count}`],['mutual',`Both interested ${progress.mutual.length}`],['needs',`Needs responses ${progress.needs.length}`]].map(([value,label])=>`<button data-review-filter="${value}" aria-pressed="${filter===value}">${label}</button>`).join('')}</div>${receipt}</section>`;
}
export function comparisonTrayHTML(ids,results){
 const selected=reconcileComparison(ids,results).map(id=>results.find(result=>result.book.id===id));
 if(!selected.length)return results.length>=2?'<div class="comparison-start"><button id="compare-leading" class="secondary">Compare the top two books</button><p class="comparison-hint">Or add any two from the list.</p></div>':'';
 return `<section class="comparison-tray" aria-label="Your comparison"><div><strong>${selected.length}/2 books to compare</strong><div class="comparison-picks">${selected.map(result=>`<button data-compare-remove="${escape(result.book.id)}" aria-label="Remove ${escape(result.book.title)} from comparison">${escape(result.book.title)} <span aria-hidden="true">×</span></button>`).join('')}</div></div><div class="comparison-tray-actions"><button id="open-comparison" class="primary" ${selected.length===2?'':'disabled'}>${selected.length===2?'Compare these books':'Add one more book'}</button><button id="clear-comparison" class="quiet">Clear</button></div></section>`;
}
export function comparisonHTML(ids,results,votes={},choice=null,activeBook=null){
 const selected=reconcileComparison(ids,results).map(id=>results.find(result=>result.book.id===id));
 if(selected.length!==2)return '<p>These books are no longer both in your shortlist. Close this comparison and choose two current books.</p>';
 const active=selected.find(result=>result.book.id===activeBook)||selected[0];
 const switcher=`<div class="comparison-switcher" role="group" aria-label="Book to read in detail">${selected.map(({book},i)=>`<button data-compare-switch="${escape(book.id)}" aria-controls="comparison-book-${i}" aria-pressed="${book.id===active.book.id}">${escape(book.title)}</button>`).join('')}</div>`;
 return switcher+`<div class="pair-comparison-grid">${selected.map((result,i)=>{
  const id=result.book.id,pair=opinions(votes,id),chosen=choice===id;
  return `<article id="comparison-book-${i}" class="pair-comparison-book" data-active="${id===active.book.id}" aria-label="Compare ${escape(result.book.title)}"><header class="comparison-book-header"><span class="comparison-cover" aria-hidden="true">${bookTile(result.book,{compact:true})}</span><div><h3>${escape(result.book.title)}</h3><p>${escape(result.book.author)}</p></div></header>${['a','b'].map(reader=>`<section class="comparison-reader reader-${reader}">${reasonHTML(result,reader)}<label><span>${readerName(reader)}’s response</span><select data-compare-vote="${escape(id)}" data-review-reader="${reader}" aria-label="${readerName(reader)} interest in ${escape(result.book.title)}"><option value="" disabled ${pair[reader]?'':'selected'}>Choose a response</option>${VOTE_OPTIONS.map(([value,label])=>`<option value="${value}" ${pair[reader]===value?'selected':''}>${label}</option>`).join('')}</select></label></section>`).join('')}<div class="comparison-choice"><p role="status">${chosen?'Chosen together.':bothWilling(pair)?'Both readers are interested. Ready to choose?':pair.a==='yes'&&!pair.b?'Reader 2, would you read this too?':pair.b==='yes'&&!pair.a?'Reader 1, would you read this too?':'Each reader can respond above.'}</p><button class="primary" data-compare-choose="${escape(id)}" aria-label="Choose ${escape(result.book.title)} together" ${chosen||!bothWilling(pair)?'disabled':''}>${chosen?'Chosen together':'Choose this book together'}</button>${chosen?'<button id="see-saved-choice" class="secondary">See our shared pick</button>':''}</div></article>`;
 }).join('')}</div>`;
}
