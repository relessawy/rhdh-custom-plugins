import React from "react";

const labels = {
  source: "Source commit signature",
  image: "Image signature",
  sbom: "SBOM vulnerability analysis",
  acsSignature: "ACS image signature verification",
  acs: "ACS scan and policy checks",
  conforma: "Conforma policy evaluation",
};

export type Review = {
  commit: string;
  digest: string;
  snapshot: string;
  blocked: string[];
  checks: Partial<Record<keyof typeof labels, {
    passed: boolean;
    summary: string;
    warning?: string;
    details?: string[];
    url?: string;
  }>>;
};

export function ReleaseReview({ report }: {report: Review}) {
  return <details open style={{border:"1px solid #b8c7bb", borderRadius:8, padding:"12px 16px", margin:"12px 0", overflowWrap:"anywhere"}}>
    <summary style={{fontWeight:700}}>Release evidence · {report.blocked.length ? "Approval blocked" : "Ready for review"}</summary>
    <p>Commit <code>{report.commit.slice(0,12)}</code><br/>Image <code>{report.digest}</code></p>
    {(Object.keys(labels) as Array<keyof typeof labels>).map(key => {
      const check = report.checks?.[key];
      const [status,color] = !check ? ["○ Not evaluated","#545454"] : !check.passed ? ["✕ Failed","#a32321"] : check.warning ? ["⚠ Attention","#815100"] : ["✓ Passed","#18623b"];
      return <div key={key} style={{borderTop:"1px solid #d4d9d5",padding:"10px 0"}}>
        <strong>{labels[key]}</strong> <span style={{color,background:"#fff",borderRadius:4,padding:"2px 6px",fontWeight:600}}>{status}</span>
        {check && <><div>{check.summary}</div>{check.warning && <div>{check.warning}</div>}
          {check.details?.length ? <details><summary>Evidence details</summary><ul>{check.details.map((item,i)=><li key={i}>{item}</li>)}</ul></details> : null}
          {check.url && /^https:\/\//.test(check.url) && <a href={check.url} target="_blank" rel="noreferrer">Open evidence</a>}</>}
      </div>;
    })}
    {report.blocked.length > 0 && <p>Approval requires a passing result for every required check.</p>}
  </details>;
}
