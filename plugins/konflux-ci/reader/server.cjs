const http = require("node:http");
const fs = require("node:fs");
const crypto = require("node:crypto");
const {
  NAMESPACE: ns,
  COMPONENT: component,
  APPLICATION: application,
  IMAGE_REPOSITORY: repository,
} = process.env;
if (
  ![ns, component, application].every(
    (x) => typeof x === "string" && /^[-a-z0-9]+$/.test(x)
  ) ||
  !(repository?.endsWith("/" + ns + "/" + component) ||
    (process.env.EXTERNAL_IMAGE_REGISTRY === "true" && /^[a-z0-9]+\.azurecr\.io\/[a-z0-9-]+\/[a-z0-9-]+$/.test(repository)))
)
  throw Error("Invalid component configuration");

const k8s = "https://kubernetes.default.svc";
const tekton = k8s + "/apis/tekton.dev/v1/namespaces/" + ns;

const registry =
  "https://" + repository.split("/")[0] + "/v2/" + ns + "/" + component;
const labels = {
  "appstudio.openshift.io/component": component,
  "appstudio.openshift.io/application": application,
  "pipelinesascode.tekton.dev/event-type": "push",
};
const selector = Object.entries(labels)
  .map(([k, v]) => k + "=" + v)
  .join(",");
