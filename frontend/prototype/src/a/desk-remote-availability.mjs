// Remote desks are offered only on HTTPS (or localhost) with a connected store.
// Older backends have no /ready route; their one-device flow keeps working.
export const remoteAvailability=async({secure=globalThis.isSecureContext,fetchImpl=globalThis.fetch}={})=>{
 if(!secure)return 'insecure';
 try{
  const response=await fetchImpl.call(globalThis,'/api/ready',{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(2500)});
  if(response.status===404)return 'disabled';
  if(!response.ok)return 'unavailable';
  const data=await response.json();
  if(data?.status!=='ok')return 'unavailable';
  if(data.sessions==='disabled')return 'disabled';
  return ['postgresql','sqlite'].includes(data.sessions)?'ready':'unavailable';
 }catch{return 'unavailable';}
};
