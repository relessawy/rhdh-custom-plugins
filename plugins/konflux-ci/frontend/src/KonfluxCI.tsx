import React, { useEffect, useState } from "react";
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from "@backstage/core-plugin-api";
import { useEntity } from "@backstage/plugin-catalog-react";
import { useResource, useReaderPath } from "./useResource";
import { ConformaValidation } from "./ConformaValidation";
import { ApprovalGate } from "./ApprovalGate";
import { PipelineGraph, type Stage } from "./PipelineGraph";
import type { Entity } from "@backstage/catalog-model";
import { useSearchParams } from "react-router-dom";

export const isKonfluxCIAvailable = (entity: Entity) =>
  entity.kind.toLowerCase() === "component" &&
  entity.metadata.annotations?.["konflux-ci.dev/show-builds"] === "true";
type Build = {
  name: string;
  commit: string;
  started: string;
  status: string;
  digest: string | null;
};
type Task = {
  name: string;
  task: string;
  status: string;
  steps: { name: string; state: string }[];
};
type Detail = Build & {
  plan: string[];
  tasks: Task[];
  stages: Stage[];
  konfluxUrl?: string;
};
type Evidence = {
  scanned?: {total:number;direct:number;transitive:number};
  digest: string;
  sources: {
    name: string;
    critical: number;
    high: number;
    medium: number;
    low: number;
  }[];
};
type Attempt = {
  name: string;
  pipeline?: string;
  snapshot: string;
  created: string;
  status: string;
  url: string | null;
};
type ReleaseStage = { status: string; attempts: Attempt[] };
type Progression = {
  digest: string;
  preprod: ReleaseStage;
  production: ReleaseStage;
};
function ReleasePipeline({
  build,
  attempt,
}: {
  build: string;
  attempt: Attempt;
}) {
  const [selected, setSelected] = useState("");
  const path = build + "/releases/" + attempt.name;
  const { data, error } = useResource<
    Detail & { revision?: string; commitUrl?: string; argoUrl?: string }
  >("runs/" + path, true);
  const task = data?.tasks.find((t) => t.name === selected);
  if (!attempt.pipeline) return null;
  return (
    <section>
      <p>{attempt.pipeline}</p>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <PipelineGraph
            stages={data.stages}
            tasks={data.tasks}
            onLogs={setSelected}
          />
          {task && <TaskLogs run={path} task={task} />}
          {data.revision && (
            <p>
              GitOps revision{" "}
              {data.commitUrl?.startsWith("https://") ? (
                <a href={data.commitUrl} target="_blank" rel="noreferrer">
                  {data.revision.slice(0, 7)}
                </a>
              ) : (
                data.revision.slice(0, 7)
              )}
            </p>
          )}
          {data.argoUrl?.startsWith("https://") && (
            <a href={data.argoUrl} target="_blank" rel="noreferrer">
              Open application in Argo CD
            </a>
          )}
        </>
      )}
    </section>
  );
}
type Environment = "preprod" | "production";
type Action = "validation" | "approval" | "release";
type Validation = {
  name: string;
  digest: string;
  state: string;
  started?: string;
  finished?: string;
};
type GateStatus = { decision?: string; unlocked: boolean; submitted: boolean };
function StoreDelivery({build,children}: {build: Build; children: React.ReactNode; showEvidence: boolean}) {
  const progress = useResource<Progression>(
    build.digest ? "runs/" + encodeURIComponent(build.name) + "/progression/" + build.digest : "", true
  );
  const attempt = progress.data?.preprod.attempts.find(a => a.snapshot === "preprod-" + build.name);
  const production = progress.data?.production.attempts.find(a => a.snapshot === "preprod-" + build.name);
  return <>
    {children}
    <section aria-label="Preprod promotion">
      <h3>Automatic Preprod promotion</h3>
      {progress.error && <p role="alert">{progress.error}</p>}
      <p>{attempt?.status || (build.status === "Failed" ? "Build failed" : build.digest ? "Waiting for verified Dev deployment" : "Waiting for build")}</p>
      {attempt && <ReleasePipeline build={build.name} attempt={attempt} />}
    </section>
    {build.digest && attempt?.status === "Succeeded" && <section aria-label="Production pilot">
      <h3>Production pilot</h3>
      <p>Approve this digest for <strong>retail-store-production</strong>. The release pipeline copies the image and its signing evidence to <code>example-registry.azurecr.io/retail/article-weights-api</code> and verifies the copy before deployment.</p>
      <ApprovalGate build={build.name} digest={build.digest} stage="production" />
      {production && <><h4>Production release · {production.status}</h4>
        <ReleasePipeline build={build.name} attempt={production} /></>}
    </section>}
  </>;
}
function Workflow({
  build,
  children,
  showEvidence,
}: {
  build: Build;
  children: React.ReactNode;
  showEvidence: boolean;
}) {
  const { entity } = useEntity();
  const approvals =
    entity.metadata.annotations?.["konflux-ci.dev/approvals"] === "true";
  const [step, pick] = useState("build");
  const [comparison, setComparison] = useState(false);
  const run = "runs/" + encodeURIComponent(build.name);
  const workflow = useResource<{
    validations: Partial<Record<Environment | "comparison", Validation>>;
    signed: boolean;
  }>(run + "/workflow", true);
  const progress = useResource<Progression>(
    build.digest ? run + "/progression/" + build.digest : "",
    true
  );
  const gates = useResource<{
    stages: Record<Environment, GateStatus> | null;
    report: { blocked: string[] } | null;
  }>(
    build.digest && approvals ? "gates/" + build.name + "/" + build.digest : "",
    true,
    "konflux-approvals"
  );
  const stage: Environment = step.startsWith("production")
    ? "production"
    : "preprod";
  const action = step.split("/")[1];
  const validation =
    workflow.data?.validations[comparison ? "comparison" : stage];
  const log = useResource<{ text: string }>(
    action === "validation" && validation
      ? run + "/validation-log/" + validation.name
      : "",
    validation?.state === "Running"
  );
  const [attemptName, selectAttempt] = useState("");
  function attempts(s: Environment) {
    return (progress.data?.[s].attempts || []).filter(
      (a) =>
        a.name === build.name + "-" + s ||
        a.name.startsWith(build.name + "-" + s + "-retry-")
    );
  }
  const deployment = useResource<{
    sync: string;
    health: string;
    revision: string;
    ready: number;
    desired: number;
    selected: boolean;
  }>(
    action === "release" && !comparison && attempts(stage).length
      ? run + "/deployment/" + stage
      : "",
    true
  );
  const history = attempts(stage);
  const attempt = history.find((a) => a.name === attemptName) || history[0];
  function state(s: Environment, a: Action) {
    if (comparison) {
      if (s === "preprod" && a === "validation")
        return workflow.data?.validations.comparison?.state || "Waiting";
      return "Blocked";
    }
    const gate = gates.data?.stages?.[s],
      verdict = workflow.data?.validations[s]?.state;
    if (a === "validation")
      return (
        verdict ||
        (s === "production"
          ? "Waiting for Preprod"
          : workflow.data?.signed
          ? "Waiting for validation"
          : "Waiting for signed build")
      );
    if (a === "release")
      return attempts(s)[0]?.status || "Waiting for approval";
    if (gate?.decision)
      return gate.decision === "approved" ? "Approved" : "Rejected";
    if (verdict === "Failed") return "Blocked";
    if (verdict !== "Passed") return "Waiting for validation";
    if (
      !gate ||
      !gates.data?.report ||
      gates.data.report.blocked.some((k) => k !== "conforma")
    )
      return "Waiting for evidence";
    return gate.unlocked ? "Awaiting approval" : "Waiting for Preprod";
  }
  function node(id: string, label: string, status: string) {
    const good = ["Approved", "Succeeded", "Passed"].includes(status),
      bad = ["Failed", "Rejected", "Blocked"].includes(status);
    return (
      <button
        className="wf-node"
        aria-pressed={id === step}
        onClick={() => {
          pick(id);
          selectAttempt("");
        }}
      >
        <strong>{label}</strong>
        <span>
          <i
            className={
              good
                ? "good"
                : bad
                ? "bad"
                : ["Running", "Awaiting approval"].includes(status)
                ? "live"
                : ""
            }
          />
          {status}
        </span>
      </button>
    );
  }
  const base = window.location.pathname.replace(/\/konflux-ci\/?$/, "");
  const sibling = base.replace(
    /\/[^/]+$/,
    (part) => part.replace(/-(preprod|production)$/, "") + "-" + stage
  );
  return (
    <>
      {workflow.data?.validations.comparison && (
        <label>
          Candidate{" "}
          <select
            value={comparison ? "comparison" : "build"}
            onChange={(e) => {
              setComparison(e.target.value === "comparison");
              pick("preprod/validation");
            }}
          >
            <option value="build">Selected Dev image</option>
            <option value="comparison">Earlier comparison image</option>
          </select>
        </label>
      )}
      <nav className="wf-map" aria-label="Delivery workflow">
        <div>
          <b>Dev</b>
          {node("build", "Build pipeline", build.status)}
        </div>
        {(["preprod", "production"] as const).map((s) => (
          <div key={s}>
            <b>{s === "preprod" ? "Preprod" : "Production"}</b>
            {(["validation", "approval", "release"] as const).map((a, i) => (
              <React.Fragment key={a}>
                {i > 0 && <span aria-hidden="true">→</span>}
                {node(
                  s + "/" + a,
                  ["Conforma", "Approval", "Release pipeline"][i],
                  state(s, a)
                )}
              </React.Fragment>
            ))}
          </div>
        ))}
      </nav>
      {[workflow.error, progress.error, gates.error]
        .filter(Boolean)
        .map((e, i) => (
          <p role="alert" key={i}>
            {e}
          </p>
        ))}
      <section className="wf-detail" aria-label="Selected workflow step">
        {comparison && step !== "preprod/validation" ? (
          <p>
            The comparison image is for policy validation only. Select Preprod
            Conforma to inspect its verdict and log.
          </p>
        ) : step === "build" ? (
          children
        ) : (
          <>
            <h3>
              {stage === "preprod" ? "Preprod" : "Production"} ·{" "}
              {action === "validation"
                ? "Conforma validation"
                : action === "approval"
                ? "Approval report"
                : "Release pipeline"}
            </h3>
            {action === "validation" && (
              <>
                <a href={base + "/conforma-policy"}>View release policy</a>
                {validation ? (
                  <>
                    <p>
                      <strong>{validation.state}</strong> ·{" "}
                      <code>{validation.digest}</code>
                    </p>
                    {comparison && (
                      <p>
                        This comparison image has its own policy result and
                        cannot be promoted from this build.
                      </p>
                    )}
                    <p>
                      {validation.started &&
                        new Date(validation.started).toLocaleString()}{" "}
                      {validation.finished &&
                        " → " +
                          new Date(validation.finished).toLocaleTimeString()}
                    </p>
                    <pre aria-label="Conforma log">
                      {log.error || log.data?.text || "Loading validation log…"}
                    </pre>
                  </>
                ) : (
                  <>
                    <p>
                      {state(stage, "validation")}.{" "}
                      {stage === "production"
                        ? "Validation starts after the approved Preprod release is healthy and synced at this digest."
                        : "Validation starts when the Dev build succeeds and Chains publishes its signature and provenance."}
                    </p>
                    {stage === "preprod" && (
                      <ConformaValidation build={build.name} />
                    )}
                  </>
                )}
              </>
            )}
            {action === "approval" &&
              (approvals && build.digest ? (
                <>
                  <p>{state(stage, "approval")}</p>
                  <ApprovalGate
                    key={stage}
                    build={build.name}
                    digest={build.digest}
                    stage={stage}
                  />
                </>
              ) : (
                <p>Approvals are unavailable for this build.</p>
              ))}
            {action === "release" &&
              (attempt ? (
                <>
                  <label>
                    Release attempt{" "}
                    <select
                      value={attempt.name}
                      onChange={(e) => selectAttempt(e.target.value)}
                    >
                      {history.map((a) => (
                        <option key={a.name}>{a.name}</option>
                      ))}
                    </select>
                  </label>
                  <p>
                    {attempt.status} ·{" "}
                    {new Date(attempt.created).toLocaleString()}
                  </p>
                  {deployment.data && (
                    <p>
                      <strong>Argo CD</strong> · {deployment.data.sync} ·{" "}
                      {deployment.data.health} · revision{" "}
                      <code>{deployment.data.revision?.slice(0, 8)}</code>
                      <br />
                      <strong>Topology</strong> · {deployment.data.ready}/
                      {deployment.data.desired} pods ready ·{" "}
                      {deployment.data.selected
                        ? "Selected digest deployed"
                        : "Different digest deployed"}
                    </p>
                  )}
                  {deployment.error && <p role="alert">{deployment.error}</p>}
                  <ReleasePipeline
                    key={attempt.name}
                    build={build.name}
                    attempt={attempt}
                  />
                  <p>
                    <a href={sibling + "/cd"}>View {stage} in Argo CD</a> ·{" "}
                    <a href={sibling + "/topology"}>View {stage} topology</a>
                  </p>
                </>
              ) : (
                <p>
                  The release pipeline will appear here after manual approval.
                </p>
              ))}
          </>
        )}
      </section>
      {showEvidence && build.digest && (
        <EvidencePanel digest={build.digest} run={build.name} />
      )}
    </>
  );
}
export function Download({
  digest,
  kind,
  run,
}: {
  run: string;
  digest: string;
  kind: "sbom" | "report";
}) {
  const reader = useReaderPath();
  const api = useApi(fetchApiRef),
    discovery = useApi(discoveryApiRef);
  const [error, set] = useState("");
  async function download() {
    try {
      set("");
      const root = await discovery.getBaseUrl("proxy");
      const r = await api.fetch(
        root +
          reader + "evidence/" +
          digest +
          "/" +
          kind +
          "?build=" +
          encodeURIComponent(run)
      );
      if (!r.ok) throw Error("Evidence unavailable (" + r.status + ")");
      const href = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = href;
      a.download = digest.replace(":", "-") + "-" + kind + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 5000);
    } catch (e) {
      set(String(e));
    }
  }
  return (
    <>
      <button onClick={download}>
        Download {kind === "sbom" ? "SPDX SBOM" : "TPA report"}
      </button>{" "}
      {error}
    </>
  );
}
export function EvidencePanel({ digest, run }: { digest: string; run: string }) {
  const { data, error } = useResource<Evidence>(
    "evidence/" + digest + "/summary?build=" + encodeURIComponent(run)
  );
  return (
    <section>
      <h2>TPA evidence</h2>
      <code>{digest}</code>
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        <>
          {data.scanned && <p><strong>{data.scanned.total} packages scanned</strong> · {data.scanned.direct} direct · {data.scanned.transitive} transitive</p>}
          {data.sources.length === 0 ? <p>The analyzer returned no vulnerability-source breakdown for this image.</p> : <table>
            <thead>
              <tr>
                {["Source", "Critical", "High", "Medium", "Low"].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.sources.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td>{s.critical}</td>
                  <td>{s.high}</td>
                  <td>{s.medium}</td>
                  <td>{s.low}</td>
                </tr>
              ))}
            </tbody>
          </table>}
          <Download run={run} digest={digest} kind="report" />{" "}
          <Download run={run} digest={digest} kind="sbom" />
        </>
      ) : (
        <p>Loading report…</p>
      )}
    </section>
  );
}
function TaskLogs({ run, task }: { run: string; task: Task }) {
  const [selected, set] = useState("");
  const steps = task.steps;
  const step = steps.some((s) => s.name === selected)
    ? selected
    : (steps.find((s) => s.state === "running") || steps[0])?.name;
  const { data, error } = useResource<{ text: string }>(
    step ? "runs/" + run + "/logs/" + task.name + "/" + step : "",
    true
  );
  return (
    <section>
      <h3>{task.task} logs</h3>
      {steps.length > 0 && (
        <label>
          Step{" "}
          <select value={step} onChange={(e) => set(e.target.value)}>
            {steps.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        </label>
      )}
      <pre>
        {error ||
          data?.text ||
          (step ? "Waiting for log output…" : "Waiting for task steps…")}
      </pre>
    </section>
  );
}
export function KonfluxCI() {
  const [q, setQ] = useSearchParams();
  const { entity } = useEntity();
  const Delivery = entity.metadata.annotations?.["konflux-ci.dev/reader"] === "store" ? StoreDelivery : Workflow;
  const builds = useResource<Build[]>("runs", true);
  const run = q.get("build") || "";
  const digest = q.get("evidence") || "";
  const detail = useResource<Detail>(
    run ? "runs/" + encodeURIComponent(run) : "",
    true
  );
  const [view, setView] = useState<"pipeline" | "list">(() => {
    try {
      return localStorage.getItem("konflux-ci.view") === "list"
        ? "list"
        : "pipeline";
    } catch {
      return "pipeline";
    }
  });
  function changeView(next: "pipeline" | "list") {
    setView(next);
    try {
      localStorage.setItem("konflux-ci.view", next);
    } catch {
      /* Browser storage is optional. */
    }
  }
  const [taskName, setTask] = useState("");
  useEffect(() => {
    if (!run && !digest && builds.data?.length)
      setQ({ build: builds.data[0].name }, { replace: true });
  }, [run, digest, builds.data, setQ]);
  const readerKey = useReaderPath();
  useEffect(() => {
    if (builds.data?.some(b => b.name === run)) {
      try { sessionStorage.setItem(readerKey + "selectedBuild", run); } catch {}
    }
  }, [run, builds.data, readerKey]);
  const b = detail.data,
    task = b?.tasks.find((t) => t.name === taskName);
  const plan = Array.from(
    new Set([...(b?.plan || []), ...(b?.tasks || []).map((t) => t.task)])
  );
  return (
    <article className="konfluxCI">
      <style>
        {
          ".wf-map{display:grid;gap:8px;margin:18px 0}.wf-map>div{display:grid;grid-template-columns:96px 1fr 18px 1fr 18px 1fr;align-items:center;gap:6px}.konfluxCI .wf-node{border:1px solid #899e925c;border-radius:8px;background:transparent;color:inherit;text-align:left;padding:10px 12px;cursor:pointer}.wf-node[aria-pressed=true]{outline:2px solid #298449;background:#42865612}.wf-node span{display:flex;align-items:center;gap:6px;font-size:.85em}.wf-node i{width:8px;height:8px;border-radius:50%;background:#888}.wf-node i.good{background:#24813d}.wf-node i.bad{background:#c13226}.wf-node i.live{background:#287ac2}.wf-detail{border-top:1px solid #82978955;padding-top:12px}@media(max-width:760px){.wf-map>div{grid-template-columns:1fr 14px 1fr 14px 1fr}.wf-map b{grid-column:1/-1}.konfluxCI .wf-node{padding:5px}}.konfluxCI{padding:20px;min-width:0}.konfluxCI section{margin-top:18px}.konfluxCI table{border-collapse:collapse;width:100%;margin:12px 0}.konfluxCI th,.konfluxCI td{text-align:left;border-bottom:1px solid #84998966;padding:8px}.konfluxCI select,.konfluxCI button{font:inherit;padding:5px 9px;max-width:100%}.konfluxCI pre{background:#16251c;color:#e6f6eb;padding:14px;max-height:360px;overflow:auto}.konfluxCI code{overflow-wrap:anywhere}.konfluxCI .active{border-left:4px solid #178841;font-weight:bold}"
        }
      </style>
      <h2>Konflux CI</h2>
      <label>
        Build{" "}
        <select
          value={run}
          onChange={(e) => {
            setTask("");
            setQ({ build: e.target.value });
          }}
        >
          {run && !builds.data?.some((x) => x.name === run) && (
            <option value={run}>{run}</option>
          )}
          {builds.data?.map((x) => (
            <option key={x.name} value={x.name}>
              {x.name} · {x.commit.slice(0, 8)} · {x.status}
            </option>
          ))}
        </select>
      </label>
      {builds.error && <p role="alert">{builds.error}</p>}
      {builds.data?.length === 0 && <p>No push builds are available.</p>}
      {detail.error && <p role="alert">{detail.error}</p>}
      {b && (
        <>
          <p>
            <strong>{b.status}</strong> · Commit <code>{b.commit}</code>
          </p>
          {b.digest && (
            <p>
              Image <code>{b.digest}</code>
            </p>
          )}
          <Delivery
            key={b.name}
            build={b}
            showEvidence={Boolean(b.digest && digest === b.digest)}
          >
            {b.digest && (
              <a
                href={
                  "?" +
                  new URLSearchParams({ build: b.name, evidence: b.digest })
                }
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    setQ({ build: b.name, evidence: b.digest! });
                  }
                }}
              >
                View TPA evidence for this image
              </a>
            )}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginTop: 12,
              }}
            >
              <div role="group" aria-label="Build view">
                {(["pipeline", "list"] as const).map((v) => (
                  <button
                    key={v}
                    aria-pressed={v === view}
                    onClick={() => changeView(v)}
                    style={{
                      fontWeight: v === view ? 700 : 400,
                      borderBottom:
                        v === view ? "3px solid #358653" : undefined,
                    }}
                  >
                    {v === "list" ? "List" : "Pipeline"}
                  </button>
                ))}
              </div>
              {b.konfluxUrl && (
                <a
                  href={b.konfluxUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in Konflux ↗
                </a>
              )}
            </div>
            {view === "pipeline" && b.stages ? (
              <PipelineGraph
                stages={b.stages}
                tasks={b.tasks}
                onLogs={setTask}
              />
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Pipeline task</th>
                    <th>Status</th>
                    <th>Task logs</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.map((name) => {
                    const t = b.tasks.find((x) => x.task === name);
                    return (
                      <tr
                        key={name}
                        className={t?.status === "Running" ? "active" : ""}
                      >
                        <td>{name}</td>
                        <td>{t?.status || "Waiting"}</td>
                        <td>
                          {t && (
                            <button onClick={() => setTask(t.name)}>
                              Logs
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {task && <TaskLogs key={task.name} run={b.name} task={task} />}
          </Delivery>
        </>
      )}
    </article>
  );
}
