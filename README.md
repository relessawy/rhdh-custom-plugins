# RHDH Custom Plugins

Use these Red Hat Developer Hub plugins to follow builds and releases, review supply chain evidence, and connect self-service requests to an approval workflow.

## Custom plugins

| Plugin | Function |
|---|---|
| [Konflux CI](plugins/konflux-ci/README.md) | Follow Tekton tasks and logs, inspect release policy and evidence, and track a selected image digest through promotion |
| [Store Onboarding](plugins/store-onboarding/backend/index.cjs) | RHDH Scaffolder actions for requesting capacity, notifying the approver, recording a decision and validating a vendor image |
| [Jenkins Stage Progress & Logs](plugins/jenkins-stage-progress/README.md) | Extends the community Jenkins experience with pipeline stages, build history and task logs directly in RHDH |
| [Snyk Security](plugins/snyk-security/README.md) | Source, dependency and container-image security status |
| [Splunk Application Logs](plugins/splunk-logs/README.md) | Application request health, error rate and recent errors |
| [Application Overview](plugins/application-health/README.md) | Compact cards for Argo CD, Vault, Jenkins, Snyk, Splunk, SonarQube, PagerDuty and Service Mesh; users can hide, restore, collapse and reorder cards |
| [Vault Health](plugins/vault-health/README.md) | Independent Vault integration-health frontend and backend |
| [ServiceNow Infrastructure](plugins/servicenow-infrastructure/README.md) | Approval-gated environment requests and fulfillment status |
| [Jira Work Items](plugins/jira-work-items/README.md) | Jira issues and permission-controlled workflow actions |
| [Portal Appearance](plugins/portal-appearance/README.md) | Styled entity tabs with product icons, drag ordering and per-user show/hide preferences |

RHDH requires authenticated users, a working catalog and the backend services
specified by each integration. Provider credentials stay in backend Secrets.

## Supply chain and onboarding integrations

**Follow a release.** On the component’s **Konflux CI** tab, select a build to see its Tekton task graph and step logs. Select a promotion stage to inspect its Conforma result, review the approval evidence or open the release pipeline. **Release Configuration** shows how a ReleasePlan matches its ReleasePlanAdmission. **Conforma Policy** shows the configured signature and attestation checks. See the [reader and approval setup](plugins/konflux-ci/README.md) and [example tab configuration](plugins/konflux-ci/examples/frontend-wiring.yaml).

**Inspect evidence.** The Konflux frontend also exports views for Trusted Profile Analyzer (SBOM and findings), Trusted Artifact Signer (Cosign verification and Rekor inclusion), Advanced Cluster Security (scan and policy results), Azure Container Registry (published image) and JFrog Xray (dependency scan). Each view requires its evidence source and RHDH tab configuration. The Store Rollout view tracks pilot approval, rollout batches and retries. See the [evidence views](plugins/konflux-ci/frontend/src/ImageEvidence.tsx) and [store rollout view](plugins/konflux-ci/frontend/src/StoreFleet.tsx).

