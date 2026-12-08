const test = require("node:test"),
  assert = require("node:assert/strict"),
  { service } = require("../gates.cjs");
test("Only the allowed user may decide. Repeated requests share a decision; production waits for successful preprod", async () => {
  const data = new Map(),
    actor = "user:default/user1",
    c = { build: "run", digest: "sha256:" + "a".repeat(64), snapshot: "snap" };
  async function api(path, doc) {
    if (!doc) return data.get(path);
    const key = path + "/" + doc.metadata.name;
    if (data.has(key)) throw Object.assign(Error(), { status: 409 });
    data.set(key, doc);
  }
  const gates = service({
    api,
    ns: "demo",
    plans: { preprod: "pre", production: "prod" },
    approvers: { preprod: [actor], production: [actor] },
  });
  await assert.rejects(
    gates.decide(c, "preprod", "approved", "user:default/other"),
    { status: 403 },
  );
  await assert.rejects(gates.decide(c, "production", "approved", actor), {
    status: 409,
  });
  await gates.decide(c, "preprod", "approved", actor);
  await gates.decide(c, "preprod", "approved", actor);
  await assert.rejects(gates.decide(c, "preprod", "rejected", actor), {
    status: 409,
  });
  assert.equal(data.size, 2);
  const release = [...data.values()].find((x) => x.kind === "Release");
  const retryName = release.metadata.name + "-retry-1";
  release.metadata.annotations["konflux-ci.dev/retry-release"] = retryName;
  const retry = structuredClone(release);
  retry.metadata.name = retryName;
  retry.status = { conditions: [{ type: "Released", status: "True" }] };
  data.set("/apis/appstudio.redhat.com/v1alpha1/namespaces/demo/releases/" + retryName, retry);
  retry.metadata.annotations["konflux-ci.dev/digest"] = "different";
  await assert.rejects(gates.inspect(c, actor), { status: 409 });
  retry.metadata.annotations["konflux-ci.dev/digest"] = c.digest;
  assert.equal((await gates.inspect(c, actor)).production.unlocked, true);
  await gates.decide(c, "production", "rejected", actor);
  await assert.rejects(gates.decide(c, "production", "approved", actor), {
    status: 409,
  });
  assert.equal(data.size, 4);
});

test("Only the prepared component build and digest can be approved", async () => {
  const digest = "sha256:" + "1".repeat(64);
  const candidate = {build:"run-a",digest,application:"shop",component:"weights",snapshot:"review"};
  const cfg = {ns:"demo",application:"shop",component:"weights",api:async path =>
    path.endsWith("/candidate-run-a") ? {immutable:true,data:candidate} : null};
  const gates = service(cfg);
  assert.equal(await gates.candidate("run-b",digest),null);
  assert.deepEqual(await gates.candidate("run-a",digest),candidate);
  await assert.rejects(gates.candidate("run-a","sha256:"+"2".repeat(64)),{status:409});
  await assert.rejects(gates.candidate("run-a","latest"),{status:400});
  await assert.rejects(service({...cfg,component:"other"}).candidate("run-a",digest),{status:409});
});

test("Evidence policy blocks direct approval on missing, failed or mismatched results", async () => {
  const actor = "user:default/user1", c = { build: "build", digest: "digest", commit: "sha", snapshot: "snap" };
  const checks = Object.fromEntries(["source","image","sbom","acs","acsSignature","conforma"].map(k=>[k,{passed:true}]));
  let evidence;
  const state = new Map();
  const gates = service({ns:"demo", requireEvidence:true, plans:{preprod:"pre"}, approvers:{preprod:[actor],production:[actor]},
    api:async (path,doc) => {
      if(path.endsWith("/configmaps/review-build")) return evidence;
      if(doc) state.set(path+"/"+doc.metadata.name,doc);
      return state.get(path);
    }});
  const approve = () => gates.decide(c,"preprod","approved",actor);
  await assert.rejects(approve,{status:409});
  const record = (report) => ({immutable:true,data:{report:JSON.stringify(report)}});
  evidence = record({...c,checks:{...checks,conforma:{passed:false}}});
  await assert.rejects(approve,{status:409});
  evidence = record({...c,commit:"other",checks});
  await assert.rejects(approve,{status:409});
  assert.equal(state.size,0);
  const legacy = {...checks};
  delete legacy.acsSignature;
  evidence = record({...c,checks:legacy});
  await assert.rejects(approve,{status:409});
  evidence = record({...c,checks});
  await approve();
  assert.equal(state.size,2);
});

