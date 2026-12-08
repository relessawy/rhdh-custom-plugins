import React from "react";
import { EvidenceTable } from "./EvidenceTables";
import { Download } from "./KonfluxCI";
import { useResource } from "./useResource";

type Provider = {
  status?: { ok: boolean; message?: string; code?: number };
  sources?: Record<string, {summary?: Record<string, number>}>;
};
type LicenseAnalysis = {
  status?: { name?: string };
  packages?: Record<string, {concluded?: {expression?: string; category?: string; source?: string}}>;
};
type Report = {
  scanned?: {total: number; direct: number; transitive: number};
  providers?: Record<string, Provider>;
  licenses?: LicenseAnalysis[];
};

export function TpaReport({run, digest}: {run: string; digest: string}) {
  const {data, error} = useResource<Report>("evidence/" + digest + "/report?build=" + encodeURIComponent(run));
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading TPA report…</p>;
  const packages = (data.licenses || []).flatMap(analysis =>
    Object.entries(analysis.packages || {}).map(([purl, result]) => [
      purl, result.concluded?.expression || "Not reported", result.concluded?.category || "—",
      result.concluded?.source || analysis.status?.name || "—"
    ])
  ).sort((a,b) => a[0].localeCompare(b[0]));
  const sources = Object.entries(data.providers || {}).flatMap(([provider, result]) =>
    Object.entries(result.sources || {}).map(([name, source]) => [
      provider, name, ...["critical","high","medium","low"].map(level => source.summary?.[level] ?? "—")
    ])
  );
  return <>
    <p>Image <code style={{overflowWrap:"anywhere"}}>{digest}</code></p>
    {data.scanned && <EvidenceTable title="Scan coverage" columns={["Total packages","Direct","Transitive"]}
      rows={[[data.scanned.total,data.scanned.direct,data.scanned.transitive]]}/>}
    <EvidenceTable title="Analyzer results" columns={["Provider","Status","Vulnerability sources"]}
      rows={Object.entries(data.providers || {}).map(([name,p])=>[
        name,p.status?.message || (p.status?.ok ? "OK" : "Unavailable"),
        Object.keys(p.sources || {}).join(", ") || "No source breakdown returned"
      ])}/>
    {sources.length>0 && <EvidenceTable title="Vulnerabilities by source" columns={["Provider","Source","Critical","High","Medium","Low"]} rows={sources}/>}
    {packages.length>0 && <EvidenceTable title="License coverage" columns={["Package records","With a license expression","Without a license expression"]}
      rows={[[packages.length,packages.filter(row=>row[1]!=="Not reported").length,packages.filter(row=>row[1]==="Not reported").length]]}/>}
    {packages.length>0 ? <EvidenceTable title="Package licenses" columns={["Package URL","License","Category","Provider"]} rows={packages}/>
      : <p>No package license records were returned.</p>}
    <Download run={run} digest={digest} kind="report"/> <Download run={run} digest={digest} kind="sbom"/>
  </>;
}
