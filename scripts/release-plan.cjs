"use strict";
const { packageVersion } = require("./store-config.cjs");

module.exports = async function releasePlan({ github, context, core, version = require("../package.json").version }) {
  packageVersion(version);
  const tag = "v" + version;
  const source = context.payload.workflow_run;
  const repository = context.repo.owner + "/" + context.repo.repo;
  const verified = context.eventName === "workflow_run";
  if (verified && (source?.conclusion !== "success" || source.event !== "push" || source.head_branch !== "main"
    || source.head_repository?.full_name !== repository)) throw new Error("Release requires successful CI from this repository's main branch.");
  if (context.eventName === "push" && context.ref !== "refs/tags/" + tag) throw new Error("Tag must match package.json version.");
  const requested = context.eventName !== "workflow_dispatch" || context.payload.inputs?.publish_release === true || context.payload.inputs?.publish_release === "true";
  const retryStore = context.eventName === "workflow_dispatch" && [true, "true"].includes(context.payload.inputs?.retry_store);
  if ((requested || retryStore) && context.eventName === "workflow_dispatch" && !["refs/heads/main", "refs/tags/" + tag].includes(context.ref))
    throw new Error("Publish only from main or the matching version tag.");
  const sha = verified ? source.head_sha : context.sha;
  if (!/^[0-9a-f]{40,64}$/.test(sha || "")) throw new Error("Release source commit is invalid.");
  let existing = false, release;
  if (requested || retryStore) {
    try { release = (await github.rest.repos.getReleaseByTag({ ...context.repo, tag })).data; existing = true; }
    catch (error) { if (error.status !== 404) throw error; }
  }
  if (retryStore) {
    const names = [`Streamer-Assist-${version}-x64.msix`, "store-package.json"];
    if (!existing || release.draft !== false || release.prerelease !== false || release.tag_name !== tag ||
        names.some(name => release.assets?.filter(asset => asset.name === name && asset.state === "uploaded" && asset.size > 0).length !== 1))
      throw new Error("Store retry requires the existing published release and its original MSIX and metadata assets.");
  }
  const publish = requested && !existing;
  const result = { tag, sha, publish, build: !retryStore && (!requested || !existing), verified,
    store: publish || retryStore, store_source: retryStore ? "release" : publish ? "artifact" : "" };
  for (const [key, value] of Object.entries(result)) core.setOutput(key, String(value));
  core.info(retryStore ? "Retry Store with the original " + tag + " release assets; no build or GitHub publication." : existing ? tag + " already exists; immutable release files were preserved." : requested ? "Publish " + tag + " from verified commit " + sha : "Build packages only; publishing was not requested.");
  return result;
};
