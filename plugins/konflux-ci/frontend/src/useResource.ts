import { useEffect, useState } from "react";
import { discoveryApiRef, fetchApiRef, useApi } from "@backstage/core-plugin-api";

import { useEntity } from "@backstage/plugin-catalog-react";

export function useReaderPath() {
  const { entity } = useEntity();
  const name = entity.metadata.annotations?.["konflux-ci.dev/reader"];
  return name && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
    ? "/konflux-ci-" + name + "/"
    : "/konflux-ci/";
}

export function useResource<T>(path: string, poll = false, plugin = "proxy") {
  const reader = useReaderPath();
  const discovery = useApi(discoveryApiRef),
    client = useApi(fetchApiRef);
  const resourceKey = plugin + reader + path;
  const [result, set] = useState<{ path: string; data?: T; error?: string }>({
    path: "",
  });
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    if (!path) return;
    async function load() {
      try {
        const root = await discovery.getBaseUrl(plugin);
        const r = await client.fetch(root + (plugin === "proxy" ? reader : "/") + path);
        if (!r.ok)
          throw Error(
            r.status === 404
              ? "No longer retained or not yet published."
              : "Request failed (" + r.status + ").",
          );
        const data = await r.json();
        if (active) set({ path: resourceKey, data });
      } catch (e) {
        if (active)
          set({ path: resourceKey, error: String(e instanceof Error ? e.message : e) });
      }
      if (active && poll) timer = setTimeout(load, 5000);
    }
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, poll, plugin, discovery, client, reader, resourceKey]);
  return result.path === resourceKey ? result : { path };
}
