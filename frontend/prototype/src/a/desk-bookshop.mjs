// Original, local artwork. Abstract books explain the process, not model results.
export const bookBridgePaths='<path d="M6 31V11c10-3 18 1 18 8v21C20 33 13 30 6 31Z"/><path d="M42 31V11c-10-3-18 1-18 8v21c4-7 11-10 18-9Z"/><path d="M6 31c8-7 28-7 36 0M24 19v21"/>';
export const bookBridgeMark=`<svg class="brand-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${bookBridgePaths}</svg>`;
export const shopBrand=`${bookBridgeMark}<span class="brand-name">TasteBridge</span>`;

const spine=(x,y,w,h,color,index,side='shared')=>`<g transform="translate(${x} ${y})"><g class="weave-book weave-${side}" style="--book-order:${index}"><path d="m0 0 7-5h${w-1}v${h}l-7 5Z" fill="#fffef8" stroke="#cbd1c5"/><rect width="${w}" height="${h}" rx="2" fill="${color}"/><path d="M5 1v${h-2}" stroke="#fff" opacity=".2"/><path d="M${w-7} 0v${h}" stroke="#1f3532" opacity=".17"/><path d="M9 15h${Math.max(2,w-19)}M9 ${h-12}h${Math.max(2,w-19)}" stroke="#fffef8" opacity=".6" stroke-width="1.2"/></g></g>`;

export function convergenceArt(){
 const left=['#35576c','#658a9d','#466e87','#8ca7b4','#3e6078'];
 const right=['#72556d','#ac91a3','#82647c','#b7a1af','#765b74'];
 const shared=['#6e8b68','#315d4f','#91a080','#416c59','#799378'];
 return `<figure class="convergence-art shelf-signature"><svg viewBox="0 0 600 430" role="img" aria-labelledby="convergence-title convergence-desc"><title id="convergence-title">Two tastes, one shared read</title><desc id="convergence-desc">Five blue books for Reader 1 and five plum books for Reader 2 converge onto a shared green shelf shaped like a bridge. This is a process illustration, not a recommendation.</desc><defs><linearGradient id="bridge-edge" x2="0" y2="1"><stop stop-color="#426b58"/><stop offset="1" stop-color="#25483e"/></linearGradient><linearGradient id="bridge-pages" x2="0" y2="1"><stop stop-color="#fffef8"/><stop offset="1" stop-color="#e2e5d7"/></linearGradient></defs><g class="collection-labels" fill="#1f3532" font-family="sans-serif" font-size="13"><text x="144" y="46" text-anchor="middle">Reader 1</text><text x="454" y="46" text-anchor="middle">Reader 2</text></g><g class="source-collection">${left.map((c,i)=>spine(57+i*33,88+(i%2?9:0),29,73+(i%2? -9:0),c,i,'left')).join('')}${right.map((c,i)=>spine(367+i*33,88+(i%2?9:0),29,73+(i%2?-9:0),c,4-i,'right')).join('')}</g><g fill="none" stroke-linecap="round"><path d="M48 164h180" stroke="#7c99a8" stroke-width="4"/><path d="M358 164h180" stroke="#a38a9e" stroke-width="4"/><path class="collection-route" d="M137 176C137 240 238 194 273 264" stroke="#466e87"/><path class="collection-route" d="M449 176C449 240 353 194 318 264" stroke="#82647c"/><path class="weave-trace weave-trace-left" d="M137 176C137 240 238 194 273 264" stroke="#466e87" pathLength="1"/><path class="weave-trace weave-trace-right" d="M449 176C449 240 353 194 318 264" stroke="#82647c" pathLength="1"/></g><ellipse cx="300" cy="389" rx="188" ry="13" fill="#1f3532" opacity=".045"/><path d="M123 337 149 325h302l26 12-13 11H136Z" fill="#b6c5ad"/><path d="M136 337h328v47h-57c-2-40-52-47-107-47s-105 7-107 47h-57Z" fill="url(#bridge-edge)"/><path d="M137 341h326M148 373h36m232 0h36" stroke="#fffef8" opacity=".18"/><g class="shared-collection">${shared.map((c,i)=>spine(210+i*35,247-(i===2?13:0),31,90+(i===2?13:0),c,i,'shared')).join('')}</g><path d="M300 276v35m-12-24c6-2 10 1 12 5 2-4 6-7 12-5v19c-6-2-10 0-12 5-2-5-6-7-12-5Z" fill="none" stroke="#fffef8" stroke-width="1.3"/><g fill="#315d4f"><circle cx="295" cy="213" r="3"/><path d="m295 191 2 4 4 2-4 2-2 4-2-4-4-2 4-2Z"/></g></svg><figcaption><span>Two shelves. One next read.</span><button class="weave-replay" id="replay-weave" aria-label="Replay the two shelves coming together" title="Replay illustration"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 9a7 7 0 1 1 0 7M5 4v5h5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></figcaption></figure>`;
}

