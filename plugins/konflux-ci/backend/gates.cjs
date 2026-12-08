"use strict";
const stages = ["preprod", "production"];
function problem(status, message) {
  throw Object.assign(new Error(message), { status });
}
function released(release) {
  return release?.status?.conditions?.some(
    (c) => c.type === "Released" && c.status === "True",
  );
}
function service({ api, ns, application, component, plans, approvers, requireEvidence = false }) {
  const releases =
    "/apis/appstudio.redhat.com/v1alpha1/namespaces/" + ns + "/releases";
  const leases = "/apis/coordination.k8s.io/v1/namespaces/" + ns + "/leases";
  const annotations = "konflux-ci.dev/";
  async function candidate(build, digest) {
    if (
      !/^[a-z0-9][-a-z0-9]{0,150}$/.test(build) ||
      !/^sha256:[a-f0-9]{64}$/.test(digest)
    )
      problem(400, "Invalid build or digest");
    const cm = await api(
      "/api/v1/namespaces/" + ns + "/configmaps/candidate-" + build,
    );
    if (!cm) return null;
    const c = cm.data;
    if (
      !cm.immutable ||
      c.build !== build ||
      c.digest !== digest ||
      c.application !== application ||
      c.component !== component
    )
      problem(409, "Candidate does not match the selected build");
    return c;
  }
  async function stageState(c, stage, actor, prior) {
    const name = c.build + "-" + stage;
    const [lease, original] = await Promise.all([
      api(leases + "/" + name),
      api(releases + "/" + name),
    ]);
    const a = lease?.metadata.annotations || {};
    let release = original;
    const retry = original?.metadata.annotations?.[annotations + "retry-release"];
    if (retry) {
      if (!retry.startsWith(name + "-retry-") || !/^[a-z0-9-]+$/.test(retry))
        problem(409, "Invalid retry release reference");
      release = await api(releases + "/" + retry);
      if (!release || release.metadata.annotations?.[annotations + "digest"] !== c.digest)
        problem(409, "Retry release does not match the approved image");
    }
    if (
      lease &&
      (a[annotations + "digest"] !== c.digest ||
        a[annotations + "snapshot"] !== c.snapshot)
    )
      problem(409, "Recorded decision does not match the candidate");
    if (
      release &&
      (release.spec.releasePlan !== plans[stage] ||
        release.spec.snapshot !== c.snapshot)
    )
      problem(409, "Release belongs to a different candidate");
    const decision = a[annotations + "decision"];
    const unlocked =
      stage === "preprod" ||
      (prior?.succeeded && (prior.decision === "approved" ||
        (c.preprodMode === "automatic" && !prior.decision)));
    return {
      decision,
      actor: a[annotations + "actor"],
      time: lease?.metadata.creationTimestamp,
      succeeded: Boolean(released(release)),
      submitted: Boolean(release),
      unlocked: Boolean(unlocked),
      allowed: approvers[stage].includes(actor),
    };
  }
  async function review(c, stage = "preprod") {
    if (!requireEvidence) return null;
    const evidence = await api("/api/v1/namespaces/" + ns + "/configmaps/review-" + c.build);
    const report = evidence?.immutable && JSON.parse(evidence.data.report);
    const matches = report && report.build === c.build && report.digest === c.digest &&
      report.commit === c.commit && report.snapshot === c.snapshot;
    if (report && !matches) problem(409, "Review evidence belongs to a different candidate");
    const required = ["source", "image", "sbom", "acs", "acsSignature", "conforma"];
    const checks = matches ? {...report.checks} : {};
    if (c.validation === "preprod") {
      const [selected] = await require("./validation.cjs").validations(api, ns, c.build, component);
      delete checks.conforma;
      if (selected?.digest === c.digest && ["Passed", "Failed"].includes(selected.state)) {
        checks.conforma = {passed: selected.state === "Passed",
          summary: "Preprod provenance validation · " + selected.state,
          details: [selected.name, selected.digest]};
      }
    }
    if (c.validation === "workflow") {
      const {validationName, validationState} = require("./workflow.cjs");
      const name = validationName(c.build, stage);
      const run = await api("/apis/tekton.dev/v1/namespaces/"+ns+"/pipelineruns/"+name);
      const state = validationState(run, c.build, stage, c.digest, application+"-validate-provenance");
      checks.conforma = {passed:state==="Passed",summary:stage+" validation · "+state,details:[name,c.digest]};
    }
    const blocked = required.filter(key => checks?.[key]?.passed !== true);
    return { checks, blocked, commit: c.commit, digest: c.digest, snapshot: c.snapshot };
  }
  async function inspect(c, actor) {
    const preprod = await stageState(c, "preprod", actor);
    return {
      preprod,
      production: await stageState(c, "production", actor, preprod),
    };
  }
  async function createOnce(path, object) {
    try {
      await api(path, object);
    } catch (e) {
      if (e.status !== 409) throw e;
    }
  }
  async function decide(c, stage, decision, actor) {
    if (!stages.includes(stage) || !["approved", "rejected"].includes(decision))
      problem(400, "Invalid decision");
    if (!approvers[stage].includes(actor))
      problem(403, "You cannot approve this stage");
    if (decision === "approved" && (await review(c, stage))?.blocked.length)
      problem(409, "Required release evidence is missing or failed");
    const state = (await inspect(c, actor))[stage];
    if (!state.unlocked) problem(409, "Preprod must succeed first");
    const name = c.build + "-" + stage;
    await createOnce(leases, {
      apiVersion: "coordination.k8s.io/v1",
      kind: "Lease",
      metadata: {
        name,
        annotations: {
          [annotations + "digest"]: c.digest,
          [annotations + "snapshot"]: c.snapshot,
          [annotations + "decision"]: decision,
          [annotations + "actor"]: actor,
        },
      },
      spec: { holderIdentity: actor },
    });
    const recorded = (await inspect(c, actor))[stage];
    if (recorded.decision !== decision)
      problem(409, "A different decision has already been recorded");
    if (decision === "approved")
      await createOnce(releases, {
        apiVersion: "appstudio.redhat.com/v1alpha1",
        kind: "Release",
        metadata: {
          name,
          annotations: {
            [annotations + "actor"]: recorded.actor,
            [annotations + "digest"]: c.digest,
          },
        },
        spec: { releasePlan: plans[stage], snapshot: c.snapshot },
      });
    return inspect(c, actor);
  }
  return { candidate, inspect, decide, review };
}
module.exports = { service, problem };