const listSince = process.env.BUILD_LIST_SINCE ? Date.parse(process.env.BUILD_LIST_SINCE) : 0;
if (!Number.isFinite(listSince)) throw Error("Invalid BUILD_LIST_SINCE timestamp");
const digestPattern = /^sha256:[a-f0-9]{64}$/;
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
async function read(url, accept = "application/json") {
  const token = fs
    .readFileSync("/var/run/secrets/kubernetes.io/serviceaccount/token", "utf8")
    .trim();
  const r = await fetch(url, {
    headers: { Authorization: "Bearer " + token, Accept: accept },
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok)
    fail(r.status === 404 ? 404 : 502, "Upstream returned HTTP " + r.status);
  return r;
}
const json = async (u) => (await read(u)).json();
function status(o) {
  const c = o.status?.conditions?.find((x) => x.type === "Succeeded");
  return c?.reason || "Pending";
}
function owned(o, parent) {
  return o.metadata.ownerReferences?.some(
    (x) => x.uid === parent.metadata.uid && x.name === parent.metadata.name
  );
}
function summary(r) {
  const results = Object.fromEntries(
    (r.status?.results || []).map((x) => [x.name, x.value])
  );
  const commit = r.metadata.labels["pipelinesascode.tekton.dev/sha"];
  return {
    name: r.metadata.name,
    commit,
    status: status(r),
    started: r.metadata.creationTimestamp,
    digest:
      results.IMAGE_URL === repository + ":" + commit &&
      digestPattern.test(results.IMAGE_DIGEST)
        ? results.IMAGE_DIGEST
        : null,
  };
}
async function run(name) {
  const r = await json(tekton + "/pipelineruns/" + name);
  if (!Object.entries(labels).every(([k, v]) => r.metadata.labels?.[k] === v))
    fail(404, "Unknown component build");
  return r;
}
async function artifact(digest, kind, build) {
  if (!build || !/^[-a-z0-9]+$/.test(build)) fail(400, "Select a build");
  const selected = await run(build);
  if (summary(selected).digest !== digest)
    fail(409, "Image does not match the selected build");
  if (process.env.EXTERNAL_IMAGE_REGISTRY === "true") {
    const type = kind === "sbom" ? "sbom" : "report";
    let cached;
    try {
      const bytes = await fs.promises.readFile("/reports/" + digest.slice(7) + "-" + type + ".json.gz");
      cached = JSON.parse(require("node:zlib").gunzipSync(bytes));
    } catch (error) {
      if (error.code === "ENOENT") fail(404, "Report pending");
      throw error;
    }
    if (cached.digest !== digest || cached.commit !== summary(selected).commit || cached.build !== build)
      fail(409, "Evidence does not match the selected build");
    return cached.details;
  }
  const tasks = (
    await json(
      tekton +
        "/taskruns?labelSelector=" +
        encodeURIComponent("tekton.dev/pipelineRun=" + build)
    )
  ).items.filter((t) => owned(t, selected));
  function result(task, key) {
    return tasks
      .find((t) => t.metadata.labels["tekton.dev/pipelineTask"] === task)
      ?.status?.results?.find((r) => r.name === key)?.value;
  }
  const sbomRef = result("build-container", "SBOM_BLOB_URL") || "";
  const artifactDigest =
    kind === "sbom"
      ? sbomRef.startsWith(repository + "@")
        ? sbomRef.slice(repository.length + 1)
        : null
      : JSON.parse(result("tpa-scan", "REPORTS") || "{}")[digest];
  if (!digestPattern.test(artifactDigest))
    fail(404, "No artifact recorded for this build");
  const type =
    kind === "sbom"
      ? "text/spdx+json"
      : "application/vnd.redhat.tpa-report+json";
  async function checkedJSON(path, digest, accept) {
    const bytes = Buffer.from(
      await (await read(registry + path + digest, accept)).arrayBuffer()
    );
    if (
      "sha256:" + crypto.createHash("sha256").update(bytes).digest("hex") !==
      digest
    )
      fail(502, "Evidence checksum mismatch");
    return JSON.parse(bytes);
  }
  if (kind === "sbom") {
    const sbom = await checkedJSON("/blobs/", artifactDigest, "*/*");
    if (!sbom.spdxVersion) fail(409, "Recorded blob is not an SPDX document");
    return sbom;
  }
  const manifest = await checkedJSON(
    "/manifests/",
    artifactDigest,
    "application/vnd.oci.image.manifest.v1+json"
  );
  if (manifest.annotations?.["org.opencontainers.image.base.digest"] !== digest)
    fail(409, "Report does not identify selected image");
  const layer = manifest.layers.filter((l) => l.mediaType === type);
  if (layer.length !== 1 || !digestPattern.test(layer[0].digest))
    fail(409, "Expected evidence layer unavailable");
  return checkedJSON("/blobs/", layer[0].digest, "*/*");
}
// Resolve releases through the Snapshot component image, never through a mutable tag.
async function progression(digest) {
  const api =
    k8s + "/apis/appstudio.redhat.com/v1alpha1/namespaces/" + ns + "/";
  const [snapshotList, planList, releaseList] = await Promise.all(
    ["snapshots", "releaseplans", "releases"].map((resource) =>
      json(api + resource)
    )
  );
  const snapshots = snapshotList.items
    .filter(
      (s) =>
        s.spec.application === application &&
        s.spec.components?.some(
          (c) =>
            c.name === component && c.containerImage?.endsWith("@" + digest)
        )
    )
    .map((s) => s.metadata.name);
  function stage(planName, environment) {
    const attempts = releaseList.items
      .filter(
        (r) =>
          planName &&
          r.spec.releasePlan === planName &&
          snapshots.includes(r.spec.snapshot)
      )
      .sort(
        (a, b) =>
          b.metadata.creationTimestamp.localeCompare(
            a.metadata.creationTimestamp
          ) || b.metadata.name.localeCompare(a.metadata.name)
      )
      .map((r) => {
        const condition = r.status?.conditions?.find(
          (c) => c.type === "Released"
        );
        let status = "Pending";
        if (condition?.status === "True") status = "Succeeded";
        else if (condition?.reason === "Failed") status = "Failed";
        else if (condition?.reason) status = condition.reason;
        const base = process.env.KONFLUX_URL;
        const managed = r.status?.managedProcessing?.pipelineRun?.split("/");
        const tenant = r.status?.tenantProcessing?.pipelineRun?.split("/");
        const pipeline = managed?.length === 2 && managed[0] === process.env.WORKFLOW_NAMESPACE_PREFIX + environment
          ? managed : tenant?.length === 2 && tenant[0] === ns ? tenant : null;
        return {
          name: r.metadata.name,
          snapshot: r.spec.snapshot,
          pipeline: pipeline?.[1] || null,
          pipelineNamespace: pipeline?.[0] || null,
          created: r.metadata.creationTimestamp,
          status,
          url: base
            ? new URL(
                "/ns/" +
                  ns +
                  "/applications/" +
                  application +
                  "/releases/" +
                  r.metadata.name,
                base
              ).href
            : null,
        };
      });
    const configured =
      planName &&
      planList.items.some(
        (p) =>
          p.metadata.name === planName && p.spec.application === application
      );
    const status =
      attempts[0]?.status ||
      (!configured
        ? "Not configured"
        : snapshots.length
        ? "Not requested"
        : "Awaiting snapshot");
    return { status, attempts };
  }
  return {
    digest,
    preprod: stage(process.env.PREPROD_RELEASE_PLAN,"preprod"),
    production: stage(process.env.PRODUCTION_RELEASE_PLAN,"production"),
  };
}
async function stepLog(t, step) {
    const pods = k8s + "/api/v1/namespaces/" + encodeURIComponent(t.metadata.namespace) + "/pods";
    const pod = await json(pods + "/" + t.status.podName);
    if (!owned(pod, t)) fail(404, "Unknown task pod");
    const params = new URLSearchParams({
      container: "step-" + step,
      tailLines: "100",
      limitBytes: "32000",
    });
    return (
        await read(pods + "/" + pod.metadata.name + "/log?" + params, "*/*")
      ).text();
}
async function route(url) {
  const p = url.pathname.split("/").filter(Boolean);
  if (p.length === 2 && p[0] === "release-configuration" && ["preprod","production"].includes(p[1])) {
    const stage = p[1];
    const name = process.env[stage.toUpperCase() + "_RELEASE_PLAN"];
    const target = process.env.WORKFLOW_NAMESPACE_PREFIX + stage;
    const api = k8s + "/apis/appstudio.redhat.com/v1alpha1/namespaces/";
    const plans = await json(api + ns + "/releaseplans");
    const plan = plans.items.find(r => r.metadata.name === name && r.spec.application === application);
    let admission;
    if (plan?.spec.target === target) {
      try {
        admission = await json(api + target + "/releaseplanadmissions/" + encodeURIComponent(name));
      } catch (e) { if (e.status !== 404) throw e; }
    }
    const applies = admission?.spec.origin === ns && admission.spec.applications?.includes(application);
    const matched = !!(applies && plan.status?.conditions?.some(c => c.type === "Matched" && c.status === "True") &&
      plan.status?.releasePlanAdmission?.name === target + "/" + admission.metadata.name &&
      admission.status?.releasePlans?.some(ref => ref.name === ns + "/" + name));
    const pipeline = admission?.spec.pipeline?.pipelineRef;
    return {namespace:ns,target,matched,
      plan:plan ? {name,application,target:plan.spec.target,automatic:plan.metadata.labels?.["release.appstudio.openshift.io/auto-release"] !== "false"} : null,
      admission:applies ? {name:admission.metadata.name,origin:admission.spec.origin,policy:admission.spec.policy,
        pipeline:pipeline?.params?.find(param=>param.name==="name" || param.name==="pathInRepo")?.value || pipeline?.resolver,
        blocked:admission.metadata.labels?.["release.appstudio.openshift.io/block-releases"] === "true"} : null};
  }
  if (url.pathname === "/policy" && process.env.PREPROD_POLICY_PIPELINE) {
    const target = process.env.WORKFLOW_NAMESPACE_PREFIX + "preprod";
    const pipeline = await json(k8s + "/apis/tekton.dev/v1/namespaces/" + target + "/pipelines/" + encodeURIComponent(process.env.PREPROD_POLICY_PIPELINE));
    const task = pipeline.spec.tasks.find(t => t.name === "conforma")?.taskSpec;
    const step = task?.steps.find(s => s.name === "validate");
    const command = step?.script?.split("\n").find(l => l.startsWith("ec validate image "));
    const mount = step?.volumeMounts?.find(v => v.mountPath === "/app");
    const trust = task?.volumes?.find(v => v.name === mount?.name)?.configMap?.name;
    if (!trust || !command?.includes("/app/policy.json") || !command.includes("--public-key /app/cosign.pub"))
      fail(409, "Unrecognized release policy configuration");
    const config = await json(k8s + "/api/v1/namespaces/" + target + "/configmaps/" + encodeURIComponent(trust));
    const policy = JSON.parse(config.data["policy.json"]);
    if (!Array.isArray(policy.sources) || !config.data["cosign.pub"]) fail(409, "Incomplete release policy");
    return {pipeline:pipeline.metadata.name, namespace:target, policy, cli:step.image,
      publicKey:"/app/cosign.pub", trust, ignoreRekor:command.includes("--ignore-rekor")};
  }
  if (url.pathname === "/policy") {
    const pipeline = await json(tekton + "/pipelines/" + encodeURIComponent(process.env.CONFORMA_PIPELINE));
    const task = pipeline.spec.tasks.find(t => t.name === "validate-with-conforma")?.taskSpec;
    const step = task?.steps.find(s => s.name === "verify-provenance");
    const literal = step?.env?.find(e => e.name === "POLICY")?.value;
    if (!literal) fail(409, "Validation pipeline has no inline Conforma policy");
    const policy = JSON.parse(literal);
    if (!Array.isArray(policy.sources)) fail(409, "Unsupported policy format");
    const command = (step.args || []).join(" ").split("\n").find(line => line.trim().startsWith("ec validate image "));
    const publicKey = command?.match(/--public-key\s+(\/[\w./-]+)/)?.[1];
    const mount = step.volumeMounts?.find(v => publicKey?.startsWith(v.mountPath + "/"));
    const trust = task.volumes?.find(v => v.name === mount?.name)?.configMap?.name;
    return {pipeline:pipeline.metadata.name, namespace:ns, policy, cli:step.image,
      publicKey, trust, ignoreRekor:command ? command.includes("--ignore-rekor") : null};
  }
  if (p.length === 1 && p[0] === "runs") {
    const data = await json(
      tekton + "/pipelineruns?labelSelector=" + encodeURIComponent(selector)
    );
    return data.items
      .filter(run => !listSince || Date.parse(run.metadata.creationTimestamp) >= listSince)
      .map(summary)
      .sort((a, b) => b.started.localeCompare(a.started));
  }
  if (
    p[0] === "evidence" &&
    p.length === 3 &&
    digestPattern.test(p[1]) &&
    ["report", "sbom", "summary"].includes(p[2])
  ) {
    const data = await artifact(p[1], p[2], url.searchParams.get("build"));
    if (p[2] !== "summary") return data;
    const provider = data.providers?.rhtpa;
    if (!provider?.status?.ok) fail(409, "Analyzer report incomplete");
    return {
      digest: p[1],
      scanned: data.scanned,
      sources: Object.entries(provider.sources).map(([name, s]) => ({
        name,
        ...s.summary,
      })),
    };
  }
  if (p[0] !== "runs" || !p[1] || !/^[-a-z0-9]+$/.test(p[1]))
    fail(404, "Unknown build");
  let r = await run(p[1]);
  if (p.length === 3 && ["signing", "acs", "acr", "xray"].includes(p[2])) {
    const build = summary(r);
    if (!build.digest) fail(404, "Build has no image");
    const file = "/reports/" + build.digest.slice(7) + "-" + p[2] + ".json.gz";
    let report;
    try { report = JSON.parse(require("node:zlib").gunzipSync(await fs.promises.readFile(file))); }
    catch (error) { if (error.code === "ENOENT") fail(404, "Report pending"); throw error; }
    if (report.digest !== build.digest || report.build !== build.name || report.commit !== build.commit)
      fail(409, "Report does not match this build");
    return report;
  }
  if (p.length === 4 && p[2] === "validation-log" && /^[a-z0-9][-a-z0-9]{0,62}$/.test(p[3])) {
    const validation = await json(tekton+"/pipelineruns/"+p[3]);
    if (validation.metadata.labels?.["konflux-ci.dev/validation-build"] !== r.metadata.name)
      fail(404,"Unknown validation");
    async function transcript(run) {
      const ref = run.status?.childReferences?.find(x=>x.kind==="TaskRun" && x.pipelineTaskName==="validate-with-conforma");
      if (!ref) return "Waiting for validation task…";
      const task = await json(tekton+"/taskruns/"+encodeURIComponent(ref.name));
      if (!owned(task,run)) fail(404,"Unknown validation task");
      const step = task.status?.steps?.find(s=>s.name==="verify-provenance");
      if (!step || step.waiting) return "Starting Conforma…";
      const saved = task.status?.results?.find(result=>result.name==="transcript")?.value;
      let log;
      try { if(task.status?.podName) log=await stepLog(task,"verify-provenance"); }
      catch(e) { if(!step.terminated) throw e; }
      if (log?.trim() && !/^unable to retrieve container logs/i.test(log)) return log;
      return typeof saved==="string" && saved.trim() ? "Retained Conforma output\n"+saved : null;
    }
    const original=await transcript(validation);
    if(original) return {text:original};
    const rechecks=await json(tekton+"/pipelineruns?labelSelector="+encodeURIComponent("konflux-ci.dev/transcript-for="+validation.metadata.uid));
    const recheck=rechecks.items.find(other=>
      other.metadata.labels?.["konflux-ci.dev/validation-build"]===r.metadata.name &&
      other.spec.pipelineRef?.name===validation.spec.pipelineRef?.name && !other.spec.pipelineSpec &&
      other.spec.params?.length===1 && other.spec.params[0].name==="digest" &&
      other.spec.params[0].value===validation.spec.params.find(p=>p.name==="digest")?.value);
    if(recheck) return {text:"Original container log expired. Same-digest policy recheck: "+recheck.metadata.name+
      " ("+status(recheck)+")\n"+(await transcript(recheck)||"Transcript unavailable.")};
    return {text:"Original container log expired. Tekton recorded "+status(validation)+"."};
  }
  if (p.length === 4 && p[2] === "deployment" && ["preprod","production"].includes(p[3])) {
    if (!process.env.WORKFLOW_NAMESPACE_PREFIX || !process.env.ARGO_NAMESPACE) fail(404,"Deployment tracking is not configured");
    const stage=p[3];
    const [app,dep]=await Promise.all([
      json(k8s+"/apis/argoproj.io/v1alpha1/namespaces/"+process.env.ARGO_NAMESPACE+"/applications/"+(process.env.ARGO_APPLICATION_PREFIX || component)+"-"+stage),
      json(k8s+"/apis/apps/v1/namespaces/"+process.env.WORKFLOW_NAMESPACE_PREFIX+stage+"/deployments/"+component)
    ]);
    const image=dep.spec.template.spec.containers.find(c=>c.name==="api")?.image;
    return {sync:app.status?.sync?.status,health:app.status?.health?.status,revision:app.status?.sync?.revision,
      ready:dep.status?.readyReplicas||0,desired:dep.spec.replicas,selected:!!summary(r).digest && image===repository+"@"+summary(r).digest};
  }
  if (p.length === 3 && p[2] === "workflow") {
    const {validationName, validationState} = require("./workflow.cjs");
    const list = await json(tekton+"/pipelineruns?labelSelector="+encodeURIComponent("konflux-ci.dev/validation-build="+r.metadata.name));
    const digest = summary(r).digest;
    const validations = {};
    for (const stage of ["preprod","production","comparison"]) {
      const name = validationName(r.metadata.name, stage);
      const match = list.items.find(item=>item.metadata.name===name);
      if (!match) continue;
      const target = stage==="comparison" ? match.spec.params?.[0]?.value : digest;
      validations[stage]={name,digest:target,state:validationState(match,r.metadata.name,stage,target,process.env.CONFORMA_PIPELINE),
        started:match.status?.startTime,finished:match.status?.completionTime};
    }
    return {validations, signed:r.metadata.annotations?.["chains.tekton.dev/signed"]==="true"};
  }
  let stage;
  let taskApi = tekton;
  const selectedDigest = summary(r).digest;
  if (p[2] === "releases") {
    const digest = summary(r).digest;
    if (!digest || !/^[-a-z0-9]+$/.test(p[3] || "")) fail(404, "Unknown release");
    const stages = await progression(digest);
    stage = ["preprod", "production"].find(key => stages[key].attempts.some(a => a.name === p[3]));
    const attempt = stage && stages[stage].attempts.find(a => a.name === p[3]);
    if (!attempt?.pipeline || !/^[-a-z0-9]+$/.test(attempt.pipeline)) fail(404, "No retained release pipeline");
    taskApi = k8s + "/apis/tekton.dev/v1/namespaces/" + attempt.pipelineNamespace;
    r = await json(taskApi + "/pipelineruns/" + attempt.pipeline);
    const l = r.metadata.labels || {};
    if (l["release.appstudio.openshift.io/name"] !== attempt.name ||
        l["release.appstudio.openshift.io/namespace"] !== ns ||
        l["appstudio.openshift.io/snapshot"] !== attempt.snapshot ||
        l["appstudio.openshift.io/application"] !== application) fail(409, "Release pipeline mismatch");
    p.splice(2, 2);
  }
  if (p.length === 4 && p[2] === "progression" && digestPattern.test(p[3])) {
    if (summary(r).digest !== p[3])
      fail(409, "Image does not match the selected build");
    return progression(p[3]);
  }
  if (p.length === 2) {
    const data = await json(
      taskApi +
        "/taskruns?labelSelector=" +
        encodeURIComponent("tekton.dev/pipelineRun=" + r.metadata.name)
    );
    const ownedTasks = data.items.filter(t => owned(t, r));
    let revision = ownedTasks.flatMap(t => t.status?.results || []).find(result => result.name === "gitops-revision")?.value;
    if (stage && !revision) {
      const publish = ownedTasks.find(t => t.metadata.labels["tekton.dev/pipelineTask"] === "promote-to-" + stage && status(t) === "Succeeded");
      revision = publish?.status?.results?.find(result => result.name === "revision")?.value?.trim();
    }
    // Earlier release bundles emitted a rollout receipt in the deployment step log.
    if (stage && !revision) {
      const deploy = ownedTasks.find(t => t.metadata.labels["tekton.dev/pipelineTask"] === "deploy" &&
        status(t) === "Succeeded" && t.status.steps?.some(s => s.name === "deploy"));
      if (deploy) {
        try {
          const log = await stepLog(deploy, "deploy");
          for (const line of log.split("\n").filter(line => line.startsWith("{"))) {
            let receipt;
            try { receipt = JSON.parse(line); } catch { continue; }
            if (receipt.image === repository + "@" + selectedDigest &&
                receipt.target?.endsWith("-" + stage) && /^[0-9a-f]{40}$/.test(receipt.gitRevision))
              revision = receipt.gitRevision;
          }
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
    }
    const tasks = ownedTasks
      .map((t) => ({
        name: t.metadata.name,
        task: t.metadata.labels["tekton.dev/pipelineTask"],
        status: status(t),
        steps: (t.status?.steps || []).map((s) => ({
          name: s.name,
          state: s.terminated ? "finished" : s.running ? "running" : "waiting",
        })),
      }));
    const spec = r.status?.pipelineSpec || r.spec?.pipelineSpec || {};
    const pipelineTasks = spec.tasks || [];
    const stages = pipelineTasks.map((t) => {
      const parents = new Set(t.runAfter || []);
      const inputs = JSON.stringify([t.params, t.when, t.matrix]);
      for (const match of inputs.matchAll(
        /\$\(tasks\.([a-z0-9-]+)\.results\./g
      ))
        parents.add(match[1]);
      return { name: t.name, parents: [...parents] };
    });
    // A result reference can repeat an ancestor already on the runAfter path.
    // Keep the direct connections so long lines do not cross intermediate tasks.
    const upstream = new Map(stages.map((s) => [s.name, s.parents]));
    function ancestors(name, seen = new Set()) {
      for (const parent of upstream.get(name) || []) {
        if (!seen.has(parent)) {
          seen.add(parent);
          ancestors(parent, seen);
        }
      }
      return seen;
    }
    const edges = stages.map((s) => {
      const indirect = new Set(s.parents.flatMap((p) => [...ancestors(p)]));
      return { ...s, parents: s.parents.filter((p) => !indirect.has(p)) };
    });
    const base = process.env.KONFLUX_URL;
    return {
      ...summary(r),
      revision: stage && /^[0-9a-f]{40}$/.test(revision) ? revision : null,
      commitUrl: stage && /^[0-9a-f]{40}$/.test(revision) && process.env.GITOPS_COMMIT_URL
        ? process.env.GITOPS_COMMIT_URL.replace("{stage}", stage).replace("{revision}", revision) : null,
      argoUrl: stage && process.env.ARGO_APPLICATION_URL
        ? process.env.ARGO_APPLICATION_URL.replace("{stage}", stage) : null,
      tasks,
      plan: stages.map((s) => s.name),
      stages: edges,
      konfluxUrl: base
        ? new URL(
            "/ns/" +
              ns +
              "/applications/" +
              application +
              "/pipelineruns/" +
              r.metadata.name,
            base
          ).href
        : null,
    };
  }
  if (
    p.length === 5 &&
    p[2] === "logs" &&
    p.slice(3).every((x) => /^[-a-z0-9]+$/.test(x))
  ) {
    const t = await json(taskApi + "/taskruns/" + p[3]);
    if (!owned(t, r) || !t.status?.steps?.some((s) => s.name === p[4]))
      fail(404, "Unknown build step");
    return { text: await stepLog(t, p[4]) };
  }
  fail(404, "Unknown endpoint");
}
http
  .createServer(async (req, res) => {
    try {
      if (req.method !== "GET") fail(405, "Read only");
      const url = new URL(req.url, "http://local");
      if (["/plugin.tgz", "/approvals.tgz"].includes(url.pathname)) {
        const file = "/assets" + url.pathname;
        if (!fs.existsSync(file)) fail(404, "Package unavailable");
        res.writeHead(200, { "content-type": "application/gzip" });
        fs.createReadStream(file).pipe(res);
        return;
      }
      const data = url.pathname === "/health" ? { ok: true } : await route(url);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(e.status || 502, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: e.status ? e.message : "Upstream request failed",
        })
      );
    }
  })
  .listen(8080);
