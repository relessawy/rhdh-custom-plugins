import React, { useEffect, useRef } from "react";

export type Stage = { name: string; parents: string[] };
type Task = { task: string; name: string; status: string };
const width = 182,
  height = 92,
  dx = 220,
  dy = 108;

function layout(stages: Stage[]) {
  const levels = new Map<string, number>();
  const byName = new Map(stages.map((s) => [s.name, s]));
  function level(name: string): number {
    const known = levels.get(name);
    if (known !== undefined) return known;
    const parents =
      byName.get(name)?.parents.filter((p) => byName.has(p)) || [];
    const n = parents.length ? 1 + Math.max(...parents.map(level)) : 0;
    levels.set(name, n);
    return n;
  }
  const columns: Stage[][] = [];
  stages.forEach((stage) => (columns[level(stage.name)] ||= []).push(stage));
  const rows = Math.max(1, ...columns.map((c) => c.length));
  const points = new Map<string, { x: number; y: number }>();
  columns.forEach((column, i) =>
    column.forEach((stage, j) =>
      points.set(stage.name, {
        x: 8 + i * dx,
        y: 8 + (j + (rows - column.length) / 2) * dy,
      })
    )
  );
  return {
    points,
    w: 16 + (columns.length - 1) * dx + width,
    h: 16 + (rows - 1) * dy + height,
  };
}

export function PipelineGraph({
  stages,
  tasks,
  onLogs,
}: {
  stages: Stage[];
  tasks: Task[];
  onLogs: (name: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const { points, w, h } = layout(stages);
  const running = stages.find((s) =>
    tasks.some((t) => t.task === s.name && t.status === "Running")
  )?.name;
  const activeX = running ? points.get(running)?.x : undefined;
  useEffect(() => {
    const el = frame.current;
    if (
      el &&
      activeX !== undefined &&
      (activeX < el.scrollLeft ||
        activeX + width > el.scrollLeft + el.clientWidth)
    )
      el.scrollLeft = Math.max(0, activeX - el.clientWidth / 2 + width / 2);
  }, [activeX]);
  if (!stages.length) return <p>Waiting for the pipeline definition…</p>;
  return (
    <div
      ref={frame}
      role="region"
      tabIndex={0}
      aria-label="Pipeline graph"
      style={{
        overflowX: "auto",
        marginTop: 12,
        border: "1px solid #82929c55",
        borderRadius: 12,
      }}
    >
      <div style={{ position: "relative", width: w, height: h }}>
        <svg
          aria-hidden="true"
          width={w}
          height={h}
          style={{ position: "absolute" }}
        >
          {stages.flatMap((s) =>
            s.parents.map((p) => {
              const a = points.get(p),
                b = points.get(s.name);
              if (!a || !b) return null;
              const x = a.x + width,
                y = a.y + height / 2,
                m = (x + b.x) / 2;
              return (
                <path
                  key={p + ":" + s.name}
                  d={`M ${x} ${y} H ${m} V ${b.y + height / 2} H ${b.x}`}
                  fill="none"
                  stroke="#80948a"
                  strokeWidth="2"
                />
              );
            })
          )}
        </svg>
        {stages.map((s) => {
          const pos = points.get(s.name)!,
            task = tasks.find((t) => t.task === s.name);
          const state = task?.status || "Waiting";
          const tone =
            state === "Succeeded"
              ? "#358653"
              : state === "Running"
              ? "#2675b7"
              : state === "Failed"
              ? "#cc433d"
              : "#88928e";
          return (
            <div
              key={s.name}
              aria-label={s.name + " " + state}
              style={{
                position: "absolute",
                left: pos.x,
                top: pos.y,
                width,
                height,
                boxSizing: "border-box",
                border: "1px solid #82929c77",
                borderTop: "4px solid " + tone,
                borderRadius: 9,
                padding: "7px 10px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <strong>{s.name}</strong>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span>{state}</span>
                <button
                  disabled={!task}
                  aria-label={"Logs for " + s.name}
                  onClick={() => task && onLogs(task.name)}
                >
                  Logs
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
