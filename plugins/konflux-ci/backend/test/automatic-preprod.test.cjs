const test = require("node:test");
const assert = require("node:assert/strict");
const { service } = require("../gates.cjs");

test("Automatic Preprod unlocks only a successful matching release for the designated pilot reviewer", async () => {
  const actor = "user:default/kate.wilson";
  const candidate = { build: "store-build", snapshot: "store-snapshot", preprodMode: "automatic" };
  const release = { metadata: { name: "store-build-preprod" }, spec: { releasePlan: "preprod-plan", snapshot: candidate.snapshot },
    status: { conditions: [{ type: "Released", status: "False" }] } };
  const gates = service({
    api: async path => path.endsWith("/releases/store-build-preprod") ? release : null,
    ns: "store", plans: { preprod: "preprod-plan", production: "pilot-plan" },
    approvers: { preprod: [], production: [actor] },
  });
  assert.equal((await gates.inspect(candidate, actor)).production.unlocked, false);
  release.status.conditions[0].status = "True";
  assert.equal((await gates.inspect(candidate, actor)).production.unlocked, true);
  assert.equal((await gates.inspect(candidate, "user:default/alex.morgan")).production.allowed, false);
  assert.equal((await gates.inspect({ ...candidate, preprodMode: undefined }, actor)).production.unlocked, false);
  release.spec.snapshot = "different-snapshot";
  await assert.rejects(gates.inspect(candidate, actor), { status: 409 });
});
