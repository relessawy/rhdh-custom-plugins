import React from "react";
import { useResource } from "./useResource";

type Report = {
  title: string;
  summary: string;
  rows: { label: string; value: string }[];
  links?: { label: string; url: string }[];
};

function Evidence({ file }: { file: string }) {
  const { data, error } = useResource<Report>(file, true);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading evidence…</p>;
  return <section style={{width:"100%",maxWidth:1100,padding:24,boxSizing:"border-box"}}>
    <h2>{data.title}</h2><p>{data.summary}</p>
    <table style={{width:"100%",borderCollapse:"collapse",textAlign:"left"}}><tbody>
      {data.rows.map(row => <tr key={row.label} style={{borderBottom:"1px solid #aaa"}}>
        <th scope="row" style={{padding:"14px 18px 14px 0",width:"26%",verticalAlign:"top"}}>{row.label}</th>
        <td style={{padding:"14px 0",overflowWrap:"anywhere"}}>{row.value}</td>
      </tr>)}</tbody></table>
    {data.links?.map(link => <p key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.label}</a></p>)}
  </section>;
}
export const ProfileAnalyzerRecord = () => <Evidence file="profile.json"/>;
export const SigningRecord = () => <Evidence file="signature.json"/>;
export const ReleasePolicyRecord = () => <Evidence file="conforma.json"/>;
export const RuntimeRecord = () => <Evidence file="acs.json"/>;
