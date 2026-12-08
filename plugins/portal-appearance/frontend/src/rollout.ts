interface Resource {
  metadata: {name: string; uid: string; namespace: string; annotations?: Record<string,string>; ownerReferences?: {uid:string}[]; creationTimestamp: string; deletionTimestamp?: string};
  spec?: {template?: {spec: {containers: {name:string;image:string}[]}}};
  status?: {conditions?: {type:string;status:string}[]; containerStatuses?: {name:string;imageID:string}[]};
}
export interface ResourceGroup {type:string;resources:Resource[]}
export function describeRollout(groups: ResourceGroup[], namespace:string, name:string) {
  const resources = (type:string) => groups.filter(g=>g.type===type).flatMap(g=>g.resources).filter(r=>r.metadata.namespace===namespace);
  const deploy=resources('deployments').find(d=>d.metadata.name===name);
  if (!deploy) return;
  const owned=(child:Resource,parent:Resource)=>child.metadata.ownerReferences?.some(o=>o.uid===parent.metadata.uid);
  const revision=(r:Resource)=>Number(r.metadata.annotations?.['deployment.kubernetes.io/revision']);
  const sets=resources('replicasets').filter(s=>owned(s,deploy)&&revision(s)>0).sort((a,b)=>revision(b)-revision(a));
  const current=sets.find(s=>revision(s)===revision(deploy));
  if (!current) return;
  const previous=sets.find(s=>revision(s)<revision(current));
  const pods=resources('pods').filter(p=>!p.metadata.deletionTimestamp && sets.some(s=>owned(p,s)));
  const summarize=(rs:Resource)=>({
    revision:revision(rs),
    images:rs.spec?.template?.spec.containers.map(c=>c.image)??[],
    pods:pods.filter(p=>owned(p,rs)).map(p=>({
      name:p.metadata.name, created:p.metadata.creationTimestamp,
      ready:p.status?.conditions?.some(c=>c.type==='Ready'&&c.status==='True')??false
    })).sort((a,b)=>b.created.localeCompare(a.created))
  });
  return {previous:previous&&summarize(previous),current:summarize(current)};
}
