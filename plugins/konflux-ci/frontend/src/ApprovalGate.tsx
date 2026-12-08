import React, { useEffect, useState } from "react";
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from "@backstage/core-plugin-api";
import {ReleaseReview, Review} from "./ReleaseReview";
type Gate = {
  decision?: "approved" | "rejected";
  actor?: string;
  time?: string;
  unlocked: boolean;
  allowed: boolean;
  submitted: boolean;
};
type Stage = "preprod" | "production";
type Decision = "approved" | "rejected";
export function ApprovalGate({
  build,
  digest,
  stage,
}: {
  build: string;
  digest: string;
  stage: Stage;
}) {
  const discovery = useApi(discoveryApiRef),
    client = useApi(fetchApiRef);
  const [gate, setGate] = useState<Gate | null>(null);
  const [report, setReport] = useState<Review | null>(null);
  const [choice, setChoice] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const path =
    "/gates/" + encodeURIComponent(build) + "/" + encodeURIComponent(digest);
  useEffect(() => {
    setGate(null); setChoice(null); setReport(null);
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const res = await client.fetch(
          (await discovery.getBaseUrl("konflux-approvals")) + path + "?stage=" + stage,
        );
        if (!res.ok)
          throw Error("Approval status unavailable (" + res.status + ").");
        const result = await res.json();
        if (active) {
          setReport(result.report || null);
          setError("");
          setGate(result.stages?.[stage] || null);
        }
      } catch (e) {
        if (active) setGate(null);
        if (active) setError(String(e instanceof Error ? e.message : e));
      }
      if (active) timer = setTimeout(load, 5000);
    }
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, stage, client, discovery]);
  async function submit(decision: Decision) {
    setBusy(true);
    setError("");
    try {
      const res = await client.fetch(
        (await discovery.getBaseUrl("konflux-approvals")) +
          path +
          "/" +
          stage +
          "/" +
          decision,
        { method: "POST" },
      );
      const data = await res.json();
      if (!res.ok)
        throw Error(data.error || "Decision failed (" + res.status + ").");
      setGate(data.stages[stage]);
      setChoice(null);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }
  const label = stage === "preprod" ? "Preprod" : "Production";
  return (
    <div aria-label={label + " approval"}>
      {error && <p role="alert">{error}</p>}
      {gate && (
        <>
          {report && (stage === "preprod" || gate.unlocked) && <ReleaseReview report={report}/>}
          <p>
            {gate.decision ? (
              <>
                {gate.decision === "approved" ? "Approved" : "Rejected"} by{" "}
                {gate.actor} · {new Date(gate.time!).toLocaleString()}
              </>
            ) : gate.unlocked ? (
              "Awaiting approval"
            ) : (
              "Waiting for successful Preprod release"
            )}
          </p>
          {gate.allowed && gate.unlocked && !gate.decision && !choice && (
            <>
              <button disabled={Boolean(report?.blocked.length)} onClick={() => setChoice("approved")}>
                Approve {label}
              </button>{" "}
              <button onClick={() => setChoice("rejected")}>Reject</button>
            </>
          )}
          {choice && !gate.decision && (
            <div>
              <p>
                {choice === "approved" ? "Deploy" : "Reject"}{" "}
                <code>{digest.slice(0, 19)}…</code> for {label}?
              </p>
              <button disabled={busy} onClick={() => submit(choice)}>
                {busy
                  ? "Saving…"
                  : "Confirm " +
                    (choice === "approved" ? "approval" : "rejection")}
              </button>{" "}
              <button disabled={busy} onClick={() => setChoice(null)}>
                Cancel
              </button>
            </div>
          )}
          {gate.allowed && gate.decision === "approved" && !gate.submitted && (
            <button disabled={busy} onClick={() => submit("approved")}>
              Retry release submission
            </button>
          )}
        </>
      )}
    </div>
  );
}
