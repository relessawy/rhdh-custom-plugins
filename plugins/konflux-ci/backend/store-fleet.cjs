const root = '/api/v1/namespaces/retail-store-preprod/configmaps/';
const approver = 'user:default/kate.wilson';
const phases = {pilot:'Awaiting pilot approval', rollout:'Awaiting rollout approval', restore:'Capacity correction required', retry:'Ready to retry'};

function mountStoreFleet(router, api, httpAuth) {
  async function handle(req, res) {
    try {
      const credentials = await httpAuth.credentials(req, {allow:['user']});
      const actor = credentials.principal.userEntityRef;
      const [state, decisions] = await Promise.all(['fleet-status','fleet-decisions'].map(name => api(root + name)));
      if (!state || !decisions) return res.status(404).end();
      const report = JSON.parse(state.data.report);
      const action = req.params.action;
      if (req.method === 'POST') {
        if (actor !== approver) return res.status(403).end();
        if (!Object.hasOwn(phases,action) || phases[action] !== report.phase ||
            report.run !== req.params.run || report.plan !== req.params.plan ||
            decisions.data.run !== report.run) return res.status(409).json({error:'Refresh and review the current release.'});
        if (!decisions.data[action]) await api(root+'fleet-decisions',[
          {op:'test',path:'/metadata/resourceVersion',value:decisions.metadata.resourceVersion},
          {op:'add',path:'/data/'+action,value:JSON.stringify({actor,plan:report.plan,run:report.run,time:new Date().toISOString()})}
        ],'PATCH');
      }
      res.set('Cache-Control','no-store').json({...report,canDecide:actor===approver,decisions:Object.keys(phases).filter(k=>decisions.data[k])});
    } catch (error) {res.status(error.status || 503).json({error:'Unable to read or record the store rollout decision.'});}
  }
  router.get('/store-fleet', handle);
  router.post('/store-fleet/:run/:plan/:action',handle);
}
module.exports={mountStoreFleet};
