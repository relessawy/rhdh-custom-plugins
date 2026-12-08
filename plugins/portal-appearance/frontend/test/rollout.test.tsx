import assert from 'node:assert/strict';
import test from 'node:test';
import {describeRollout} from '../src/rollout';

test('uses stage and owner identity, and numeric revisions even when a rollout reuses an older ReplicaSet',()=>{
  function resource(name:string,uid:string,owner:string,revision:string,namespace='production'){
    return {metadata:{name,uid,namespace,creationTimestamp:'2026-11-25T05:50:00Z',ownerReferences:[{uid:owner}],
      annotations:{'deployment.kubernetes.io/revision':revision}}};
  }
  const groups=[
    {type:'deployments',resources:[resource('api','dep','','10')]},
    {type:'replicasets',resources:[resource('api-old','old','dep','9'),resource('api-new','new','dep','10'),resource('db','db','database','20')]},
    {type:'pods',resources:[resource('api-before','p1','old',''),resource('api-after','p2','new',''),resource('other-stage','p3','new','','preprod')]}
  ];
  const data=describeRollout(groups,'production','api');
  assert.equal(data?.previous?.revision,9);
  assert.equal(data?.current.revision,10);
  assert.deepEqual(data?.current.pods.map(p=>p.name),['api-after']);
});
