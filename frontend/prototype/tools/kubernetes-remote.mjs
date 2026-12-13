// Destructive operations are confined to one owned namespace on a loopback kind API.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';

export function kubernetesReview(){
 const config=process.env.KUBE_TEST_CONFIG,context=process.env.KUBE_TEST_CONTEXT;
 if(!config||!context)return null;
 assert(context.startsWith('kind-'),'Only an explicitly local kind context is supported');
 const namespace='tb-remote-review',base=['--kubeconfig',resolve(config),'--context',context];
 const evidence={namespace,context};
 async function run(args,input){
  return await new Promise((resolve,reject)=>{
   const child=spawn('kubectl',[...base,...args],{stdio:['pipe','pipe','pipe']});let stdout='',stderr='';
   child.stdout.on('data',part=>stdout+=part);child.stderr.on('data',part=>stderr+=part);
   child.on('error',reject);child.on('exit',code=>code===0?resolve(stdout):reject(Error(`kubectl ${args.slice(0,3).join(' ')} failed: ${stderr}`)));child.stdin.end(input||'');
  });
 }
 const ns=args=>['-n',namespace,...args];
 async function validate(){
  const config=JSON.parse(await run(['config','view','--minify','-o','json']));
  assert(['localhost','127.0.0.1','::1'].includes(new URL(config.clusters[0].cluster.server).hostname));
  const data=JSON.parse(await run(['get','namespace',namespace,'-o','json']));
  assert.equal(data.metadata.labels['tastebridge-review-owner'],'tastebridge-remote-review','Refuse an unowned namespace');
 }
 async function pods(){return JSON.parse(await run(ns(['get','pods','-o','json']))).items.filter(p=>!p.metadata.deletionTimestamp);}
 async function crossRead(owner,invite){
  await validate();const all=(await pods()).filter(p=>p.metadata.labels['app.kubernetes.io/name']==='backend');assert.equal(all.length,2);
  const code="import sys,json,urllib.request; v=json.load(sys.stdin); req=urllib.request.Request('http://127.0.0.1:9000/sessions/current',data=b'{\"kind\":\"join\"}',headers={'Content-Type':'application/json','Authorization':'Bearer '+v['token']}); s=json.load(urllib.request.urlopen(req)); print(json.dumps({'role':s['role'],'count':len(s['picks']),'friendCount':s['friend']['count'],'ready':s['ready']}))";
  const seen=[];
  for(const [index,token] of [owner,invite].entries()){
   const response=JSON.parse(await run(ns(['exec','-i',all[index].metadata.name,'--','python','-c',code]),JSON.stringify({token})));
   assert.equal(response.role,index);seen.push({pod:all[index].metadata.name,...response});
  }
  evidence.crossReplica=seen;return seen;
 }
 async function restart(){
  await validate();const before=await pods();const database=before.find(p=>p.metadata.name==='sessions-db-0');assert(database);
  const pvcBefore=JSON.parse(await run(ns(['get','pvc','data-sessions-db-0','-o','json'])));
  const backend=before.find(p=>p.metadata.labels['app.kubernetes.io/name']==='backend');assert(backend);

  const probeCode="import json,urllib.request,urllib.error; out={};\nfor path in ('/health','/ready'):\n try: out[path]=urllib.request.urlopen('http://127.0.0.1:9000'+path,timeout=10).status\n except urllib.error.HTTPError as e: out[path]=e.code\nprint(json.dumps(out))";
  try{
   await run(ns(['scale','statefulset/sessions-db','--replicas=0']));
   await run(ns(['wait','--for=delete','pod/sessions-db-0','--timeout=90s']));
   evidence.databaseOutageProbes=JSON.parse(await run(ns(['exec',backend.metadata.name,'--','python','-c',probeCode])));
   assert.equal(evidence.databaseOutageProbes['/health'],200);assert.equal(evidence.databaseOutageProbes['/ready'],503);
  }finally{
   await run(ns(['scale','statefulset/sessions-db','--replicas=1']));
   await run(ns(['rollout','status','statefulset/sessions-db','--timeout=180s']));
  }
  await run(ns(['rollout','restart','deployment/backend']));await run(ns(['rollout','status','deployment/backend','--timeout=240s']));
  const after=await pods(),pvcAfter=JSON.parse(await run(ns(['get','pvc','data-sessions-db-0','-o','json'])));
  assert.equal(pvcAfter.metadata.uid,pvcBefore.metadata.uid);assert.equal(pvcAfter.status.phase,'Bound');
  assert.notEqual(after.find(p=>p.metadata.name==='sessions-db-0').metadata.uid,database.metadata.uid);
  const priorIds=before.filter(p=>p.metadata.labels['app.kubernetes.io/name']==='backend').map(p=>p.metadata.uid);
  assert(after.filter(p=>p.metadata.labels['app.kubernetes.io/name']==='backend').every(p=>!priorIds.includes(p.metadata.uid)));
  evidence.persistentVolume={name:pvcAfter.metadata.name,uid:pvcAfter.metadata.uid,phase:pvcAfter.status.phase};evidence.databasePodReplaced=true;evidence.bothBackendPodsReplaced=true;
 }
 async function finish(owner,invite){
  await crossRead(owner,invite);const all=await pods();evidence.backendPods=[];const expectedSource=createHash('sha256').update(await readFile(new URL('../../../src/backend/app/sessions.py',import.meta.url))).digest('hex');
  for(const pod of all.filter(p=>p.metadata.labels['app.kubernetes.io/name']==='backend')){
   const source=(await run(ns(['exec',pod.metadata.name,'--','python','-c',"import hashlib,app.sessions; print(hashlib.sha256(open(app.sessions.__file__,'rb').read()).hexdigest())"]))).trim();assert.equal(source,expectedSource,'Each Kubernetes pod must run current session code');
   const logs=await run(ns(['logs',pod.metadata.name,'--tail=500']));
   const count=logs.split('\n').filter(line=>/ (GET|POST) \/sessions/.test(line)).length;assert(count>0);
   evidence.backendPods.push({name:pod.metadata.name,uid:pod.metadata.uid,image:pod.status.containerStatuses[0].imageID,sessionRequests:count,sessionSourceSha256:source});
  }
  return evidence;
 }
 return {validate,crossRead,restart,finish};
}