**Request an application environment.** The [store application template](https://github.com/relessawy/konflux-supply-chain-demo/blob/main/scenarios/retail-edge/onboarding/template.yaml) calls these [custom Scaffolder actions](plugins/store-onboarding/backend/index.cjs). The template starts the Orchestrator workflow after recording the request.

| Action | What happens in RHDH |
|---|---|
| `retail:store:request` | Saves the application details and requested capacity and returns a request ID. |
| `retail:store:notify` | Sends the designated approver a notification linked to the pre-filled review form. |
| `retail:store:decide` | Records the approver’s decision against the original request. |
| `retail:store:validate-vendor` | Starts a staged vendor-image policy check and reports whether promotion was blocked. |

The [companion demo repository](https://github.com/relessawy/konflux-supply-chain-demo) contains the application blueprints, workflows and GitOps examples. Access to that private repository is required to open the template and scenario assets.

## Native and community integrations

Each integration has its own setup guide, package configuration, provider steps,
verification and screenshots. These detailed tabs are separate from compact cards.

| Integration | Setup guide and purpose |
|---|---|
| [Argo CD](integrations/argocd/README.md) | GitOps provider, read access and CD tab |
| [Topology](integrations/topology/README.md) | Kubernetes access, workload mapping and pod logs |
| [SonarQube](integrations/sonarqube/README.md) | Server, Jenkins quality gate and analysis tab |
| [Dynatrace](integrations/dynatrace/README.md) | Tenant OAuth, OpenShift instrumentation and DQL tab |
| [PagerDuty](integrations/pagerduty/README.md) | Service, Dynatrace incident workflow and native tab |
| [Service Mesh / Kiali](integrations/service-mesh/README.md) | Shared mesh, template enrollment and traffic graph |
| [Scorecard](integrations/scorecard/README.md) | Jira/File Check providers, thresholds and readiness tab |

Start with [native installation conventions](integrations/INSTALL.md). These packages
are installed from their configured native/community exports; they are not extra build
commands in `scripts/build.sh`. [Application Overview](plugins/application-health/README.md)
covers compact cards only. Dynatrace, Topology and Scorecard have no custom compact
card in this repository.

## Install the ACME experience on existing RHDH

Use the **prebuilt `acme-portal-experience` Helm chart** for ACME branding, polished
entity tabs and configurable compact overview cards. It embeds the frontend
packages, provides namespace-local package hosting and includes `helm test`.
Installers need only `oc` and Helm, not Node, Python or the demo framework.

Follow the [standard installation quickstart](examples/acme-portal/README.md).
Install the add-on, then connect it through your existing RHDH Helm, GitOps or
Operator configuration. The versioned chart and checksums are available in
[helm/](helm/).

## Build the plugins

Run `bash scripts/build.sh --help` for the eight plugins supported by the shared build. Konflux CI and Store Onboarding currently have source in this repository and are outside the build script’s target list. The Konflux reader installation example requires packaged frontend and backend archives.

Use Node 24, npm and tar; Snyk and Splunk builds also require Python 3.
From the repository root:

```sh
bash scripts/build.sh --help
bash scripts/build.sh splunk-logs    # Build just one integration
bash scripts/build.sh all            # Build the eight supported targets
```

Each successful build writes `.tgz` files (Overview and Appearance are frontend-only), `SHA256SUMS`,
`packages.json` and integrity-pinned `dynamic-plugins.yaml` under
`artifacts/<plugin>/<version>/`. Run one build at a time per checkout. The command
stops on failure and never deploys or publishes anything.

**Next:** verify the checksums, host the generated archives on HTTPS, update the generated
package URLs, then follow the integration's guide to configure and install in RHDH.
See **[Building and installation](docs/BUILDING.md)** for prerequisites, the complete
workflow, output examples, Helm/Operator instructions and troubleshooting.

## Repository layout

```text
plugins/
  konflux-ci/              frontend/ backend/ reader/ examples/ README.md
  store-onboarding/        backend/ (Scaffolder actions)
  jenkins-stage-progress/   frontend/ backend/ examples/ README.md
  snyk-security/            frontend/ backend/ examples/ README.md
  splunk-logs/             frontend/ backend/ ingestion/ examples/ README.md
  jira-work-items/         frontend/ backend/ examples/ README.md
  portal-appearance/      frontend/ examples/ README.md
  application-health/     frontend/ examples/ README.md
  servicenow-infrastructure/ frontend/ backend/ examples/ README.md
  vault-health/           frontend/ backend/ examples/ README.md
scripts/                   shared build and packaging scripts
integrations/              native/community provider and tab setup guides
docs/                      build instructions and screenshots
.github/workflows/         per-plugin build checks
```

Package naming: `@rhdh-custom-plugins/plugin-<integration>[-backend]`.
Dynamic archives append `-dynamic` to package names. Release tags use
`<integration>-v<semver>`; frontend and backend versions match within each plugin.

These are custom-maintained integrations. Vendor support is not included.
[License](LICENSE)
