import React, { useEffect, useState } from "react";
import { discoveryApiRef, fetchApiRef, useApi } from "@backstage/core-plugin-api";
import { useReaderPath } from "./useResource";
type Run = {slot:string; name:string; digest:string; state:"Ready"|"Running"|"Passed"|"Failed"};
export function ConformaValidation({build}:{build:string}) {
  const reader=useReaderPath();
  const discovery=useApi(discoveryApiRef), client=useApi(fetchApiRef);
  const [runs,setRuns]=useState<Run[]>([]), [slot,select]=useState("released");
  const [log,setLog]=useState(""), [error,setError]=useState(""), [busy,setBusy]=useState(false);
  const path="/validations/"+encodeURIComponent(build);
  useEffect(()=>{
    let active=true, timer:ReturnType<typeof setTimeout>;
    async function update(){
      try {
        const root=await discovery.getBaseUrl("konflux-approvals");
        const res=await client.fetch(root+path);
        if(!res.ok) throw Error("Cannot read Conforma validation status.");
        const list:Run[]=await res.json();
        if(!active)return;
        setRuns(list);
        const selected=list.find(r=>r.slot===slot);
        if(selected && selected.state!=="Ready"){
          const proxy=await discovery.getBaseUrl("proxy");
          const response=await client.fetch(proxy+reader+"runs/"+encodeURIComponent(build)+"/validation-log/"+encodeURIComponent(selected.name));
          const data=await response.json();
          if(active)setLog(response.ok ? data.text : "Waiting for task logs…");
        }
      } catch(e){if(active)setError(String(e));}
      finally {if(active)timer=setTimeout(update,2000);}
    }
    update();
    return ()=>{active=false;clearTimeout(timer);};
  },[path,build,slot,client,discovery,reader]);
  async function start(){
    setBusy(true);setError("");
    try{
      const res=await client.fetch((await discovery.getBaseUrl("konflux-approvals"))+path+"/"+slot,{method:"POST"});
      const data=await res.json();
      if(!res.ok)throw Error(data.error);
      setRuns(data);
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  const current=runs.find(r=>r.slot===slot);
  if(!current)return error?<p role="alert">{error}</p>:null;
  const released=slot==="released";
  return <section aria-label="Conforma validation" style={{border:"1px solid #769b8266",borderInlineStart:"4px solid #237342",borderRadius:8,padding:"14px 18px"}}>
    <h3 style={{margin:0}}>Validate build provenance with Conforma</h3>
    <p>Does this image carry build evidence signed by the trusted Tekton Chains key?</p>
    <label>Candidate{" "}<select value={slot} onChange={e=>{select(e.target.value);setLog("");setError("");}}>
      <option value="released">Selected Dev build</option>
      <option value="comparison" disabled={runs[0]?.state!=="Passed"}>Earlier build</option>
    </select></label>
    <p>Policy <strong>Retail provenance v1</strong> · Image <code title={current.digest}>{current.digest.slice(0,19)}…</code></p>
    <p>{released?"Validate this Dev build before approving promotion to Preprod.":"Check an earlier image against the same policy and trusted key."}</p>
    <strong role="status">{current.state}</strong>{" "}
    {current.state==="Ready" && <button disabled={busy} onClick={start}>{released?"Validate for Preprod":"Validate earlier build"}</button>}
    {error && <p role="alert">{error}</p>}
    {current.state!=="Ready" && <><h4>Validation task log</h4><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{log || "Waiting for validation task…"}</pre></>}
  </section>;
}
