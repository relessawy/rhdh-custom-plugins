"use strict";
const fs = require("node:fs");
const { validationName, validationState } = require("./workflow.cjs");
const ns = process.env.NAMESPACE,
  component = process.env.COMPONENT,
  application = process.env.APPLICATION;
const api = "https://kubernetes.default.svc";
const tekton = "/apis/tekton.dev/v1/namespaces/" + ns + "/pipelineruns";
const releases =
  "/apis/appstudio.redhat.com/v1alpha1/namespaces/" + ns + "/releases";
const repo = process.env.IMAGE_REPOSITORY,
  pipeline = process.env.CONFORMA_PIPELINE;
const since = Date.parse(process.env.WORKFLOW_SINCE);
if (!Number.isFinite(since)) throw Error("Missing workflow start time");
async function request(path, body) {
  const token = fs
    .readFileSync("/var/run/secrets/kubernetes.io/serviceaccount/token", "utf8")
    .trim();
  const res = await fetch(api + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!body && res.status === 404) return null;
  if (body && res.status === 409)
    return request(path + "/" + body.metadata.name);
  if (!res.ok)
    throw Error(
      path + " HTTP " + res.status + " " + (await res.text()).slice(0, 400)
    );
  return res.json();
}
async function ensure(build, stage, digest, request) {
  const name = validationName(build.metadata.name, stage);
  const run =
    (await request(tekton + "/" + name)) ||
    (await request(tekton, {
      apiVersion: "tekton.dev/v1",
      kind: "PipelineRun",
      metadata: {
        name,
        labels: {
          "konflux-ci.dev/validation-build": build.metadata.name,
          "konflux-ci.dev/stage": stage,
        },
      },
      spec: {
        pipelineRef: { name: pipeline },
        params: [{ name: "digest", value: digest }],
        taskRunTemplate: { serviceAccountName: process.env.VALIDATOR_ACCOUNT },
      },
    }));
  return validationState(run, build.metadata.name, stage, digest, pipeline);
}
async function reconcile(build, readWrite = request) {
  const name = build.metadata.name;
  const results = Object.fromEntries(
    (build.status?.results || []).map((r) => [r.name, r.value])
  );
  const digest = results.IMAGE_DIGEST;
  if (
    Date.parse(build.metadata.creationTimestamp) < since ||
    build.metadata.annotations?.["chains.tekton.dev/signed"] !== "true" ||
    !build.status?.conditions?.some(
      (c) => c.type === "Succeeded" && c.status === "True"
    ) ||
    results.IMAGE_URL !==
      repo + ":" + build.metadata.labels["pipelinesascode.tekton.dev/sha"] ||
    !/^sha256:[a-f0-9]{64}$/.test(digest)
  )
    return;
  if ((await ensure(build, "preprod", digest, readWrite)) !== "Passed") return;
  const comparison = process.env.COMPARISON_DIGEST;
  if (comparison && digest !== comparison)
    await ensure(build, "comparison", comparison, readWrite);
  if (await readWrite(tekton + "/" + validationName(name, "production"))) return;
  const base = await readWrite(releases + "/" + name + "-preprod");
  const retry = base?.metadata.annotations?.["konflux-ci.dev/retry-release"];
  const release =
    retry && retry.startsWith(name + "-preprod-retry-")
      ? await readWrite(releases + "/" + retry)
      : base;
  if (
    release?.metadata.annotations?.["konflux-ci.dev/digest"] !== digest ||
    release.spec.releasePlan !== process.env.PREPROD_RELEASE_PLAN ||
    !release.status?.conditions?.some(
      (c) => c.type === "Released" && c.status === "True"
    )
  )
    return;
  const app = await readWrite(process.env.PREPROD_ARGO_PATH);
  const deployment = await readWrite(process.env.PREPROD_DEPLOYMENT_PATH);
  if (
    app?.status?.sync?.status !== "Synced" ||
    app.status.health?.status !== "Healthy" ||
    !deployment?.spec.template.spec.containers.some(
      (c) => c.name === "api" && c.image === repo + "@" + digest
    ) ||
    deployment.status?.observedGeneration !== deployment.metadata.generation ||
    !deployment.spec.replicas ||
    deployment.status.readyReplicas !== deployment.spec.replicas ||
    deployment.status.availableReplicas !== deployment.spec.replicas ||
    deployment.status.updatedReplicas !== deployment.spec.replicas
  )
    return;
  await ensure(build, "production", digest, readWrite);
}
async function poll() {
  try {
    const selector =
      "appstudio.openshift.io/application=" +
      application +
      ",appstudio.openshift.io/component=" +
      component +
      ",pipelinesascode.tekton.dev/event-type=push";
    for (const build of (
      await request(tekton + "?labelSelector=" + encodeURIComponent(selector))
    ).items) {
      try {
        await reconcile(build);
      } catch (e) {
        console.error(build.metadata.name, e.message);
      }
    }
  } catch (e) {
    console.error(e.message);
  }
  setTimeout(poll, 15000);
}
if (require.main === module) poll();
module.exports = { reconcile };
