# Konflux CI

Open **Konflux CI** on your catalog component to select a push build, follow each Tekton task and read its step logs. The tab refreshes every five seconds and keeps the selected build when another push starts. Once the pipeline publishes its image digest, use **View TPA evidence for this image** to inspect findings by source and download the TPA report or SPDX SBOM.

**Pipeline** shows the build DAG with parallel tasks in the same column. Switch to **List** for a compact task table. Your browser remembers the view. Both views open the same live step logs. Set `KONFLUX_URL` to the HTTPS origin of your native console to enable **Open in Konflux** for the selected run. Native console access uses its own sign-in and namespace permissions.

## Install on OpenShift

This example connects one RHDH instance to one Konflux component. It requires Tekton v1, Pipelines as Code, the OpenShift internal image registry, and permission to deploy the reader and update RHDH. The reader uses the namespace service account token and the cluster and service CA bundles. Signed-in portal users with access to the proxy can read the component’s build evidence and retained step logs.

1. From the repository root, build the plugin archives. The repository build prerequisites are in [Building](../../docs/BUILDING.md).

   ```sh
   bash scripts/build.sh konflux-ci
   ```

2. Set the values for your installation. Use your build namespace and the component and application labels from a push PipelineRun. Set the portal namespace and Helm release to match the RHDH pod labels in the reader NetworkPolicy. The installer requires `oc` and `envsubst`.

   ```sh
   export PREPROD_RELEASE_PLAN=my-api-preprod PRODUCTION_RELEASE_PLAN=my-api-production
   export KONFLUX_URL=https://konflux.example.com
   export NAMESPACE=my-builds COMPONENT=my-api APPLICATION=my-app
   export PORTAL_NAMESPACE=developer-hub PORTAL_RELEASE=my-rhdh
   export IMAGE_REPOSITORY="image-registry.openshift-image-registry.svc:5000/$NAMESPACE/$COMPONENT"
   plugins/konflux-ci/examples/install-reader.sh artifacts/konflux-ci/0.7.0/konflux-ci-frontend-0.7.0.tgz artifacts/konflux-ci/0.7.0/konflux-ci-backend-0.7.0.tgz
   ```

3. Append the frontend entry from `artifacts/konflux-ci/0.7.0/dynamic-plugins.yaml` to your existing dynamic plugins. Replace its example package URL with `http://konflux-ci-reader.my-builds.svc:8080/plugin.tgz`, substituting your namespace for `my-builds`. Keep the generated integrity value and frontend wiring. Add this endpoint to your existing RHDH app configuration and roll out RHDH.

   ```yaml
   proxy:
     endpoints:
       /konflux-ci:
         target: http://konflux-ci-reader.my-builds.svc:8080
         credentials: require
         allowedMethods: [GET]
   ```

4. Add `konflux-ci.dev/show-builds: "true"` under `metadata.annotations` on the catalog Component for this reader. Refresh the entity and open **Konflux CI**.

## Inspect managed release configuration

Set the catalog annotation `konflux-ci.dev/show-release-configuration: "true"` to show **Release Configuration**. Select **Preprod** or **Production** to see the application team's ReleasePlan and the platform team's ReleasePlanAdmission. The reader checks the controller-reported match in both directions. The tab displays the admission's policy and managed pipeline when configured. A match describes a standing agreement. Candidate approvals remain in **Konflux CI**.

Set `WORKFLOW_NAMESPACE_PREFIX` so that appending `preprod` or `production` yields the corresponding target namespace. Configure the plan names with `PREPROD_RELEASE_PLAN` and `PRODUCTION_RELEASE_PLAN`. In this installation the admission in each target uses the corresponding plan name. In each target namespace, bind the reader service account to a Role granting only `get` on that named `releaseplanadmissions.appstudio.redhat.com` resource. The tab makes read-only requests and grants no administrator rights to portal users.

## Approve a release in RHDH

To enable approvals, install the second generated package from the same reader at `/approvals.tgz`. Keep its integrity value. Set `konflux-ci.dev/approvals: "true"` on the component and configure the backend with the same application, namespace, component and release plan names as the reader.

```yaml
konfluxApprovals:
  namespace: my-builds
  application: my-app
  component: my-api
  preprod:
    plan: my-api-preprod
    users: ["user:default/user1"]
  production:
    plan: my-api-production
    users: ["user:default/user1"]
```

Set `PORTAL_SERVICE_ACCOUNT` to the RHDH backend's dedicated service account. Install its namespace permissions with `envsubst < plugins/konflux-ci/examples/approval-role.yaml | oc -n "$NAMESPACE" apply -f -`. The backend takes the approver from the authenticated RHDH session.

After verifying the signature, scans and reviewed snapshot, have your qualification step publish an immutable ConfigMap named `candidate-<push-pipelinerun>` in the build namespace. Its data keys are `build`, `digest`, `commit`, `snapshot`, `application` and `component`. Stop the qualification step there. Restrict writes to these qualification records to your trusted producer.

Select the qualified build in **Konflux CI**. Choose **Approve Preprod** or **Reject**, review the digest and confirm. An approval records the signed-in user in a Kubernetes Lease and submits a Konflux Release. Production unlocks after that build's approved Preprod release succeeds. Rejection records the decision and leaves the deployed version serving. Each stage uses its own decision, including after a fresh build.

