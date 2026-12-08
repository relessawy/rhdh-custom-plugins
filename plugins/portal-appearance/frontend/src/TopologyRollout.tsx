import React,{useEffect,useState} from 'react';
import { useEntity } from '@backstage/plugin-catalog-react';
import { discoveryApiRef,fetchApiRef,useApi } from '@backstage/core-plugin-api';
import { describeRollout,ResourceGroup } from './rollout';

type Result = ReturnType<typeof describeRollout>;
function ImageRef({image}:{image:string}) {
  const digest=image.match(/@sha256:([a-f0-9]{64})$/);
  return <code title={image}>{digest ? 'sha256:'+digest[1].slice(0,12)+'…' : image}</code>;
}
export function TopologyRollout() {
  const {entity}=useEntity();
  const discovery=useApi(discoveryApiRef),client=useApi(fetchApiRef);
  const annotations=entity.metadata.annotations;
  const name=annotations?.['backstage.io/kubernetes-id'];
  const ns=annotations?.['backstage.io/kubernetes-namespace'];
  const [state,setState]=useState<{key:string;data?:Result;message?:string}>();
  const key=JSON.stringify([entity.metadata.name,ns,name]);
  useEffect(()=>{
    if (!name||!ns) return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const base=await discovery.getBaseUrl('kubernetes');
        const response=await client.fetch(base+'/services/'+encodeURIComponent(entity.metadata.name),{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entity,auth:{}}),signal:controller.signal
        });
        if(!response.ok) throw Error();
        const body=await response.json() as {items:{resources:ResourceGroup[];errors?:unknown[]}[]};
        const matches=body.items.map(c=>describeRollout(c.resources,ns!,name!)).filter(Boolean);
        if(!controller.signal.aborted) setState({key,data:matches.length===1 ? matches[0] : undefined,
          message:matches.length>1?'Multiple clusters match this workload.': 'Rollout history unavailable.'});
      } catch {
        if(!controller.signal.aborted) setState({key,message:'Unable to refresh rollout history.'});
      } finally {
        if(!controller.signal.aborted) timer=setTimeout(refresh,10000);
      }
    }
    refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[key,entity,client,discovery,name,ns]);
  if(!name||!ns)return null;
  const data=state?.key===key ? state.data : undefined;
  return <section aria-label="Deployment rollout" style={{border:'1px solid #aaa',borderRadius:8,padding:'12px 16px',marginBottom:12}}>
    <strong>Deployment rollout</strong> · {ns}
    {data ? <><div style={{display:'flex',gap:16,alignItems:'center',flexWrap:'wrap',margin:'8px 0'}}>
      {data.previous && <><div>Previous revision {data.previous.revision}<br/>{data.previous.images.map(i=><div key={i}><ImageRef image={i}/></div>)}</div><span aria-hidden="true">→</span></>}
      <div><b>Current revision {data.current.revision}</b><br/>{data.current.images.map(i=><div key={i}><ImageRef image={i}/></div>)}</div></div>
      {data.current.pods.length ? data.current.pods.map(p=><div key={p.name}><b>{p.ready?'Ready':'Starting'}</b> · <code>{p.name}</code> · Created {new Date(p.created).toLocaleString()}</div>) : <div>Waiting for the new pod</div>}
    </> : <div>{state?.key===key ? state.message : 'Loading rollout history…'}</div>}
  </section>;
}
