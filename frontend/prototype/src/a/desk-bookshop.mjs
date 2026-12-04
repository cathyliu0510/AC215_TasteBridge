import {DEMO,byId} from './shared/engine.mjs';
import {bookTile,escape} from './shared/ui.mjs';

// Original, local artwork. Abstract books explain the process, not model results.
export const bookBridgePaths='<path d="M6 31V11c10-3 18 1 18 8v21C20 33 13 30 6 31Z"/><path d="M42 31V11c-10-3-18 1-18 8v21c4-7 11-10 18-9Z"/><path d="M6 31c8-7 28-7 36 0M24 19v21"/>';
export const bookBridgeMark=`<svg class="brand-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${bookBridgePaths}</svg>`;
export const shopBrand=`${bookBridgeMark}<span class="brand-name">TasteBridge</span>`;

export function convergenceArt(){
 return `<figure class="convergence-art taste-flow" role="img" aria-labelledby="convergence-title convergence-desc"><figcaption class="sr-only"><span id="convergence-title">Reader 1 plus Reader 2 leads to a shared shortlist</span><span id="convergence-desc">Each reader chooses five favorites. The shared shortlist has five suggestions, with a reason for each reader. This is a process illustration, not a recommendation.</span></figcaption><div class="flow-diagram" aria-hidden="true"><div class="flow-inputs"><div class="flow-reader reader-a">${bookBridgeMark}<div><strong>Reader 1</strong><span>5 favorites</span></div></div><span class="flow-plus">+</span><div class="flow-reader reader-b">${bookBridgeMark}<div><strong>Reader 2</strong><span>5 favorites</span></div></div></div><svg class="flow-connector" viewBox="0 0 400 32" fill="none"><path d="M92 0v8c0 5 4 8 9 8h91" stroke="#466e87"/><path d="M308 0v8c0 5-4 8-9 8h-91" stroke="#82647c"/><path d="M192 16h16m-8 0v14m-4-4 4 4 4-4" stroke="#315d4f" stroke-linecap="round" stroke-linejoin="round"/></svg><div class="flow-shortlist"><div class="flow-output-title">${bookBridgeMark}<strong>Shared shortlist</strong></div><p>5 suggestions.<br>A reason for each reader.</p></div></div></figure>`;
}

// These are the returned candidates, not an invented illustrative recommendation.
export function returnedShelfHTML(results,paintBook){
 if(!results.length)return '';
 return `<div class="returned-shelf" aria-hidden="true"><span class="returned-shelf-line"></span>${results.slice(0,5).map((result,i)=>`<span class="returned-book" style="--book-order:${i};--arrival-x:${i<2?-24:i>2?24:0}px">${paintBook(result.book,{compact:true})}</span>`).join('')}<span class="shelf-bridge-foot"></span></div>`;
}

function exampleShelvesHTML(){
 const shelves=[['a','Fantasy'],['b','Mystery']];
 return `<figure class="example-spread"><figcaption>From the example shelves</figcaption><div class="example-jackets">${shelves.map(([reader,genre],i)=>{
  const book=byId(DEMO[reader][0]);
  return `<div class="example-favorite reader-${reader}"><span class="jacket-art" aria-hidden="true">${bookTile(book,{compact:true})}</span><span class="example-reader">Reader ${i+1} · ${genre}</span><strong>${escape(book.title)}</strong></div>`;
 }).join('')}</div></figure>`;
}

export function welcomeHTML({engaged=false,api=false,fixture=false,showcase=false,loadingExample=false,exampleFailed=false,connecting=false,disconnected=false}={}){
 if(engaged)return `<section class="working-intro"><div><h1 id="page-title" tabindex="-1">Make room for both tastes.</h1><p>Five favorites each. Take turns on this device.</p></div><button class="quiet" data-shop-action="how">How it works</button></section>`;
 if(!api&&!showcase&&!connecting&&!disconnected)return `<section class="shop-hero sample-entry" aria-labelledby="page-title"><div class="hero-copy"><p class="sample-edition">Offline sample · 23 books</p><h1 id="page-title" tabindex="-1">Different tastes.<br>Find a book to share.</h1><p>See where a fantasy shelf meets a mystery shelf, or take turns picking five favorites each.</p><div class="hero-actions"><button id="offline-example" class="primary">Try the example pair</button><button id="shop-start" class="secondary">Choose your own books</button></div></div>${exampleShelvesHTML()}</section>`;
 let context='Two readers, one device. An illustrative 23-book frontend demo.';
 if(api) context='Two readers, one device. Search the connected catalogue.';
 if(fixture) context='Two readers, one device. You’re exploring a 52-book sample model.';
 if(connecting) context='Connecting to the book catalogue…';
 if(disconnected) context='The book catalogue is unavailable. Use Retry connection below.';
 if(showcase){
  context='Five Christie mysteries for one reader. Five Tolkien adventures for the other. Find their shared reads in the 5,000-book Goodreads catalogue.';
  if(loadingExample) context='Loading both example shelves…';
  if(exampleFailed) context='The example shelves could not be loaded. Try again or choose your own books.';
 }
 return `<section class="shop-hero" aria-labelledby="page-title"><div class="hero-copy"><h1 id="page-title" tabindex="-1">Different tastes.<br>Find a book to share.</h1><p>Choose five favorites each. Explore five suggestions, with a reason for every reader.</p><div class="hero-actions"><button id="shop-start" class="primary">Choose your books <span aria-hidden="true">↗</span></button>${showcase?'<button id="showcase-pair" class="secondary" aria-describedby="example-context">Try Christie + Tolkien</button>':'<button class="hero-how" data-shop-action="how">How it works <span aria-hidden="true">↓</span></button>'}</div><p class="hero-footnote" id="example-context" role="status">${context}</p></div>${convergenceArt()}</section>`;
}
export function howItWorksHTML(){return `<details id="how-it-works" class="how-it-works"><summary>How TasteBridge works</summary><ol><li><span class="how-number">1</span><div><h2>Bring your favorites</h2><p>Take turns choosing five books each on this device. It’s fine to pick the same book.</p></div></li><li><span class="how-number">2</span><div><h2>Find common ground</h2><p>Compare five suggestions and the reference book for each reader. Model similarities aren’t promises of enjoyment.</p></div></li><li><span class="how-number">3</span><div><h2>Choose together</h2><p>Mark each reader’s interest, then confirm a shared choice. Anonymous feedback is a separate, optional action.</p></div></li></ol></details>`;}

export function startBookshopEffects({window:win=window,document:doc=document}={}){
 let scheduled=false;
 const update=()=>{scheduled=false;const max=Math.max(1,doc.documentElement.scrollHeight-win.innerHeight);doc.documentElement.classList.toggle('shop-scrolled',win.scrollY>12);doc.documentElement.style.setProperty('--reading-progress',String(Math.min(1,Math.max(0,win.scrollY/max))));};
 const onScroll=()=>{if(!scheduled){scheduled=true;win.requestAnimationFrame(update);}};
 win.addEventListener('scroll',onScroll,{passive:true});update();
 return ()=>win.removeEventListener('scroll',onScroll);
}
