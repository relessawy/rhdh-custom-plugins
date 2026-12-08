const {problem} = require("./gates.cjs");
const safe = /^[a-z0-9][-a-z0-9]{0,62}$/;
async function validations(api, ns, build, component, start) {
  if (!safe.test(build)) problem(400, "Invalid build");
  const cm = await api("/api/v1/namespaces/"+ns+"/configmaps/validation-"+build);
  if (!cm) {
    if (start) problem(404, "No validation staged");
    return [];
  }
  if (!cm.immutable || cm.data.component !== component) problem(409, "Invalid validation configuration");
  const runs = [];
  for (const slot of ["released","comparison"]) {
    const name = cm.data[slot];
    if (!safe.test(name)) problem(409, "Invalid validation run");
    const path = "/apis/tekton.dev/v1/namespaces/"+ns+"/pipelineruns/"+name;
    const run = await api(path);
    const digest = run?.spec?.params?.find(p=>p.name==="digest")?.value;
    if (run?.metadata.labels?.["konflux-ci.dev/validation-build"] !== build ||
        run.spec.pipelineRef?.name !== cm.data.pipeline || run.spec.pipelineSpec ||
        digest !== cm.data[slot+"Digest"] || !/^sha256:[a-f0-9]{64}$/.test(digest))
      problem(409, "Validation run does not match the staged candidate");
    const pending = run.spec.status === "PipelineRunPending";
    const condition = run.status?.conditions?.find(c=>c.type==="Succeeded");
    const state = pending ? "Ready" : condition?.status==="True" ? "Passed" : condition?.status==="False" ? "Failed" : "Running";
    if (start===slot && pending) {
      if (slot==="comparison" && runs[0]?.state!=="Passed") problem(409,"Validate the released image first");
      await api(path, [{op:"test",path:"/metadata/resourceVersion",value:run.metadata.resourceVersion},
        {op:"test",path:"/spec/status",value:"PipelineRunPending"},{op:"remove",path:"/spec/status"}], "PATCH");
    }
    runs.push({slot,name,digest,state:start===slot && pending ? "Running" : state});
  }
  return runs;
}
module.exports={validations};
