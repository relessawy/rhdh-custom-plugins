import React, { PropsWithChildren, useEffect, useState } from 'react';
import { Entity, stringifyEntityRef } from '@backstage/catalog-model';
import { useApi } from '@backstage/core-plugin-api';
import { catalogApiRef, EntityProvider, useEntity } from '@backstage/plugin-catalog-react';
import { useTheme } from '@material-ui/core/styles';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { TopologyRollout } from './TopologyRollout';

function environments(entity: Entity) {
  return (entity.metadata.links ?? []).flatMap(link => {
    const title = /^(.+) pod topology$/i.exec(link.title ?? '')?.[1];
    if (!title) return [];
    try {
      const url = new URL(link.url, window.location.origin);
      const parts = /^\/catalog\/([^/]+)\/component\/([^/]+)\/topology\/?$/.exec(url.pathname);
      if (!parts || url.origin !== window.location.origin) return [];
      return [{ title, key: title.toLowerCase(), path: url.pathname,
        ref: 'component:' + parts[1] + '/' + parts[2] }];
    } catch {
      return [];
    }
  });
}

function StageTopology({ entityRef, children }: PropsWithChildren<{ entityRef: string }>) {
  const catalog = useApi(catalogApiRef);
  const [entity, setEntity] = useState<Entity>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    catalog.getEntityByRef(entityRef).then(result => {
      if (active) {
        setEntity(result);
        setError(!result);
      }
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [catalog, entityRef]);
  if (error) return <p role="alert">Unable to load the catalog component for this environment.</p>;
  if (!entity) return <p role="status">Loading environment…</p>;
  return <EntityProvider entity={entity}>{children}</EntityProvider>;
}

// Only the contents of the Topology tab use the environment entity.
export function TopologyEnvironmentContext({ children }: PropsWithChildren<{}>) {
  const { entity } = useEntity();
  const { search } = useLocation();
  const theme = useTheme();
  const stages = environments(entity);
  const current = stages.find(stage => stage.ref === stringifyEntityRef(entity));
  const parent = stages.find(stage => stage.ref === entity.spec?.subcomponentOf);
  if (stages.length < 2 || !current) return <>{children}</>;
  const query = new URLSearchParams(search);
  function toStage(key: string, path: string) {
    const params = new URLSearchParams(query);
    params.set('environment', key);
    return { pathname: path, search: params.toString() };
  }
  if (parent) return <Navigate replace to={toStage(current.key, parent.path)}/>;
  const selected = stages.find(stage => stage.key === query.get('environment')) ?? current;
  return <>
    <nav aria-label="Topology environment" style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8,padding:'12px 0'}}>
      <strong style={{marginRight:4}}>Environment</strong>
      {stages.map(stage => {
        const active = selected.ref === stage.ref;
        return <Link key={stage.ref} to={toStage(stage.key, current.path)} aria-current={active ? 'page' : undefined}
          style={{padding:'7px 16px',borderRadius:6,border:'1px solid currentColor',fontWeight:active ? 700 : 500,
            textDecoration:'none',background:active ? theme.palette.primary.main : 'transparent',
            color:active ? theme.palette.getContrastText(theme.palette.primary.main) : theme.palette.text.primary}}>
          {stage.title}
        </Link>;
      })}
    </nav>
    {selected.ref === current.ref ? children :
      <StageTopology key={selected.ref} entityRef={selected.ref}>{children}</StageTopology>}
  </>;
}

export function TopologyEnvironments() {
  const { entity } = useEntity();
  return environments(entity).length >= 2 ? <TopologyRollout/> : null;
}
