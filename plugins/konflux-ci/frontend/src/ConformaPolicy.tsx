import React from "react";
import type { Entity } from "@backstage/catalog-model";
import { useResource } from "./useResource";

export const isConformaPolicyAvailable = (entity: Entity) =>
  entity.kind.toLowerCase() === "component" &&
  entity.metadata.annotations?.["konflux-ci.dev/approvals"] === "true";

type PolicyView = {
  pipeline: string;
  namespace: string;
  cli: string;
  publicKey?: string;
  trust?: string;
  ignoreRekor: boolean | null;
  policy: {
    name?: string;
    sources: Array<{name?: string; policy?: string[]; config?: {include?: string[]; exclude?: string[]}}>;
  };
};

export function ConformaPolicy() {
  const {data, error} = useResource<PolicyView>("policy");
  if (error) return <p role="alert">Could not load the configured Conforma policy. {error}</p>;
  if (!data) return <p role="status">Loading the configured release policy…</p>;
  const sources = data.policy.sources;
  const attestationSources = sources.filter(s => s.config?.include?.includes("attestation_type"));
  return <article className="cf-policy">
    <style>{styles}</style>
    <header><h2>{data.policy.name || "Release policy"}</h2>
      <p>What Conforma verifies before an image can be promoted.</p>
    </header>
    <section aria-label="Release checks" className="cf-checks">
      {data.publicKey && <>
        <Check icon="image" title="Image signature" origin="Built-in signature check"
          description="Conforma checks that a trusted signer signed the exact image digest being promoted."
          rule="builtin.image.signature_check" />
        <Check icon="signature" title="Build attestation signature" origin="Built-in signature check"
          description="Conforma verifies the signature on the build evidence attached to this image using the trusted public key."
          rule="builtin.attestation.signature_check" />
      </>}
      {attestationSources.length > 0 && <Check icon="document" title="Build attestation format"
        origin="Configured policy rule"
        description="The release policy selects the rules that check for a PipelineRun attestation and a recognized attestation type."
        rule="attestation_type" />}
    </section>
    {data.publicKey && <section className="cf-trust"><strong>Trusted public key</strong>
      <span><code>{data.publicKey}</code>{data.trust && <> from <code>{data.trust}</code></>}</span>
    </section>}
    <details className="cf-details"><summary>Policy sources and verification settings</summary>
      <div className="cf-body"><p>Validation pipeline <code>{data.namespace}/{data.pipeline}</code></p>
        {sources.map((source,i) => <section key={i}><h3>{source.name || "Policy source"}</h3>
          {source.config?.include?.length ? <p>Included rules: <code>{source.config.include.join(", ")}</code></p> : null}
          {source.config?.exclude?.length ? <p>Excluded rules: <code>{source.config.exclude.join(", ")}</code></p> : null}
          {source.policy?.map(bundle => <p key={bundle}>Policy bundle<br/><code>{bundle}</code></p>)}
        </section>)}
        <p>Evaluator image<br/><code>{data.cli}</code></p>
        {data.ignoreRekor === true && <p>The evaluator skips Rekor transparency log verification.</p>}
      </div>
    </details>
    <details className="cf-details"><summary>View configured policy JSON</summary>
      <pre>{JSON.stringify(data.policy,null,2)}</pre>
    </details>
  </article>;
}

const paths = {
  image: "M12 2 3 7v10l9 5 9-5V7l-9-5ZM3 7l9 5 9-5M12 12v10",
  signature: "M12 2 4 5v6c0 5 3.5 9 8 11 4.5-2 8-6 8-11V5l-8-3ZM8.5 12l2.5 2.5 4.5-5",
  document: "M5 2h9l5 5v15H5V2Zm9 0v6h5M8 12h8M8 16h6",
};

function Check({icon,title,origin,description,rule}: {
  icon:keyof typeof paths; title:string; origin:string; description:string; rule:string;
}) {
  return <section className={"cf-check cf-"+icon}>
    <div className="cf-origin"><svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round"><path d={paths[icon]}/></svg>{origin}</div>
    <h3>{title}</h3><p>{description}</p><code>{rule}</code>
  </section>;
}

const styles = `
.cf-policy {max-width:1120px;margin:0 auto;padding:clamp(16px,3vw,36px);line-height:1.5;overflow-wrap:anywhere}
.cf-policy header h2 {font-size:clamp(24px,3vw,32px);letter-spacing:-.025em;margin:0 0 4px}
.cf-policy header p {margin:0 0 24px}
.cf-checks {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,245px),1fr));gap:14px}
.cf-check {padding:20px;border:1px solid #85958d66;border-radius:12px;display:flex;flex-direction:column;align-items:flex-start;gap:10px}
.cf-origin {display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600}
.cf-origin svg {box-sizing:content-box;padding:8px;border-radius:9px;background:#dff1e7;color:#195c38;flex:none}
.cf-document .cf-origin svg {background:#e6effb;color:#244f86}
.cf-check h3 {font-size:20px;line-height:1.22;margin:4px 0 0}
.cf-check p {margin:0 0 4px;flex:1}
.cf-check code {font-size:12px;padding:4px 7px;border-radius:4px;background:#81988c18}
.cf-trust {margin:18px 0;display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 18px;background:#718d7c12;padding:14px 18px;border-radius:8px}
.cf-details {border-bottom:1px solid #85958d55}
.cf-details summary {padding:13px 0;cursor:pointer;font-weight:600}
.cf-body,.cf-details pre {padding:0 16px 12px}
.cf-details pre {white-space:pre-wrap;overflow-wrap:anywhere}
`;
