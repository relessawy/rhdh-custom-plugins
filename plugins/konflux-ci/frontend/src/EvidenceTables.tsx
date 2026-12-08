import React, {ReactNode} from "react";

export type SigningDetails = {
  rekorEntry: {verification?: {inclusionProof?: {
    logIndex: number; treeSize: number; rootHash: string; hashes: string[]; checkpoint: string;
  }}};
};
type Finding = {cve:string; severity?:string; fixedBy?:string};
type Alert = {policy?:{name?:string}; violations?:{message?:string}[]};
export type AcsDetails = {
  scan:{scan:{components:{name:string;version:string;vulns?:Finding[]}[]}};
  buildPolicies:{alerts:Alert[]};
  deploymentPolicies:{runs:{name:string;alerts:Alert[]}[]};
};

export function EvidenceTable({title,columns,rows}:{title:string;columns:string[];rows:ReactNode[][]}) {
  return <div className="evidence-table"><table>
    <caption>{title}</caption>
    <thead><tr>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
    <tbody>{rows.map((cells,i)=><tr key={i}>{cells.map((value,j)=><td key={j}>{value}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function SigningTable({details}:{details:SigningDetails}) {
  const proof=details.rekorEntry.verification?.inclusionProof;
  if (!proof) return <p>No inclusion proof was returned for this entry.</p>;
  return <EvidenceTable title="Rekor inclusion proof" columns={["Proof field","Recorded value"]} rows={[
    ["Log index",proof.logIndex],["Tree size at inclusion",proof.treeSize],
    ["Merkle root",<code>{proof.rootHash}</code>],
    ["Sibling hashes",proof.hashes.length ? proof.hashes.map(h=><div key={h}><code>{h}</code></div>) :
      proof.treeSize===1?"None required for a single-entry tree":"None supplied"],
    ["Signed checkpoint",<details><summary>View checkpoint</summary><pre>{proof.checkpoint}</pre></details>],
  ]}/>;
}

const levels = ["CRITICAL","IMPORTANT","HIGH","MODERATE","MEDIUM","LOW","NEGLIGIBLE","UNKNOWN"];
export function AcsTables({details}:{details:AcsDetails}) {
  const findings=details.scan.scan.components.flatMap(c=>(c.vulns||[]).map(v=>({
    id:v.cve, pkg:c.name, version:c.version, fix:v.fixedBy||"",
    level:(v.severity||"UNKNOWN").replace(/_VULNERABILITY_SEVERITY$/,""),
  })));
  findings.sort((a,b)=>Number(Boolean(b.fix))-Number(Boolean(a.fix))||
    levels.indexOf(a.level)-levels.indexOf(b.level)||a.id.localeCompare(b.id)||a.pkg.localeCompare(b.pkg));
  const checks=[{scope:"Build",alerts:details.buildPolicies.alerts},
    ...details.deploymentPolicies.runs.map(run=>({scope:"Deployment · "+run.name,alerts:run.alerts}))];
  return <>
    <EvidenceTable title="Policy checks" columns={["Scope","Alerts","Result"]} rows={checks.map(c=>[
      c.scope,c.alerts.length,c.alerts.length?c.alerts.map((a,i)=><div key={i}>{a.policy?.name||"Policy alert"} {(a.violations||[]).map(v=>v.message).join(" · ")}</div>):"No alerts",
    ])}/>
    {findings.length ? <EvidenceTable title="Vulnerability findings by package" columns={["CVE","Severity","Package","Installed version","Fixed in"]}
      rows={findings.map(f=>[f.id,f.level.toLowerCase(),f.pkg,f.version,f.fix||"—"])}/> : <p>No package findings in this scan.</p>}
  </>;
}
