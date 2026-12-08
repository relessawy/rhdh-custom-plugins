const test = require("node:test");
const assert = require("node:assert/strict");
const {validations} = require("../validation.cjs");
test("Production evidence replay uses two distinct, ordered validation runs", async () => {
  const build="build-a", digest="sha256:"+"a".repeat(64), other="sha256:"+"b".repeat(64);
  const config={immutable:true,data:{component:"api",pipeline:"check",released:"trusted",comparison:"earlier",releasedDigest:digest,comparisonDigest:other}};
  let passed=false, writes=[];
  async function api(path,body,method) {
    if(path.includes("/configmaps/"))return config;
    if(method==="PATCH"){writes.push({path,body});return {};}
    const trusted=path.endsWith("/trusted");
    return {metadata:{labels:{"konflux-ci.dev/validation-build":build},resourceVersion:"25"},
      spec:{status:trusted&&passed?undefined:"PipelineRunPending",pipelineRef:{name:"check"},params:[{name:"digest",value:trusted?digest:other}]},
      status:{conditions:trusted&&passed?[{type:"Succeeded",status:"True"}]:[]}};
  }
  const run=slot=>validations(api,"test",build,"api",slot);
  assert.deepEqual((await run()).map(x=>x.state),["Ready","Ready"]);
  await assert.rejects(run("comparison"),/released image first/);
  assert.equal(writes.length,0);
  assert.equal((await run("released"))[0].state,"Running");
  passed=true;
  assert.equal((await run("comparison"))[1].state,"Running");
  assert.deepEqual(writes.map(x=>x.path.split("/").pop()),["trusted","earlier"]);
  assert.equal(writes[1].body[1].value,"PipelineRunPending");
});