// These are the returned candidates, not an invented illustrative recommendation.
export function returnedShelfHTML(results,paintBook){
 if(!results.length)return '';
 return `<div class="returned-shelf" aria-hidden="true"><span class="returned-shelf-line"></span>${results.slice(0,5).map((result,i)=>`<span class="returned-book" style="--book-order:${i};--arrival-x:${i<2?-24:i>2?24:0}px">${paintBook(result.book,{compact:true})}</span>`).join('')}<span class="shelf-bridge-foot"></span></div>`;
}

// Only decorative artwork moves. CSS owns system/manual reduced-motion parity.
export function replayShelf(root,reduced=false){
 if(reduced||!root||typeof root.getAnimations!=='function')return false;
 const animations=root.getAnimations({subtree:true});
 for(const animation of animations){animation.cancel();animation.play();}
 return animations.length>0;
}

export function welcomeHTML({engaged=false,api=false,fixture=false}={}){
 if(engaged)return `<section class="working-intro"><div><h1 id="page-title" tabindex="-1">Make room for both tastes.</h1><p>Five favorites each. Take turns on this device.</p></div><button class="quiet" data-shop-action="how">How it works</button></section>`;
 return `<section class="shop-hero" aria-labelledby="page-title"><div class="hero-copy"><h1 id="page-title" tabindex="-1">Different tastes.<br>Find a book to share.</h1><p>Choose five favorites each. Explore five suggestions, with a reason for every reader.</p><div class="hero-actions"><button id="shop-start" class="primary">Choose your books <span aria-hidden="true">↗</span></button><button class="hero-how" data-shop-action="how">How it works <span aria-hidden="true">↓</span></button></div><p class="hero-footnote">Two readers, one device. ${fixture?'You’re exploring a 52-book sample model.':api?'Search the connected catalogue.':'An illustrative 23-book frontend demo.'}</p></div>${convergenceArt()}</section>`;
}
export function howItWorksHTML(){return `<details id="how-it-works" class="how-it-works"><summary>How TasteBridge works</summary><ol><li><span class="how-number">1</span><div><h2>Bring your favorites</h2><p>Take turns choosing five books each on this device. It’s fine to pick the same book.</p></div></li><li><span class="how-number">2</span><div><h2>Find common ground</h2><p>Compare five suggestions and the reference book for each reader. Model similarities aren’t promises of enjoyment.</p></div></li><li><span class="how-number">3</span><div><h2>Choose together</h2><p>Mark each reader’s interest, then confirm a shared choice. Anonymous feedback is a separate, optional action.</p></div></li></ol></details>`;}

export function startBookshopEffects({window:win=window,document:doc=document}={}){
 let scheduled=false;
 const update=()=>{scheduled=false;const max=Math.max(1,doc.documentElement.scrollHeight-win.innerHeight);doc.documentElement.classList.toggle('shop-scrolled',win.scrollY>12);doc.documentElement.style.setProperty('--reading-progress',String(Math.min(1,Math.max(0,win.scrollY/max))));};
 const onScroll=()=>{if(!scheduled){scheduled=true;win.requestAnimationFrame(update);}};
 win.addEventListener('scroll',onScroll,{passive:true});update();
 return ()=>win.removeEventListener('scroll',onScroll);
}
