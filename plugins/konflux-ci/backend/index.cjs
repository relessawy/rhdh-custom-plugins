const {
  createBackendPlugin,
  coreServices,
} = require("@backstage/backend-plugin-api");
const https = require("node:https");
const fs = require("node:fs");
const express = require("express");
const { service, problem } = require("./gates.cjs");
const { validations } = require("./validation.cjs");
function api(path, body, method) {
  const dir = "/var/run/secrets/kubernetes.io/serviceaccount/";
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: "kubernetes.default.svc",
        path,
        method: method || (body ? "POST" : "GET"),
        ca: fs.readFileSync(dir + "ca.crt"),
        headers: {
          Authorization:
            "Bearer " + fs.readFileSync(dir + "token", "utf8").trim(),
          "Content-Type": method === "PATCH" ? "application/json-patch+json" : "application/json",
        },
      },
      (res) => {
        let bytes = "";
        res.setEncoding("utf8");
        res.on("data", (b) => (bytes += b));
        res.on("error", reject);
        res.on("end", () => {
          if (res.statusCode === 404 && !body) return resolve(null);
          if (res.statusCode >= 300)
            return reject(
              Object.assign(
                new Error("Release API returned HTTP " + res.statusCode),
                { status: res.statusCode === 409 ? 409 : 502 },
              ),
            );
          try {
            resolve(JSON.parse(bytes));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.setTimeout(15000, () =>
      req.destroy(new Error("Release API timed out")),
    );
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
module.exports.default = createBackendPlugin({
  pluginId: "konflux-approvals",
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        config: coreServices.rootConfig,
      },
      async init({ httpRouter, httpAuth, config }) {
        const router = express.Router();
        const cfg = config.getOptionalConfig("konfluxApprovals");
        if (cfg) {
          const createGates = cfg => service({
            api,
            ns: cfg.getString("namespace"),
            application: cfg.getString("application"),
            component: cfg.getString("component"),
            requireEvidence: cfg.getOptionalBoolean("requireEvidence") ?? false,
            plans: {
              preprod: cfg.getString("preprod.plan"),
              production: cfg.getString("production.plan"),
            },
            approvers: {
              preprod: cfg.getStringArray("preprod.users"),
              production: cfg.getStringArray("production.users"),
            },
          });
          const primary = createGates(cfg);
          const profiles = new Map();
          for (const profile of config.getOptionalConfigArray("konfluxApprovalProfiles") || []) {
            const gates = createGates(profile);
            for (const build of profile.getStringArray("builds")) {
              if (profiles.has(build)) throw Error("Duplicate approval profile for build " + build);
              profiles.set(build, { gates, cfg: profile });
            }
          }
          async function handle(req, res) {
            try {
              const credentials = await httpAuth.credentials(req, {
                allow: ["user"],
              });
              const actor = credentials.principal.userEntityRef;
              const { build, digest, stage, decision } = req.params;
              const gates = profiles.get(build)?.gates || primary;
              const candidate = await gates.candidate(build, digest);
              if (!candidate && req.method === "POST")
                problem(409, "Build has not been qualified for approval");
              const states = candidate
                ? req.method === "GET"
                  ? await gates.inspect(candidate, actor)
                  : await gates.decide(candidate, stage, decision, actor)
                : null;
              res.set("Cache-Control", "no-store").json({ stages: states, report: candidate ? await gates.review(candidate, req.query.stage === "production" ? "production" : "preprod") : null });
            } catch (e) {
              res
                .status(
                  e.status || (e.name === "AuthenticationError" ? 401 : 503),
                )
                .json({
                  error: e.status ? e.message : "Approval service unavailable",
                });
            }
          }
          async function validate(req, res) {
            try {
              const {principal} = await httpAuth.credentials(req, {allow:["user"]});
              const slot = req.params.slot;
              const scope = profiles.get(req.params.build)?.cfg || cfg;
              if (req.method === "POST") {
                if (!["released","comparison"].includes(slot)) problem(400,"Unknown validation");
                if (!scope.getStringArray("preprod.users").includes(principal.userEntityRef))
                  problem(403,"Validation requires a Preprod reviewer");
              }
              const runs = await validations(api,scope.getString("namespace"),req.params.build,scope.getString("component"),slot);
              res.set("Cache-Control","no-store").json(runs);
            } catch (e) {
              res.status(e.status || 503).json({error:e.status ? e.message : "Validation unavailable"});
            }
          }
          router.get("/validations/:build",validate);
          router.post("/validations/:build/:slot",validate);
          router.get("/gates/:build/:digest", handle);
          router.post("/gates/:build/:digest/:stage/:decision", handle);
        }
        require("./store-fleet.cjs").mountStoreFleet(router, api, httpAuth);
        httpRouter.use(router);
      },
    });
  },
});