The Lease and Release use `<push-pipelinerun>-<stage>` with stage `preprod` or `production`. Have your release pipeline read the Lease and verify the `konflux-ci.dev/decision`, `actor`, `digest` and `snapshot` annotations before deployment. Production should also check the running Preprod digest. Historical releases remain visible through **Release attempts**.

## Pipeline evidence

The reader filters push runs by application and component, checks TaskRun and pod ownership before reading logs, and returns up to the last 100 lines or 32 KB per step. History depends on Tekton run and pod retention.

The pipeline must publish `IMAGE_URL` (the configured repository tagged with the full commit SHA) and `IMAGE_DIGEST`. The `tpa-scan` task’s `REPORTS` result maps that digest to the immutable OCI report manifest. The `build-container` task’s `SBOM_BLOB_URL` identifies the SPDX blob in the same repository. The reader verifies the report’s image annotation and SHA-256 checksums before returning evidence. Pipelines with different result names need a reader mapping change.

To check a replay, select a completed build and open its evidence. Push a new signed commit and select the new build to follow its progress. Open a step’s logs while it runs. After completion, verify the new build’s image digest and return to the earlier build to compare its evidence.

## Release progression

Dev shows the selected build status. Set the preprod and production variables to the exact names of the corresponding ReleasePlans in the build namespace. The reader matches the application, component and image digest in Snapshots and lists release attempts against those snapshots and plans, newest first. A configured plan with a matching snapshot and no attempt shows **Not requested**. An absent plan shows **Not configured**. A successful release reports the Konflux release condition. Runtime deployment verification is separate. Native links require access to the release in Konflux.

### Release evidence

Set `konfluxApprovals.requireEvidence: true` to require a review before either stage can be approved. Your trusted qualification process publishes an immutable ConfigMap named `review-<PipelineRun>` in the build namespace. Its `data.report` is JSON containing the candidate's `build`, `digest`, `commit`, `snapshot` and a `checks` object. Use the keys `source`, `image`, `sbom`, `acs`, `acsSignature` and `conforma`. A check contains a boolean `passed`, a short `summary` and optional `warning`, `details` (a list of strings) and HTTPS `url`. Restrict writes to these records to the trusted qualification identity. The approvals backend reads the record again when an approver submits a decision. Missing evidence blocks approval and leaves rejection available.

Expand a release attempt and select its release pipeline to view its tasks and retained logs. To link the deployed revision, publish the full Git SHA as a TaskRun result named `gitops-revision`. Set `GITOPS_COMMIT_URL` and `ARGO_APPLICATION_URL` to HTTPS links with `{stage}` and, for the commit, `{revision}` placeholders. The ACS signature check requires a positive verifier result for the selected digest and trusted signer.

### Follow a delivery in the workflow

Select a build and follow its immutable image digest through Dev, Preprod and Production. Select **Build pipeline** for Tekton tasks and logs. In each promotion row, **Conforma** opens the policy result and log, **Approval** opens the evidence report and manual decision, and **Release pipeline** opens the selected release attempt and its tasks. A comparison image has its own validation result and cannot be promoted through the selected build.

In Retail the cluster controller starts Preprod validation for successful push builds once Tekton Chains marks them signed. It starts a distinct Production validation after a successful Preprod release, a healthy and synced Argo CD application and a ready deployment serving the same digest. The controller uses deterministic run names and resumes after a restart. The trusted qualification process publishes the signing, SBOM and ACS report separately. Set the immutable candidate record's `validation` field to `workflow` to require the corresponding stage's live result before approval. Configure both release pipelines to verify that result again when deploying.

The optional in-portal rollout summary uses `ARGO_NAMESPACE` and `WORKFLOW_NAMESPACE_PREFIX`. Grant the reader get access to the named applications and deployments in the target namespaces. The summary shows the current rollout, which can differ from an older selected release.

### Earlier builds with manually staged Conforma runs

On a staged Retail build, choose **Released image** and click **Run Conforma validation**. The tab follows the Tekton task and displays Conforma’s output for that image digest. After it passes, choose **Earlier build** and start the second validation against the same policy and public key. Both runs only evaluate evidence. Deployment and release approvals are separate actions.

To stage a pair, create two PipelineRuns in the build namespace with `spec.status: PipelineRunPending`, the same named Pipeline reference, an immutable image digest parameter named `digest`, and the label `konflux-ci.dev/validation-build` set to the selected build name. The log reader follows the task named `validate-with-conforma` and its `verify-provenance` step. Create an immutable ConfigMap named `validation-<build>` with string keys `component`, `pipeline`, `released`, `releasedDigest`, `comparison` and `comparisonDigest`. The two candidate names identify the staged runs. Scope the approval service account’s PipelineRun get and patch permissions to those two resource names. Users listed in `konfluxApprovals.preprod.users` can start the runs.

### View the configured Conforma policy

Open **Conforma Policy** on the component to see how Conforma checks the image signature and the signature on its build attestation. The **Build attestation format** card appears when a policy source explicitly includes the `attestation_type` package. Expand **Policy sources and verification settings** to see the rule selection, bundle and evaluator image. Expand **View configured policy JSON** to see the policy passed to Conforma. The tab reads the current pipeline definition each time you open it. For the result of a specific image validation, open **Konflux CI** and select its build.

The reader installer uses `CONFORMA_PIPELINE` (default `${APPLICATION}-validate-provenance`) and grants its service account read access to that named Pipeline. The view supports the inline `POLICY` value on the `verify-provenance` step of the `validate-with-conforma` task. Enable the supplied tab wiring for components with the `konflux-ci.dev/approvals: "true"` annotation.
