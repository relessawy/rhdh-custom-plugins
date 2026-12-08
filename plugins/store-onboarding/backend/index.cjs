const { createBackendModule, coreServices } = require('@backstage/backend-plugin-api');
const { createTemplateAction, scaffolderActionsExtensionPoint } = require('@backstage/plugin-scaffolder-node');
const https = require('node:https');
const fs = require('node:fs');
const base = '/api/v1/namespaces/retail-store-requests/configmaps';
const sa = '/var/run/secrets/kubernetes.io/serviceaccount/';
const keys = ['application','purpose','owner','blueprint','pathway','profile','storage','criterion'];
function review(input) {
  const fields = {};
  for (const key of keys) {
    const value = input[key];
    if (typeof value !== 'string' || !value.trim() || value.length > 300) throw Error('Invalid request field: '+key);
    fields[key] = value;
  }
  return fields;
}
function kube(method, path, data, plainText = false) {
  return new Promise((resolve,reject) => {
    const req = https.request({hostname:'kubernetes.default.svc', path, method,
      ca:fs.readFileSync(sa+'ca.crt'), headers:{authorization:'Bearer '+fs.readFileSync(sa+'token','utf8').trim(),
        'content-type':method==='PATCH'?'application/json-patch+json':'application/json'}},res=>{
          let value='';res.setEncoding('utf8');res.on('data', chunk=>value+=chunk);
          res.on('end',()=>res.statusCode>=300?reject(Object.assign(Error('Request store returned HTTP '+res.statusCode),{status:res.statusCode})):resolve(plainText ? value : JSON.parse(value)));
          res.on('error',reject);
    });
    req.setTimeout(15000,()=>req.destroy(Error('Request store timed out')));
    req.on('error',reject);req.end(data?JSON.stringify(data):undefined);
  });
}
function recordName(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid request identifier');
  return 'store-'+id;
}
module.exports.default = createBackendModule({pluginId:'scaffolder',moduleId:'retail-store-onboarding',register(env){
  env.registerInit({deps:{actions:scaffolderActionsExtensionPoint,auth:coreServices.auth,discovery:coreServices.discovery},async init({actions,auth,discovery}){
    async function actor(ctx) {
      const creds=await ctx.getInitiatorCredentials();
      if (!auth.isPrincipal(creds,'user')) throw Error('Sign in to submit a decision or request');
      return creds.principal.userEntityRef;
    }
    actions.addActions(createTemplateAction({
      id: 'retail:store:validate-vendor',
      description: 'Run the Store Preprod policy for the pinned external image',
      async handler(ctx) {
        const user = await actor(ctx);
        if (!['user:default/kate.wilson', 'user:default/alex.morgan'].includes(user)) {
          throw Error('Sign in as a designated Store presenter');
        }
        const namespace = 'retail-store-preprod';
        const runs = '/apis/tekton.dev/v1/namespaces/' + namespace + '/pipelineruns/';
        let name;
        for (let i = 1; i <= 5; i++) {
          const candidate = 'vendor-preprod-intake-' + String(i).padStart(2, '0');
          const run = await kube('GET', runs + candidate);
          if (run.spec.status !== 'PipelineRunPending') continue;
          try {
            await kube('PATCH', runs + candidate, [
              {op:'test',path:'/spec/status',value:'PipelineRunPending'},
              {op:'remove',path:'/spec/status'},
            ]);
          } catch (error) {
            if (error.status === 409 || error.status === 422) continue;
            throw error;
          }
          name = candidate;
          break;
        }
        if (!name) throw Error('All staged vendor checks have run.');
        ctx.logger.info('Conforma is evaluating the vendor image for Store Preprod. Run: ' + name);
        const deadline = Date.now() + 11 * 60 * 1000;
        while (Date.now() < deadline) {
          if (ctx.signal?.aborted) throw Error('Stopped watching the validation');
          const run = await kube('GET', runs + name);
          const outcome = run.status?.conditions?.find(c => c.type === 'Succeeded');
          if (outcome && ['False','True'].includes(outcome.status)) {
            const child = run.status.childReferences?.find(t => t.pipelineTaskName === 'conforma');
            if (child) {
              const log = await kube('GET','/api/v1/namespaces/' + namespace + '/pods/' +
                child.name + '-pod/log?container=step-validate', undefined, true);
              for (const line of log.split('\n')) {
                if (/^ImageRef:|\[Violation\]|^\s*Reason:/.test(line)) ctx.logger.info(line.trim());
              }
            }
            if (outcome.status === 'False') {
              const skipped = run.status.skippedTasks?.some(t => t.name === 'promote-to-preprod');
              throw Error(skipped ? 'Automatic promotion to Preprod was blocked. The promotion task was skipped.' : outcome.message);
            }
            ctx.logger.info(outcome.message);
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
        throw Error('Timed out waiting for the vendor validation result');
      },
    }));
    actions.addActions(createTemplateAction({id:'retail:store:notify',description:'Notify the designated hosting approver',async handler(ctx){
      const id=recordName(ctx.input.requestId);
      const record=await kube('GET',base+'/'+id);
      if(record.data.requester!==await actor(ctx)) throw Error('Only the requester can send the review notification');
      const details=JSON.parse(record.data.details);
      const link='/create/templates/default/review-store-capacity?formData='+encodeURIComponent(JSON.stringify({requestId:ctx.input.requestId,...details}));
      const endpoint=await discovery.getBaseUrl('notifications');
      const {token}=await auth.getPluginRequestToken({onBehalfOf:await auth.getOwnServiceCredentials(),targetPluginId:'notifications'});
      const response=await fetch(endpoint+'/notifications',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({recipients:{type:'entity',entityRef:['user:default/kate.wilson']},payload:{title:'Review initial capacity for '+details.application,
        description:details.profile+' · PostgreSQL '+details.storage,link,severity:'normal',scope:id}})});
      if(!response.ok) throw Error('Hosting notification returned HTTP '+response.status);
    }}),createTemplateAction({id:'retail:store:request',description:'Record an initial capacity request',async handler(ctx){
      const requester=await actor(ctx), id=ctx.task.id, name=recordName(id), details=review(ctx.input);
      const encoded=JSON.stringify(details);
      const record={apiVersion:'v1',kind:'ConfigMap',metadata:{name,labels:{'retail.demo/type':'store-request'}},
        data:{requester,details:encoded,status:'Awaiting sizing approval',created:new Date().toISOString()}};
      try {await kube('POST',base,record);}catch(e){
        if(e.status!==409)throw e;
        const existing=await kube('GET',base+'/'+name);
        if(existing.data.requester!==requester||existing.data.details!==encoded)throw Error('Request conflicts with existing submission');
      }
      const formData=encodeURIComponent(JSON.stringify({requestId:id,...details}));
      ctx.output('requestId',id);
      ctx.output('reviewLink','/create/templates/default/review-store-capacity?formData='+formData);
    }}),createTemplateAction({id:'retail:store:decide',description:'Decide on the exact initial capacity request shown in Review',async handler(ctx){
      const reviewer=await actor(ctx);
      if(reviewer!=='user:default/kate.wilson') throw Error('Only the designated Retail hosting approver may decide');
      const name=recordName(ctx.input.requestId), path=base+'/'+name;
      const rec=await kube('GET',path);
      const encoded=JSON.stringify(review(ctx.input));
      if(rec.data.requester===reviewer||rec.data.details!==encoded)throw Error('Review the original submitted request');
      const choice=ctx.input.decision;
      if(!['Approve provisioning','Request changes'].includes(choice))throw Error('Invalid decision');
      const status=choice==='Approve provisioning'?'Approved':'Changes requested';
      const note=String(ctx.input.feedback||'').trim();
      if(note.length>500||(status==='Changes requested'&&!note))throw Error('Provide a short explanation for requested changes');
      if(rec.data.status===status&&rec.data.reviewer===reviewer&&rec.data.feedback===note)return;
      if(rec.data.status!=='Awaiting sizing approval')throw Error('This request already has a decision');
      await kube('PATCH',path,[{op:'test',path:'/metadata/resourceVersion',value:rec.metadata.resourceVersion},
        {op:'replace',path:'/data/status',value:status},{op:'add',path:'/data/reviewer',value:reviewer},
        {op:'add',path:'/data/feedback',value:note},{op:'add',path:'/data/decided',value:new Date().toISOString()}]);
    }}));
  }});
}});
