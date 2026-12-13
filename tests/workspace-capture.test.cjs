const test = require("node:test");
const assert = require("node:assert/strict");
const { setWindowExclusion, changeWorkspaceExclusion, incompleteExclusion } = require("../electron/workspace-capture.cjs");

test("workspace capture changes roll back across all windows and failed new windows are marked", () => {
  function operator() {
    return {
      exclude: false, blocked: false, isDestroyed: () => false,
      setContentProtection(value) { if (!this.blocked) this.exclude = value; },
      isContentProtected() { return this.exclude; },
    };
  }
  const values = { excludeWorkspaceCapture: false };
  const prefs = { value: values, setCaptureExclusion(value) { values.excludeWorkspaceCapture = value; } };
  const first = operator(), second = operator(), list = [first, second];
  second.blocked = true;
  assert.throws(() => changeWorkspaceExclusion(list, prefs, true));
  assert.equal(first.exclude, false);
  assert.equal(values.excludeWorkspaceCapture, false);
  assert.equal(incompleteExclusion(list), false);
  second.blocked = false;
  changeWorkspaceExclusion(list, prefs, true);
  const next = operator();
  next.blocked = true;
  assert.throws(() => setWindowExclusion(next, true));
  assert.ok(incompleteExclusion([...list, next]));
  next.blocked = false;
  list.push(next);
  changeWorkspaceExclusion(list, prefs, true);
  assert.equal(incompleteExclusion(list), false);
  assert.ok(list.every(win => win.exclude));
  prefs.setCaptureExclusion = () => { throw Error("test write error"); };
  assert.throws(() => changeWorkspaceExclusion(list, prefs, false));
  assert.ok(list.every(win => win.exclude));
});
