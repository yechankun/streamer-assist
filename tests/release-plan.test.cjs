"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const plan = require("../scripts/release-plan.cjs");
const sha = "a".repeat(40);
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const yaml = require('js-yaml');
function fixture(eventName = "workflow_run", options = {}) {
  const context = { eventName, repo: { owner: "owner", repo: "app" }, sha, ref: "refs/heads/main", payload: { inputs: {}, workflow_run: { conclusion: "success", event: "push", head_branch: "main", head_sha: sha, head_repository: { full_name: "owner/app" } } } };
  let calls = 0;
  const outputs = {};
  return { context, outputs, calls: () => calls, version: "0.2.0", core: { setOutput(k, v) { outputs[k] = v; }, info() {} }, github: { rest: { repos: { async getReleaseByTag() {
    calls++;
    if (options.exists) return { data: options.release || {draft:false,prerelease:false,tag_name:'v0.2.0',assets:[
      {name:'Streamer-Assist-0.2.0-x64.msix',state:'uploaded',size:10},
      {name:'store-package.json',state:'uploaded',size:10},
    ]} };
    throw Object.assign(new Error("Fixture API failure"), { status: options.status || 404 });
  } } } } };
}
test("successful own main CI publishes a new version from the tested commit", async () => {
  const input = fixture();
  const result = await plan(input);
  assert.deepEqual(result, { tag: "v0.2.0", sha, publish: true, build: true, verified: true, store:true, store_source:'artifact' });
  assert.equal(input.outputs.sha, sha);
  assert.equal(input.outputs.verified, "true");
});
test("existing releases are preserved and do not repeat expensive packaging", async () => {
  const input = fixture("workflow_run", { exists: true });
  const result = await plan(input);
  assert.equal(result.publish, false); assert.equal(result.build, false);
  assert.equal(result.store, false);
});
test("manual builds remain artifacts only unless publication is explicitly selected", async () => {
  const input = fixture("workflow_dispatch");
  const built = await plan(input);
  assert.equal(built.build, true); assert.equal(built.publish, false); assert.equal(input.calls(), 0);
  assert.equal(built.store, false);
  input.context.payload.inputs.publish_release = "true";
  assert.equal((await plan(input)).publish, true);
  input.context.ref = "refs/heads/feature";
  await assert.rejects(plan(input), /Publish only/);
});

test('explicit same-version Store retry uses immutable published assets and skips building', async () => {
  const input=fixture('workflow_dispatch',{exists:true});input.context.payload.inputs.retry_store='true';
  const result=await plan(input);
  assert.deepEqual(result,{tag:'v0.2.0',sha,publish:false,build:false,verified:false,store:true,store_source:'release'});
  assert.equal(input.calls(),1);assert.equal(input.outputs.store_source,'release');
  input.context.payload.inputs.publish_release='true';
  assert.deepEqual(await plan(input),result);
  input.context.ref='refs/heads/feature';await assert.rejects(plan(input),/Publish only/);
});

test('Store retry rejects absent, draft, prerelease, incomplete or wrong-version releases', async () => {
  for (const options of [{},{exists:true,release:{draft:true}},{exists:true,release:{draft:false,prerelease:true}},{exists:true,release:{draft:false,prerelease:false,tag_name:'v0.1.0',assets:[]}},{exists:true,release:{draft:false,prerelease:false,tag_name:'v0.2.0',assets:[]}}]) {
    const input=fixture('workflow_dispatch',options);input.context.payload.inputs.retry_store=true;
    await assert.rejects(plan(input),/original MSIX and metadata assets/);
    assert.deepEqual(input.outputs,{});
  }
});
test("failed CI and fork or PR sources cannot reach publication metadata", async () => {
  for (const [key, value] of [["conclusion", "failure"], ["event", "pull_request"], ["head_branch", "feature"], ["head_repository", { full_name: "fork/app" }]]) {
    const input = fixture(); input.context.payload.workflow_run[key] = value;
    await assert.rejects(plan(input), /successful CI/);
    assert.equal(input.calls(), 0);
  }
});
test("tag mismatches and API authorization failures never create another release", async () => {
  const input = fixture("push"); input.context.ref = "refs/tags/v0.1.0";
  await assert.rejects(plan(input), /Tag must match/);
  await assert.rejects(plan(fixture("workflow_run", { status: 403 })), /Fixture API failure/);
});

test('actual workflow schedules Store retry after a skipped release and verifies the original package before authentication', async () => {
  const workflow=yaml.load(fs.readFileSync(path.join(__dirname,'../.github/workflows/release.yml'),'utf8'));
  const store=workflow.jobs.store;
  assert.match(store.if,/always\(\)/); // GitHub otherwise implicitly requires every dependency to succeed.
  for (const [name,input,releaseResult,enabled,expected] of [
    ['new publication',fixture(),'success','true',true],
    ['failed package verification',fixture(),'failure','true',false],
    ['ordinary existing release',fixture('workflow_run',{exists:true}),'skipped','true',false],
    ['explicit Store retry',fixture('workflow_dispatch',{exists:true}),'skipped','true',true],
    ['disabled automatic Store',fixture('workflow_dispatch',{exists:true}),'skipped','false',false],
    ['manual artifact only',fixture('workflow_dispatch'),'success','true',false],
  ]) {
    if (name.includes('retry') || name==='disabled automatic Store') input.context.payload.inputs.retry_store=true;
    await plan(input);
    const scope={always:()=>true,cancelled:()=>false,needs:{plan:{result:'success',outputs:input.outputs},release:{result:releaseResult}},vars:{STORE_PUBLISH_ENABLED:enabled}};
    const value=vm.runInNewContext(store.if,scope);
    assert.equal(value,expected,name);
    assert.equal(vm.runInNewContext(store.if,{...scope,cancelled:()=>true}),false,'Cancelled workflow: '+name);
  }
  const download=store.steps.find(step=>step.name==='Download original published release for Store retry');
  assert.equal(download.if,"needs.plan.outputs.store_source == 'release'");
  assert.match(download.run,/gh release download/);assert.match(download.run,/store-package\.json/);
  assert.ok(store.steps.find(step=>step.uses==='actions/download-artifact@v4').if.includes("'artifact'"));
  const verify=store.steps.findIndex(step=>step.name==='Verify actual package before Store authentication');
  const auth=store.steps.findIndex(step=>step.name==='Verify Store access and first publication');
  assert.ok(verify>=0 && verify<auth);
  assert.match(store.steps[verify].run,/verify-msix.ps1 -ExpectedAppVersion/);
  assert.equal(workflow.on.workflow_dispatch.inputs.retry_store.default,false);
  const submission=yaml.load(fs.readFileSync(path.join(__dirname,'../.github/workflows/store-submission.yml'),'utf8'));
  assert.equal(submission.on.workflow_dispatch.inputs.package_run_id.default,'');
});
