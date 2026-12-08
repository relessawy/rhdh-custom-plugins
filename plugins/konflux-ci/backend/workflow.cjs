const { createHash } = require("node:crypto");
const digestPattern = /^sha256:[a-f0-9]{64}$/;
function validationName(build, stage) {
  return (
    "cv-" +
    createHash("sha256").update(build).digest("hex").slice(0, 20) +
    "-" +
    stage
  );
}
function validationState(run, build, stage, digest, pipeline) {
  if (!run) return "Waiting";
  const labels = run.metadata.labels || {};
  if (
    labels["konflux-ci.dev/validation-build"] !== build ||
    labels["konflux-ci.dev/stage"] !== stage ||
    run.spec.pipelineSpec ||
    run.spec.pipelineRef?.name !== pipeline ||
    run.spec.params?.length !== 1 ||
    run.spec.params[0].name !== "digest" ||
    run.spec.params[0].value !== digest ||
    !digestPattern.test(digest)
  )
    throw Error("Validation does not match the selected candidate");
  const condition = run.status?.conditions?.find((c) => c.type === "Succeeded");
  return condition?.status === "True"
    ? "Passed"
    : condition?.status === "False"
    ? "Failed"
    : "Running";
}
module.exports = { validationName, validationState };
