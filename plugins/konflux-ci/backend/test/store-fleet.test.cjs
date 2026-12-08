const test = require('node:test');
const assert = require('node:assert/strict');
const {mountStoreFleet} = require('../store-fleet.cjs');

async function decision(action,phase,actor='user:default/kate.wilson',requestRun='current') {
  const writes=[];
  const report={run:'current',plan:'approved-config',phase};
  const api=async(path,patch)=>{
    if(patch){writes.push(patch);return;}
    return path.endsWith('status') ? {data:{report:JSON.stringify(report)}} :
      {metadata:{resourceVersion:'17'},data:{run:'current'}};
  };
  let post;
  mountStoreFleet({get(){},post(path,handler){post=handler;}},api,{credentials:async()=>({principal:{userEntityRef:actor}})});
  const res={code:200,status(s){this.code=s;return this;},end(){},set(){return this;},json(){}};
  await post({method:'POST',params:{action,run:requestRun,plan:'approved-config'}},res);
  return {status:res.code,writes};
}
test('A retry is held until capacity has synced and records only the retry decision',async()=>{
  assert.deepEqual(await decision('retry','Capacity correction required'),{status:409,writes:[]});
  const result=await decision('retry','Ready to retry');
  assert.equal(result.status,200);
  assert.deepEqual(result.writes.flat().filter(x=>x.op==='add').map(x=>x.path),['/data/retry']);
});
test('A repair is bound to the signed-in approver, run and repair phase',async()=>{
  assert.equal((await decision('restore','Capacity correction required','user:default/alex.morgan')).status,403);
  assert.equal((await decision('restore','Capacity correction required',undefined,'previous')).status,409);
  assert.equal((await decision('restore','Ready to retry')).status,409);
  assert.equal((await decision('restore','Capacity correction required')).status,200);
});