test("Preprod needs a successful live validation of the selected Dev digest", async () => {
  const actor = "user:default/user1";
  const digest = "sha256:"+"a".repeat(64);
  const c = {build:"dev-build", commit:"sha", digest, snapshot:"snap", validation:"preprod"};
  const checks = Object.fromEntries(["source","image","sbom","acs","acsSignature","conforma"].map(k=>[k,{passed:true}]));
  const objects = new Map();
  const prefix="/api/v1/namespaces/demo/configmaps/";
  objects.set(prefix+"review-dev-build",{immutable:true,data:{report:JSON.stringify({...c,checks})}});
  const api=async(path,doc)=>{
    if(doc) objects.set(path+"/"+doc.metadata.name,doc);
    return objects.get(path);
  };
  const gate=service({api,ns:"demo",component:"api",requireEvidence:true,plans:{preprod:"pre",production:"prod"},approvers:{preprod:[actor],production:[actor]}});
  const approve=()=>gate.decide(c,"preprod","approved",actor);
  await assert.rejects(approve,{status:409});
  const metadata = {labels:{"konflux-ci.dev/validation-build":c.build}};
  const run = {metadata,spec:{status:"PipelineRunPending",params:[{name:"digest",value:digest}],pipelineRef:{name:"check"}}};
  const base="/apis/tekton.dev/v1/namespaces/demo/pipelineruns/";
  objects.set(prefix+"validation-dev-build",{immutable:true,data:{component:"api",released:"candidate",comparison:"other",releasedDigest:digest,comparisonDigest:digest,pipeline:"check"}});
  objects.set(base+"candidate",run); objects.set(base+"other",run);
  await assert.rejects(approve,{status:409});
  delete run.spec.status;
  run.status={conditions:[{type:"Succeeded",status:"False"}]};
  await assert.rejects(approve,{status:409});
  run.status.conditions[0].status="True";
  await assert.rejects(gate.decide({...c,digest:"other"},"preprod","approved",actor),{status:409});
  await approve();
});

test("A Preprod pass never substitutes for Production validation or manual approval", async () => {
  const {validationName}=require("../workflow.cjs");
  const actor="user:default/user1", digest="sha256:"+"a".repeat(64);
  const candidate={build:"build-demo",commit:"abc",snapshot:"review",digest,validation:"workflow"};
  const data=new Map();
  const api=async(path,body)=>{
    if (body) data.set(path+"/"+body.metadata.name,body);
    return data.get(path);
  };
  const gates=service({api,ns:"demo",component:"api",application:"demo",requireEvidence:true,
    plans:{preprod:"pre",production:"prod"},approvers:{preprod:[actor],production:[actor]}});
  const checks=Object.fromEntries(["source","image","sbom","acs","acsSignature"].map(k=>[k,{passed:true}]));
  data.set("/api/v1/namespaces/demo/configmaps/review-build-demo",{immutable:true,data:{report:JSON.stringify({...candidate,checks})}});
  function result(stage,status,target=digest) {
    const run={metadata:{labels:{"konflux-ci.dev/validation-build":candidate.build,"konflux-ci.dev/stage":stage}},
      spec:{pipelineRef:{name:"demo-validate-provenance"},params:[{name:"digest",value:target}]},
      status:{conditions:[{type:"Succeeded",status}]}};
    data.set("/apis/tekton.dev/v1/namespaces/demo/pipelineruns/"+validationName(candidate.build,stage),run);
  }
  const approve=stage=>gates.decide(candidate,stage,"approved",actor);
  result("preprod","True");
  await approve("preprod");
  const pre=data.get("/apis/appstudio.redhat.com/v1alpha1/namespaces/demo/releases/build-demo-preprod");
  pre.status={conditions:[{type:"Released",status:"True"}]};
  await assert.rejects(approve("production"),{status:409});
  result("production","False");
  await assert.rejects(approve("production"),{status:409});
  result("production","True","sha256:"+"c".repeat(64));
  await assert.rejects(approve("production"),/does not match/);
  result("production","True");
  assert.equal(data.has("/apis/appstudio.redhat.com/v1alpha1/namespaces/demo/releases/build-demo-production"),false);
  await approve("production");
});
