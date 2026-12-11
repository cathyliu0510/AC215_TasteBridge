import test from 'node:test';
import assert from 'node:assert/strict';
import {remoteAvailability} from '../src/a/desk-remote-availability.mjs';

test('remote entry checks store readiness on secure pages only',async()=>{
 let calls=0;
 const fetchImpl=async(url,options)=>{
  calls++;assert.equal(url,'/api/ready');
  assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');
  return Response.json({status:'ok',sessions:'postgresql'});
 };
 assert.equal(await remoteAvailability({secure:false,fetchImpl}),'insecure');
 assert.equal(calls,0);
 assert.equal(await remoteAvailability({secure:true,fetchImpl}),'ready');
 assert.equal(calls,1);
});

test('disabled, old, unavailable and unknown session services never advertise remote entry',async()=>{
 const status=async fetchImpl=>remoteAvailability({secure:true,fetchImpl});
 assert.equal(await status(async()=>Response.json({status:'ok',sessions:'disabled'})),'disabled');
 assert.equal(await status(async()=>Response.json({}, {status:404})),'disabled');
 assert.equal(await status(async()=>Response.json({}, {status:503})),'unavailable');
 assert.equal(await status(async()=>Response.json({status:'ok',sessions:'unknown'})),'unavailable');
 assert.equal(await status(async()=>{throw Error('offline');}),'unavailable');
 assert.equal(await status(async()=>Response.json({status:'ok',sessions:'sqlite'})),'ready');
});
