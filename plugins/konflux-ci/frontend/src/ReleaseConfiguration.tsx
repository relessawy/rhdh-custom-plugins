import React, {useState} from "react";
import {Link} from "react-router-dom";
import {useEntity} from "@backstage/plugin-catalog-react";
import {useResource} from "./useResource";

type Stage = "preprod" | "production";
type Configuration = {
  namespace: string; target: string; matched: boolean;
  plan: {name: string; application: string; target?: string; automatic: boolean} | null;
  admission: {name: string; origin: string; policy: string; pipeline?: string; blocked: boolean} | null;
};
function Field({label,value}:{label:string;value:string}) {
  return <div style={{marginBottom:12}}><dt style={{opacity:.75,fontSize:13}}>{label}</dt>
    <dd style={{margin:"3px 0",overflowWrap:"anywhere",fontWeight:600}}>{value}</dd></div>;
}
export function ReleaseConfiguration() {
  const [stage,setStage]=useState<Stage>("preprod");
  const {entity}=useEntity();
  const {data,error}=useResource<Configuration>("release-configuration/"+stage,true);
  const card:React.CSSProperties={border:"1px solid #9baca4",borderRadius:12,padding:"16px 22px",minWidth:0};
  const policyPath="/catalog/"+encodeURIComponent(entity.metadata.namespace||"default")+"/component/"+encodeURIComponent(entity.metadata.name)+"/conforma-policy";
  return <section aria-label="Release configuration" style={{maxWidth:1050,margin:"0 auto",padding:"8px 12px"}}>
    <header><h2>Release configuration</h2><p>The application team selects a target. Platform administrators manage which applications and policies that target accepts.</p></header>
    <div role="group" aria-label="Release target">{(["preprod","production"] as const).map(s=><button key={s} type="button"
      aria-pressed={stage===s} onClick={()=>setStage(s)} style={{padding:"8px 18px",border:"1px solid #668578",borderRadius:6,marginRight:8,cursor:"pointer",background:stage===s?"#145735":"transparent",color:stage===s?"white":"inherit"}}>{s==="preprod"?"Preprod":"Production"}</button>)}</div>
    {error?<p role="alert">Could not read release configuration. {error}</p>:!data?<p role="status">Loading release configuration…</p>:<>
      <p role="status"><strong>{data.matched?"✓ Matched":data.plan&&data.admission?"Awaiting match":"Configuration incomplete"}</strong>{data.matched?" · Konflux linked this plan to the target admission.":""}</p>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(290px,100%),1fr))",gap:16}}>
        <article style={card}><small>Application team</small><h3>ReleasePlan</h3>{data.plan?<dl>
          <Field label="Plan" value={data.plan.name}/><Field label="Development namespace" value={data.namespace}/>
          <Field label="Application" value={data.plan.application}/><Field label="Requested target" value={data.plan.target||"Tenant release"}/>
          <Field label="Automatic release" value={data.plan.automatic?"Enabled":"Disabled"}/></dl>:<p>No plan configured for this target.</p>}</article>
        <article style={card}><small>Platform administration</small><h3>ReleasePlanAdmission</h3>{data.admission?<dl>
          <Field label="Admission" value={data.admission.name}/><Field label="Managed namespace" value={data.target}/>
          <Field label="Accepted origin" value={data.admission.origin}/><Field label="Release policy" value={data.admission.policy}/>
          <Field label="Managed pipeline" value={data.admission.pipeline||"No delivery pipeline configured"}/>
          {data.admission.blocked&&<Field label="Release execution" value="Blocked by administrator"/>}</dl>:<p>No matching admission available in this target.</p>}</article>
      </div>{entity.metadata.annotations?.["konflux-ci.dev/show-policy"]==="true"&&<p><Link to={policyPath}>View Conforma policy →</Link></p>}
    </>}
  </section>;
}
