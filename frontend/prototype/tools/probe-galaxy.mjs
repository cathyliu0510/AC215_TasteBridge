// Read-only render/input proof against the reviewed local 5,000-book export.
// Runs outside unit tests: node tools/probe-galaxy.mjs http://127.0.0.1:19560/api
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {TasteBridgeClient,makeRecommendationRequest,mapRecommendationResponse} from '../src/api/client.mjs';
import {connectedExample} from '../src/a/desk-api.mjs';
import {galaxyEvidencePath,galaxyHomeFrame,galaxyLayout} from '../src/a/desk-galaxy.mjs';

const base=new URL(process.argv[2]||'http://127.0.0.1:19560/api');
assert.equal(base.protocol,'http:');
assert.equal(base.hostname,'127.0.0.1','Use the isolated loopback preview.');
assert(!base.username&&!base.password&&!base.search&&!base.hash);
const client=new TasteBridgeClient({baseUrl:base.href}),health=await client.health();
assert.equal(health.numBooks,5000,'This proof is for the reviewed Goodreads export.');
const pair=connectedExample(health);
assert(pair&&pair.a.length===5&&pair.b.length===5,'No reviewed pair for the supplied export.');
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Cross-environment DOM comparison, even when Web Crypto is unavailable.
const browserProof=value=>{
 let a=0x811c9dc5,b=0x9e3779b9;
 for(const c of JSON.stringify(value)){const k=c.codePointAt(0);a=Math.imul(a^k,0x01000193);b=Math.imul(b^k,0x85ebca77);}
 return [a>>>0,b>>>0].map(n=>n.toString(16).padStart(8,'0')).join('');
};
const reports=[];
for(const mode of ['least-misery','average']){
 const input=makeRecommendationRequest(pair.a,pair.b,mode);
 const res=await fetch(base.href.replace(/\/$/,'')+'/recommend',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(7000)});
 assert.equal(res.status,200);
 const raw=await res.json();
 const snapshot=structuredClone(raw);
 const view=mapRecommendationResponse(raw,input);
 assert.equal(view.modelVersion,health.modelVersion);
 assert.equal(view.artifactFingerprint,health.artifactFingerprint);
 assert.equal(view.results.length,5);
 const rawPoints=[...raw.galaxy.reader_a,...raw.galaxy.reader_b,...raw.galaxy.bridges];
 assert.equal(rawPoints.length,15);
 const normalized=[...view.galaxy.a,...view.galaxy.b,...view.galaxy.bridges];
 assert.deepEqual(normalized.map(point=>[point.id,point.x,point.y]),rawPoints.map(point=>[point.book_id,point.x,point.y]));
 assert.deepEqual(view.results.map(result=>result.book.id),raw.recommendations.map(row=>row.book.book_id));
 const {positions}=galaxyLayout(pair.a,pair.b,view.results,view.galaxy);
 const minX=Math.min(-1,...rawPoints.map(p=>p.x)),maxX=Math.max(1,...rawPoints.map(p=>p.x));
 const minY=Math.min(-1,...rawPoints.map(p=>p.y)),maxY=Math.max(1,...rawPoints.map(p=>p.y));
 for(const p of rawPoints){
  assert.deepEqual(positions.get(p.book_id),{x:85+590*((p.x-minX)/(maxX-minX)),y:70+255*((p.y-minY)/(maxY-minY))});
 }
 const paths=view.results.flatMap((result,index)=>['a','b'].map(reader=>{
  const record=raw.recommendations[index],reason=record.reasons['reader_'+reader],actual=result.reasons[reader];
  assert.equal(actual.seedId,reason.seed_id);
  assert.equal(actual.seedTitle,reason.seed_title);
  assert.deepEqual(actual.tags,reason.shared_shelves);
  assert(pair[reader].includes(actual.seedId));
  const from=positions.get(actual.seedId),to=positions.get(result.book.id),path=galaxyEvidencePath(from,to,reader);
  assert(path.startsWith(`M${from.x},${from.y} `));
  assert(path.endsWith(`${to.x},${to.y}`));
  return [result.book.id,reader,actual.seedId,path];
 }));
 const nodes=[...positions].map(([id,{x,y}])=>[id,x,y]).sort((a,b)=>a[0].localeCompare(b[0]));
 assert.deepEqual(raw,snapshot);
 reports.push({mode,title:view.results[0].book.title,pointCount:nodes.length,paths:paths.length,homeZoom:galaxyHomeFrame(positions).zoom,
  geometryHash:sha({nodes,paths}),browserProof:browserProof({nodes,paths})});
}
console.log(JSON.stringify({numBooks:health.numBooks,model:health.modelVersion,reports},null,2));
