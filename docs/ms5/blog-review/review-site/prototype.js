(() => {
  const pane = document.querySelector('#playable');
  if (!pane) return;
  const state = {mode:'screen', phase:'a', submitted:[], votes:[]};
  const phases=['a','b','review','vote-a','vote-b','outcome'];
  const readers = {
    a: {
      label: 'Reader A',
      shelf: 'Mystery',
      books: [
        'And Then There Were None', 'Murder on the Orient Express', 'The Mysterious Affair at Styles',
        'The Murder of Roger Ackroyd', 'Murder at the Vicarage'
      ]
    },
    b: {
      label: 'Reader B',
      shelf: 'Fantasy',
      books: [
        'The Hobbit', 'The Fellowship of the Ring', 'The Return of the King',
        'The Two Towers', 'The Silmarillion'
      ]
    }
  };
  const groups=Array.from(pane.querySelectorAll('[data-step]'));
  const modeBtns=Array.from(pane.querySelectorAll('[data-play-mode]'));
  const out=pane.querySelector('#play-progress');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const nextTitles={a:'Reader A: Add a sample shelf',b:'Reader B: Add a sample shelf',review:'Both shelves are ready', 'vote-a':'Reader A: Cast a vote','vote-b':'Reader B: Cast a vote',outcome:'See what happens'};
  function render(focus=false){
    for(const btn of modeBtns) btn.setAttribute('aria-pressed',String(btn.dataset.playMode===state.mode));
    groups.forEach(g=>{g.hidden=g.dataset.step!==state.phase});
    const active=groups.find(g=>!g.hidden);
    pane.querySelector('#play-handoff').textContent=state.mode==='screen'?'Same screen: hand the device to Reader B.':'Separate browsers: now play Reader B, joining by invitation.';
    pane.querySelector('#play-mode-explanation').textContent=state.mode==='screen'?'The public app lets you pass one device between readers.':'In this simulation, you play both sides of a browser invitation in one tab.';
    out.textContent='Step '+(phases.indexOf(state.phase)+1)+' of '+phases.length+': '+nextTitles[state.phase];
    if(state.phase==='outcome') {
      const both=state.votes.length===2&&state.votes.every(x=>x==='yes');
      pane.querySelector('#play-result-title').textContent=both?'You both said yes':'Not a match this round';
      pane.querySelector('#play-result-copy').textContent=both?'The Name of the Rose is your shared pick.':'In the app, a pass brings up the next book. Start over to try this sample again.';
    }
    if(focus){
      if(!reduced.matches&&active.animate)active.animate([{opacity:.55,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:225,easing:'ease-out'});
      active.querySelector('h3').focus({preventScroll:true});
    }
  }
  for(const btn of modeBtns)btn.addEventListener('click',()=>{state.mode=btn.dataset.playMode;state.phase='a';state.submitted=[];state.votes=[];render()});
  for(const [id,r] of Object.entries(readers)){
    const list=pane.querySelector('[data-books="'+id+'"]');
    for(const book of r.books){const li=document.createElement('li');li.textContent=book;list.append(li);}
  }
  pane.addEventListener('click',e=>{
    const btn=e.target.closest('button[data-act]');
    if(!btn||btn.closest('[hidden]'))return;
    const {act,value}=btn.dataset;
    if(act==='a'&&state.phase==='a'){state.submitted=['a'];state.phase='b';}
    else if(act==='b'&&state.phase==='b'&&state.submitted.includes('a')){state.submitted.push('b');state.phase='review';}
    else if(act==='start-vote'&&state.phase==='review'){state.phase='vote-a';}
    else if(act==='vote-a'&&state.phase==='vote-a'){state.votes=[value];state.phase='vote-b';}
    else if(act==='vote-b'&&state.phase==='vote-b'){state.votes.push(value);state.phase='outcome';}
    else if(act==='reset'){state.phase='a';state.votes=[];state.submitted=[];}
    else return;
    render(true);
  });
  render();
})();
