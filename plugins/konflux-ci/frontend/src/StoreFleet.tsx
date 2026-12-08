import React, {useState} from 'react';
import {discoveryApiRef, fetchApiRef, useApi} from '@backstage/core-plugin-api';
import {useResource} from './useResource';

type Store = {id:string; status:string; detail:string; revision?:string};
type Report = {phase:string; run:string; plan:string; image:string; release:string; stores:Store[]; history:string[]; canDecide:boolean; decisions:string[]};
const actions:Record<string,[string,string]> = {
  'Awaiting pilot approval':['pilot','Approve Store 001 pilot'],
  'Awaiting rollout approval':['rollout','Approve rollout to Stores 002–004'],
  'Capacity correction required':['retry','Retry rollout'],
  'Ready to retry':['retry','Retry rollout'],
};
const ink='#143828', green='#176743';
export function StoreFleet() {
  const result=useResource<Report>('store-fleet',true,'konflux-approvals');
  const discovery=useApi(discoveryApiRef),fetcher=useApi(fetchApiRef);
  const [feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false);
  const r=result.data;
  if (!r) return <section>{result.error || 'Loading store rollout…'}</section>;
  const query=new URLSearchParams(window.location.search);
  const requestedRepair=query.has('repairRun') || query.has('repairPlan');
  const currentRepair=query.get('repairRun')===r.run && query.get('repairPlan')===r.plan && r.phase==='Capacity correction required';
  const sameRun=query.get('repairRun')===r.run && query.get('repairPlan')===r.plan;
  const action=currentRepair ? ['restore','Confirm capacity change'] : (!requestedRepair || sameRun) ? actions[r.phase] : undefined;
  const awaitingCorrection=action?.[0]==='retry' && r.phase!=='Ready to retry';
  async function decide() {
    if (!r || !action || busy) return;
    setBusy(true);
    try {
      const base=await discovery.getBaseUrl('konflux-approvals');
      const reply=await fetcher.fetch(base+'/store-fleet/'+r.run+'/'+r.plan+'/'+action[0],{method:'POST'});
      setFeedback(reply.ok?'Decision recorded.':'Decision could not be recorded. Refresh to review the current release.');
    } catch {setFeedback('Could not reach the rollout service.');} finally {setBusy(false);}
  }
  return <section aria-label="Store Rollout" style={{width:'100%',boxSizing:'border-box',color:ink,padding:'12px 16px'}}>
    <div style={{borderLeft:'5px solid '+green,padding:'3px 18px',marginBottom:18}}>
      <h2 style={{margin:'0 0 6px'}}>Store rollout</h2><strong>{r.phase}</strong>
      <p style={{margin:'8px 0'}}>Production ACR · <code style={{overflowWrap:'anywhere'}}>{r.image}</code></p>
      <small>Konflux release {r.release} · Deployment configuration <code>{r.plan.slice(0,12)}</code></small>
    </div>
    <table style={{borderCollapse:'collapse',width:'100%',textAlign:'left'}}>
      <thead style={{background:'#e7f2eb'}}><tr>{['Store and namespace','Wave','Status','Deployment evidence'].map(h=><th key={h} style={{padding:12}}>{h}</th>)}</tr></thead>
      <tbody>{r.stores.map(s=><tr key={s.id} style={{borderBottom:'1px solid #cad9cf'}}>
        <td style={{padding:12}}><strong>Store {s.id}</strong><br/><small>retail-store-{s.id}</small></td>
        <td>{s.id==='001'?'Pilot':s.id==='004'?'Batch 2':'Batch 1'}</td>
        <td style={{fontWeight:700,color:s.status==='Blocked'?'#a52b12':ink}}>{s.status}</td>
        <td style={{maxWidth:500,padding:'8px 12px'}}>{s.detail}{s.revision && <> · <code title={s.revision}>{s.revision.slice(0,7)}</code></>}</td>
      </tr>)}</tbody>
    </table>
    {requestedRepair&&<p role="status">{currentRepair
      ? 'Lightspeed recovery request · Confirm the approved 2 Gi capacity for Store 003. Store 004 remains held until Store 003 passes.'
      : sameRun ? 'The capacity change and rollout retry are recorded separately.' : 'This recovery request belongs to a different rollout.'}</p>}
    {action&&<div style={{marginTop:18}}><button disabled={awaitingCorrection||!r.canDecide||busy||r.decisions.includes(action[0])} onClick={decide} style={{background:green,color:'white',border:0,borderRadius:5,padding:'10px 18px',fontWeight:700}}>{action[1]}</button></div>}
    <div role="status">{feedback}</div><h3>Rollout history</h3>
    <ol>{r.history.slice().reverse().map((h,i)=><li key={i} style={{marginBottom:5}}>{h}</li>)}</ol>
  </section>;
}
