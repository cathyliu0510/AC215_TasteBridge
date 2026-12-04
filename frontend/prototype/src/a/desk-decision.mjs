// A keeps opinions and the explicit joint decision in the current tab only.
export const VOTE_OPTIONS=[['yes','Interested'],['no','Not interested'],['unsure','Not sure']];
export const voteLabel=value=>VOTE_OPTIONS.find(([key])=>key===value)?.[1]||'No response yet';
export const bothWilling=(votes={})=>votes.a==='yes'&&votes.b==='yes';

export function clearDecision(state){
 state.votes={};state.choice=null;state.deferred=false;state.voteUndo=null;
}
export function voteFor(state,id,reader,value){
 if(!['a','b'].includes(reader)||!VOTE_OPTIONS.some(([key])=>key===value))throw new Error('Invalid reader or interest.');
 if(!state.results.some(result=>result.book.id===id))throw new Error('Choose from the current five recommendations.');
 if(!Object.hasOwn(state.votes,id))Object.defineProperty(state.votes,id,{value:{},writable:true,enumerable:true,configurable:true});
 const before=state.votes[id][reader]??null;
 if(before===value)return false;
 state.voteUndo={id,reader,before,after:value,wasChosen:state.choice===id,wasDeferred:state.deferred===true};
 state.votes[id][reader]=value;state.deferred=false;
 const revoked=state.choice===id&&!bothWilling(state.votes[id]);
 if(revoked)state.choice=null;
 return revoked;
}
export function confirmChoice(state,id){
 if(!state.results.some(result=>result.book.id===id)||!bothWilling(state.votes[id]))return false;
 state.choice=id;state.deferred=false;state.voteUndo=null;return true;
}
export function deferChoice(state){state.choice=null;state.deferred=true;state.voteUndo=null;}

// The receipt stores only one changed reader and enough state to reverse that
// action. A later explicit joint decision supersedes it.
export function validVoteUndo(change, ids, votes, choice) {
 if (!change || !ids.includes(change.id) || !['a','b'].includes(change.reader)) return null;
 const {id, reader, before, after, wasChosen, wasDeferred} = change;
 const valid = value => VOTE_OPTIONS.some(([key]) => key === value);
 if ((before !== null && !valid(before)) || !valid(after) || before === after ||
     typeof wasChosen !== 'boolean' || typeof wasDeferred !== 'boolean' ||
     !Object.hasOwn(votes,id) || votes[id][reader] !== after || choice === id) return null;
 if (wasChosen && (choice != null || wasDeferred || !bothWilling({...votes[id], [reader]:before}))) return null;
 if (wasDeferred && choice != null) return null;
 return {id, reader, before, after, wasChosen, wasDeferred};
}

export function undoReaderVote(state) {
 const change = validVoteUndo(state.voteUndo, state.results.map(result => result.book.id), state.votes, state.choice);
 state.voteUndo = null;
 if (!change) return null;
 const {id,reader,before} = change;
 if (before === null) delete state.votes[id][reader];
 else state.votes[id][reader] = before;
 if (!Object.keys(state.votes[id]).length) delete state.votes[id];
 if (change.wasChosen) state.choice = id;
 state.deferred = change.wasDeferred;
 state.selected = id;
 return change;
}

export function nextReader(votes = {}) {
 return votes.a && !votes.b ? 'b' : 'a';
}

// A pass advances through the remaining books in rank order, never silently
// wrapping from the last page back to a title the readers have already seen.
export function turnOutcome(state, id) {
 const pair = state.votes[id] || {};
 if (!pair.a || !pair.b) return {kind:'handoff', reader:nextReader(pair)};
 if (bothWilling(pair)) return {kind:'confirm'};
 if (pair.a !== 'no' && pair.b !== 'no') return {kind:'hold'};
 const index = state.results.findIndex(result => result.book.id === id);
 const next = state.results.slice(index+1).find(({book}) => {
  const votes = Object.hasOwn(state.votes, book.id) ? state.votes[book.id] : {};
  return !votes.a || !votes.b;
 });
 return next ? {kind:'advance', id:next.book.id} : {kind:'shortlist'};
}
