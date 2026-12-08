const {test}=require("node:test");
const assert=require("node:assert/strict");
Object.assign(process.env,{NAMESPACE:"dev",COMPONENT:"api",APPLICATION:"app",CONFORMA_PIPELINE:"policy",
  WORKFLOW_SINCE:"2026-11-01",IMAGE_REPOSITORY:"registry/dev/api",PREPROD_RELEASE_PLAN:"pre",
  VALIDATOR_ACCOUNT:"validator",PREPROD_ARGO_PATH:"/argo",PREPROD_DEPLOYMENT_PATH:"/deployment"});
const {reconcile}=require("../workflow-controller.cjs");
const {validationName}=require("../workflow.cjs");
test("Automatic validation survives replay and waits for a successful release, Argo and the serving digest",async()=>{
  const digest="sha256:"+"a".repeat(64);
  const store=new Map(),created=[];
  const runPath="/apis/tekton.dev/v1/namespaces/dev/pipelineruns";
  const build={metadata:{name:"build-a",creationTimestamp:"2026-12-01",labels:{"pipelinesascode.tekton.dev/sha":"abcd"},
    annotations:{}},status:{conditions:[{type:"Succeeded",status:"True"}],results:[
      {name:"IMAGE_DIGEST",value:digest},{name:"IMAGE_URL",value:"registry/dev/api:abcd"}]}};
  const request=async(path,body)=>{
    if(body){assert.equal(path,runPath);created.push(body.metadata.labels["konflux-ci.dev/stage"]);store.set(path+"/"+body.metadata.name,body);return body;}
    return store.get(path);
  };
  const tick=()=>reconcile(build,request);
  await tick();
  assert.deepEqual(created,[]);
  build.metadata.annotations["chains.tekton.dev/signed"]="true";
  await tick();await tick();
  assert.deepEqual(created,["preprod"]);
  const check=store.get(runPath+"/"+validationName("build-a","preprod"));
  check.status={conditions:[{type:"Succeeded",status:"True"}]};
  await tick();
  const release={metadata:{annotations:{"konflux-ci.dev/digest":digest}},spec:{releasePlan:"pre"},status:{conditions:[{type:"Released",status:"True"}]}};
  store.set("/apis/appstudio.redhat.com/v1alpha1/namespaces/dev/releases/build-a-preprod",release);
  store.set("/argo",{status:{sync:{status:"Synced"},health:{status:"Healthy"}}});
  const dep={metadata:{generation:2},spec:{replicas:1,template:{spec:{containers:[{name:"api",image:"previous"}]}}},
    status:{observedGeneration:2,readyReplicas:1,availableReplicas:1,updatedReplicas:1}};
  store.set("/deployment",dep);await tick();
  assert.deepEqual(created,["preprod"]);
  dep.spec.template.spec.containers[0].image="registry/dev/api@"+digest;
  await tick();await tick();
  assert.deepEqual(created,["preprod","production"]);
});
