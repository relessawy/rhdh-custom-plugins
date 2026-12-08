import React, {useState} from "react";
import {useSearchParams} from "react-router-dom";
import {AcsDetails, AcsTables, EvidenceTable, SigningDetails, SigningTable} from "./EvidenceTables";
import {TpaReport} from "./TpaReport";
import {useReaderPath, useResource} from "./useResource";

type Kind = "tpa" | "signing" | "acs" | "acr" | "xray";
type Build = {name:string; digest:string|null; commit:string};
type Report = {fields:Record<string,string|number>; details:unknown};
const titles = {tpa:"Trusted Profile Analyzer", signing:"Image signing and transparency", acs:"Advanced Cluster Security", acr:"Azure Container Registry", xray:"JFrog Xray dependency policy"};
function EvidenceView({kind}:{kind:Kind}) {
  const {data:builds,error}=useResource<Build[]>("runs",true);
  const [expanded,setExpanded]=useState(false);
  const key=useReaderPath()+"selectedBuild";
  const [q,setQ]=useSearchParams();
  const [remembered]=useState(()=>{try{return sessionStorage.getItem(key)}catch{return null}});
  const requested=q.get("build");
  const build=requested?builds?.find(b=>b.name===requested):builds?.find(b=>b.name===remembered)||builds?.[0];
  const report=useResource<Report>(build?.digest && kind!=="tpa"?"runs/"+encodeURIComponent(build.name)+"/"+kind:"",true);
  return <section style={{maxWidth:1000,margin:"0 auto",padding:"12px 24px"}}>
        <style>{".evidence-table{margin:18px 0;overflow:auto;max-height:420px;border:1px solid #82998966;border-radius:8px}.evidence-table table{border-collapse:separate;border-spacing:0;width:100%;text-align:left}.evidence-table caption{text-align:left;font-size:1.12rem;font-weight:600;padding:12px}.evidence-table th{background:#194e34;color:white;position:sticky;top:0}.evidence-table th,.evidence-table td{padding:8px 12px}.evidence-table td{border-bottom:1px solid #82998944;overflow-wrap:anywhere;vertical-align:top}.evidence-table pre{white-space:pre-wrap}"}</style>
    <h2>{titles[kind]}</h2>
    {builds?.length ? <label>Build <select value={build?.name||""} onChange={e=>{setQ({build:e.target.value});try{sessionStorage.setItem(key,e.target.value)}catch{}}}>
      {!build&&<option value="">Select a build</option>}{builds.map(b=><option key={b.name}>{b.name}</option>)}</select></label>:<p role="status">{error|| (builds?"No recording builds available.":"Loading builds…")}</p>}
    {build && <><p>Commit <code>{build.commit}</code></p>{build.digest ? <>
      {kind==="tpa"?<TpaReport run={build.name} digest={build.digest}/>:<>
      <p>Image <code style={{overflowWrap:"anywhere"}}>{build.digest}</code></p>
      {report.data?<>
        <EvidenceTable title={kind==="signing"?"Signature verification":kind==="acr"?"Registry manifest":"Scan overview"} columns={["Field","Value"]} rows={Object.entries(report.data.fields)}/>
        {kind==="acr"||kind==="xray"?<StoreDetails details={report.data.details as StoreReport}/>:kind==="signing"?<SigningTable details={report.data.details as SigningDetails}/>:<AcsTables details={report.data.details as AcsDetails}/>}
        <details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>View original JSON</summary>{expanded&&<pre style={{overflow:"auto",maxHeight:480}}>{JSON.stringify(report.data.details,null,2)}</pre>}</details></>:<p role="status">{report.error||"Loading report…"}</p>}</>}
    </>:<p>This build has yet to publish its image digest.</p>}</>}
  </section>;
}
export const TpaEvidence=()=> <EvidenceView kind="tpa"/>;
export const ImageSigning=()=> <EvidenceView kind="signing"/>;
export const AcsEvidence=()=> <EvidenceView kind="acs"/>;

type StoreReport = {url:string; rows?:string[][]};
function StoreDetails({details}:{details:StoreReport}) {
  return <>
    {details.rows && details.rows.length>0 && <EvidenceTable title="Dependency scan results" columns={["Component","Scan ID","Status","Policy violations"]} rows={details.rows}/>}
    {/^https:\/\/(github\.com|portal\.azure\.com)\//.test(details.url) && <a href={details.url} target="_blank" rel="noreferrer">Open in {details.url.startsWith("https://github.com/")?"GitHub Actions":"Azure"}</a>}
  </>;
}
export const AcrRegistry=()=> <EvidenceView kind="acr"/>;
export const XrayEvidence=()=> <EvidenceView kind="xray"/>;
