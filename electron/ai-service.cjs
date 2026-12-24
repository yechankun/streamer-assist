const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { StringDecoder } = require("node:string_decoder");
const {clipUtf8}=require('./ai-text.mjs');
const { CredentialVault } = require("./oauth.cjs");
const catalog = require("./ai-catalog.cjs");
const { validUsage } = require("./ai-api.cjs");
const assignments = require("./ai-assignments.cjs");
const talks = require("./studio/talk.cjs");
const { compareVersions } = require("./ai-components.cjs");
const { buildAiContext, normalizeRequest, normalizeScope, selectAiSessions, API_CONTEXT_LIMIT, CLI_CONTEXT_LIMIT } = require("./ai-context.cjs");
const { readCliQuota } = require("./ai-quota.cjs");
const { CliProfileManager, PROFILE_SCHEMA_VERSION, PROTECTED_PLAN_ENV } = require("./ai-profile.cjs");
let usageHelpers = null;
try { usageHelpers = require("./ai-usage.cjs"); } catch {}
let cliModelHelpers = null;
try { cliModelHelpers = require("./ai-models.cjs"); } catch {}
let loginHelpers = null;
try { loginHelpers = require("./ai-login.cjs"); } catch {}

const SETTINGS_SCHEMA = 1;
const SETTINGS_BYTES_LIMIT = 2 * 1024 * 1024;
const MAX_DISCOVERED_MODELS = 1000;
const MAX_CLI_MODELS = 500;
const RESULT_LIMIT = 20;
const RESULTS_BYTES_LIMIT = 2 * 1024 * 1024;
const MAX_RESULT_TEXT = 90 * 1024;
const MAX_CLI_LINE = 1024 * 1024;
const MAX_JOB_MS = 10 * 60 * 1000;
const MAX_MEMORY_JOBS = 30;
const UPDATE_CHECK_TTL_MS = 5 * 60 * 1000;
const LOGIN_KINDS = new Set(["browser", "device", "terminal", "api-key"]);
const LOGIN_STATUSES = new Set(["idle", "starting", "waiting", "verifying", "succeeded", "failed", "canceled"]);
const LOGOUT_KINDS = new Set(["command", "terminal", "api-key", "acp"]);
const SECRET_ENV = [
  "OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL",
  "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN",
  "XAI_API_KEY", "GROK_API_KEY", "GROK_AUTH_TOKEN",
  "GOOGLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_GEMINI_BASE_URL",
  "DEEPSEEK_API_KEY", "MOONSHOT_API_KEY", "KIMI_API_KEY",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPlainObject(value) { return !!value && typeof value === "object" && !Array.isArray(value); }
function isReparsePoint(stat) {
  return stat.isSymbolicLink() || (Number.isInteger(stat.attributes) && (stat.attributes & 0x400) !== 0);
}
function trimText(value, max = 2000) { return String(value ?? "").slice(0, max); }
function trimUtf8(value, maxBytes) {
  const text = String(value ?? "");
  if (Buffer.byteLength(text) <= maxBytes) return { text, truncated: false };
  return { text: clipUtf8(text,maxBytes), truncated: true };
}
function safeFile(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); }
function atomicWrite(file, value) {
  safeFile(file);
  const temp = file + ".tmp-" + crypto.randomUUID();
  try {
    fs.writeFileSync(temp, value);
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    throw error;
  }
}
function validateModel(value) {
  if (typeof value !== "string" || value.length > 160 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(value))
    throw new Error("모델 이름을 확인하세요.");
  return value;
}
function combinePrompt(prompt) {
  const system = String(prompt?.system || "");
  const user = String(prompt?.user || "");
  return `## Instructions\n${system}\n\n${user}`;
}
function safeError(error, secrets = []) {
  let message = trimText(error?.message || error || "AI 요청을 완료하지 못했습니다.", 1200);
  for (const secret of secrets) if (secret) message = message.split(secret).join("[숨김]");
  return message.replace(/[\r\n\t]+/g, " ");
}
function safeLoginUrl(value, descriptor) {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  let url;
  try { url = new URL(value); } catch { return undefined; }
  const hosts = Array.isArray(descriptor?.authHosts) ? descriptor.authHosts : [];
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || !hosts.some(host => typeof host === "string" && host.toLowerCase() === url.hostname.toLowerCase())) return undefined;
  return url.href;
}
function safeMetadataHttpsUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  let url;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash || (url.port && url.port !== "443")) return undefined;
  return url.href;
}
function redactSecrets(value, secrets = []) {
  let text = String(value ?? "");
  for (const secret of secrets) if (typeof secret === "string" && secret) text = text.split(secret).join("[숨김]");
  return text;
}
function redactObjectStrings(value, secrets = []) {
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map(item => redactObjectStrings(item, secrets));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactObjectStrings(item, secrets)]));
}

class CommonAiService {
  constructor({ root, storage, runtime, components, api, providers = catalog.providers, notify = () => {}, isObserved = () => true, spawnImpl = spawn, platform = process.platform, shellOpenExternal, contextBuilder = buildAiContext, cliModelReader, loginManager, now = Date.now }) {
    this.root = path.resolve(root);
    fs.mkdirSync(this.root, { recursive: true });
    this.root = fs.realpathSync.native(this.root);
    this.directory = path.join(this.root, "ai");
    this.jobsDirectory = path.join(this.directory, "jobs");
    this.settingsFile = path.join(this.directory, "settings.json");
    this.credentialsFile = path.join(this.directory, "credentials.enc");
    this.resultsFile = path.join(this.directory, "results.enc");
    fs.mkdirSync(this.jobsDirectory, { recursive: true });
    this.assertJobStorage();
    this.removeStaleJobDirectories();
    this.storage = storage;
    this.runtime = runtime;
    this.components = components || null;
    this.adapterCache = new Map();
    this.adapterInfo = new Map();
    this.api = api || {};
    this.builtins = providers;
    this.notify = notify;
    this.isObserved = isObserved;
    this.spawnImpl = spawnImpl;
    this.platform = platform;
    this.shellOpenExternal = shellOpenExternal;
    this.contextBuilder = contextBuilder;
    this.cliModelReader = cliModelReader || cliModelHelpers?.readCliModels || null;
    this.vault = new CredentialVault(this.credentialsFile, storage);
    this.vault.load();
    this.cliProfiles = new CliProfileManager(this.directory);
    this.settings = this.loadSettings();
    this.jobs = new Map();
    this.modelRequests = new Map();
    this.latestJobId = null;
    this.results = this.loadResults();
    this.quotas = new Map();
    this.deleted = false;
    this.notifyTimer = null;
    this.loginAttempts = new Map();
    this.loginErrors = new Map();
    this.loginOutcomes = new Map();
    this.loginModes = new Map();
    this.componentOperations = new Map();
    this.now = now;
    this.updateChecks = new Map();
    this.updateCheckRequests = new Map();
    this.updateCatalog = null;
    this.updateCatalogRequest = null;
    this.loginManager = loginManager || (typeof loginHelpers?.LoginManager === "function"
      ? new loginHelpers.LoginManager({ spawnImpl, platform, openExternal: shellOpenExternal, onChange: () => this.emit() })
      : null);
    this.assignmentMigrationPending = this.settings.assignments == null && fs.existsSync(this.settingsFile);
    this.initializeAssignments(false);
    this.componentsReady = this.initializeComponents();
  }

  async initializeComponents() {
    if (!this.components) { this.initializeAssignments(true); return; }
    for (const provider of this.builtins) {
      if (this.deleted) return;
      try {
        await this.components.detect(provider.id);
        const adapter = this.components.load(provider.id);
        if (adapter?.abiVersion === 1) {
          this.adapterCache.set(provider.id, adapter);
          if (adapter.runtime) await this.runtime?.detect?.(adapter.runtime.id, { runtime: adapter.runtime });
        }
      } catch {}
    }
    this.initializeAssignments(true);
    this.emit();
  }

  assertJobStorage() {
    const expectedDirectory = path.join(this.root, "ai");
    const expectedJobs = path.join(expectedDirectory, "jobs");
    for (const [directory, expected] of [[this.directory, expectedDirectory], [this.jobsDirectory, expectedJobs]]) {
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || isReparsePoint(stat) || fs.realpathSync.native(directory) !== expected)
        throw new Error("AI 작업 저장소 경로가 올바르지 않습니다.");
    }
  }

  removeJobDirectory(directory, id) {
    if (typeof id !== "string" || !UUID.test(id)) return false;
    this.assertJobStorage();
    const expected = path.join(this.jobsDirectory, id);
    if (path.resolve(directory) !== expected) return false;
    let stat;
    try { stat = fs.lstatSync(expected); }
    catch (error) { if (error?.code === "ENOENT") return true; throw error; }
    if (!stat.isDirectory() || isReparsePoint(stat) || fs.realpathSync.native(expected) !== expected) return false;
    fs.rmSync(expected, { recursive: true, force: true });
    return true;
  }

  removeStaleJobDirectories() {
    this.assertJobStorage();
    for (const entry of fs.readdirSync(this.jobsDirectory, { withFileTypes: true })) {
      if (!UUID.test(entry.name)) continue;
      try { this.removeJobDirectory(path.join(this.jobsDirectory, entry.name), entry.name); } catch {}
    }
  }

  loadSettings() {
    try {
      let value = { schemaVersion: SETTINGS_SCHEMA, providers: {} };
      let hasSettingsFile = false;
      if (fs.existsSync(this.settingsFile)) {
        hasSettingsFile = true;
        const stat = fs.statSync(this.settingsFile);
        if (!stat.isFile() || stat.size > SETTINGS_BYTES_LIMIT) throw new Error("settings too large");
        const raw = fs.readFileSync(this.settingsFile, "utf8");
        if (Buffer.byteLength(raw) > SETTINGS_BYTES_LIMIT) throw new Error("settings too large");
        value = JSON.parse(raw);
      }
      if (value.schemaVersion !== SETTINGS_SCHEMA || !isPlainObject(value.providers)) throw new Error("settings schema");
      const customProviders = Array.isArray(value.customProviders) ? value.customProviders.slice(0, 20).map(catalog.validateProvider) : [];
      const knownIds = [...this.builtins, ...customProviders].map(provider => provider.id);
      const providers = {};
      for (const provider of [...this.builtins, ...customProviders]) {
        const hasSavedConfig = isPlainObject(value.providers[provider.id]);
        const saved = hasSavedConfig ? value.providers[provider.id] : {};
        const mode = saved.mode === "api" ? "api" : "cli";
        const model = typeof saved.model === "string" && saved.model.length <= 160 ? saved.model : "";
        const effort = typeof saved.effort === "string" && catalog.EFFORTS.includes(saved.effort) ? saved.effort : "default";
        const added = typeof saved.added === "boolean"
          ? saved.added
          : provider.custom || saved.enabled === true || !!model || !!this.getCredentials()[provider.id] || (hasSettingsFile && hasSavedConfig && this.hasInstalledAdapter(provider.id));
        providers[provider.id] = {
          added,
          enabled: added && saved.enabled === true,
          mode: provider.custom ? "api" : mode,
          model,
          effort,
          ...(provider.id === "google" ? { shareCliLogin: saved.shareCliLogin === true } : {}),
        };
      }
      const capabilityProfiles = {};
      if (isPlainObject(value.capabilityProfiles)) {
        for (const [providerId, raw] of Object.entries(value.capabilityProfiles)) {
          if (!knownIds.includes(providerId)) continue;
          try { capabilityProfiles[providerId] = catalog.validateCapabilityProfile(raw, knownIds); } catch {}
        }
      }
      const modelCache = {};
      if (isPlainObject(value.modelCache)) {
        for (const [providerId, rawModes] of Object.entries(value.modelCache)) {
          if (!knownIds.includes(providerId) || !isPlainObject(rawModes)) continue;
          const checkedModes = {};
          for (const mode of ["api", "cli"]) {
            const cached = rawModes[mode];
            if (!isPlainObject(cached) || cached.source !== mode || !Array.isArray(cached.models) || typeof cached.queriedAt !== "string" || !Number.isFinite(Date.parse(cached.queriedAt))) continue;
            if (mode === "cli" && cached.models.some(row => !isPlainObject(row) || typeof row.effortsReported !== "boolean")) continue;
            const models = cached.models.slice(0, MAX_DISCOVERED_MODELS).flatMap(row => {
              if (!isPlainObject(row) || typeof row.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(row.id)) return [];
              const efforts = Array.isArray(row.efforts) ? [...new Set(row.efforts.filter(item => catalog.EFFORTS.includes(item)))].slice(0, 10) : [];
              const checked = { id: row.id, efforts };
              if (typeof row.name === "string") checked.name = trimText(row.name, 100);
              if (catalog.EFFORTS.includes(row.defaultEffort)) checked.defaultEffort = row.defaultEffort;
              if (typeof row.effortsReported === "boolean") checked.effortsReported = row.effortsReported;
              if (row.supportsEffort === true || row.supportsEffort === false) checked.supportsEffort = row.supportsEffort;
              if (row.pricing && usageHelpers?.validatePricing) {
                try { checked.pricing = usageHelpers.validatePricing(row.pricing); } catch {}
              }
              return [checked];
            });
            const componentVersion = typeof cached.componentVersion === "string" && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(cached.componentVersion) ? cached.componentVersion : null;
            if (models.length) checkedModes[mode] = { models, source: mode, queriedAt: cached.queriedAt,
              ...(componentVersion ? { componentVersion } : {}),
              ...(typeof cached.currentModelId === "string" ? { currentModelId: cached.currentModelId } : {}) };
          }
          if (Object.keys(checkedModes).length) modelCache[providerId] = checkedModes;
        }
      }
      let pricing = [];
      if (usageHelpers?.mergePricing && Array.isArray(value.pricing)) {
        try { pricing = usageHelpers.mergePricing([], value.pricing); } catch { pricing = []; }
      }
      const cliSessions = {};
      if (isPlainObject(value.cliSessions)) {
        for (const [providerId, signedIn] of Object.entries(value.cliSessions))
          if (knownIds.includes(providerId) && typeof signedIn === "boolean") cliSessions[providerId] = signedIn;
      }
      if (value.cliProfileSchemaVersion !== PROFILE_SCHEMA_VERSION) {
        // 기존 PC 로그인 정보는 앱 전용 프로필로 가져오지 않습니다.
        for (const provider of this.builtins) {
          cliSessions[provider.id] = false;
          if (providers[provider.id].mode === "cli") providers[provider.id] = { ...providers[provider.id], enabled: false, model: "", effort: "default" };
          if (modelCache[provider.id]) {
            delete modelCache[provider.id].cli;
            if (!Object.keys(modelCache[provider.id]).length) delete modelCache[provider.id];
          }
        }
      }
      return { schemaVersion: SETTINGS_SCHEMA, cliProfileSchemaVersion: PROFILE_SCHEMA_VERSION, providers, customProviders, capabilityProfiles, modelCache, cliSessions, pricing,
        // Keep removed-provider references unavailable instead of silently
        // inheriting a different AI after the next application restart.
        assignments: value.assignments === undefined ? null : assignments.normalizeAssignments(value.assignments) };
    } catch {
      return { schemaVersion: SETTINGS_SCHEMA, cliProfileSchemaVersion: PROFILE_SCHEMA_VERSION, providers: {}, customProviders: [], capabilityProfiles: {}, modelCache: {}, cliSessions: {}, pricing: [], assignments: null };
    }
  }

  initializeAssignments(final = true) {
    this.settings.assignments ||= assignments.emptyAssignments();
    if (!this.assignmentMigrationPending) return;
    // Preserve a usable choice from pre-assignment settings exactly once.
    for (const provider of [...this.builtins, ...this.settings.customProviders]) {
      const config = this.config(provider);
      if (!config.added || !config.enabled || !config.model) continue;
      try {
        this.settings.assignments.default = this.validateAssignment({ providerId: provider.id, mode: config.mode, model: config.model, effort: config.effort });
        this.saveSettings();
        this.assignmentMigrationPending = false;
        break;
      } catch {}
    }
    if (final && this.assignmentMigrationPending) {
      this.assignmentMigrationPending = false;
      try { this.saveSettings(); } catch {}
    }
  }

  validateAssignment(raw) {
    const knownIds = [...this.builtins, ...this.settings.customProviders].map(provider => provider.id);
    const binding = assignments.normalizeBinding(raw);
    if (!binding) throw new Error("AI 연결·모델·추론 단계를 확인하세요.");
    if (!knownIds.includes(binding.providerId)) throw new Error("지정한 AI 연결이 제거되었습니다. 설정에서 다시 지정하세요.");
    const provider = this.requireAdded(binding.providerId);
    if (provider.custom && binding.mode !== "api") throw new Error("사용자 연결은 API 모드만 지원합니다.");
    if (this.loginAttempts.has(provider.id)) throw new Error("로그인 또는 로그아웃이 끝날 때까지 기다리세요.");
    const adapter = this.adapterBinding(provider, { required: true });
    if (this.componentOperations.has(`adapter:${adapter.componentId}`)) throw new Error("연결 모듈 작업이 끝날 때까지 기다리세요.");
    if (binding.mode === "api" && !this.getCredentials()[provider.id]) throw new Error("API 키를 먼저 저장하세요.");
    if (binding.mode === "cli" && !this.hasCliSession(provider)) throw new Error("CLI에 로그인한 뒤 모델 목록을 조회하세요.");
    const cache = this.settings.modelCache?.[provider.id]?.[binding.mode];
    const modelRow = this.modelRows(provider, binding.mode).find(row => row.id === binding.model);
    if (!cache || cache.source !== binding.mode || !Number.isFinite(Date.parse(cache.queriedAt))
      || !modelRow)
      throw new Error("설정에서 이 CLI/API 모드의 모델 목록을 다시 조회하고 선택하세요.");
    if (this.redact(binding.model) !== binding.model) throw new Error("저장된 API 키를 모델 이름으로 사용할 수 없습니다.");
    if (!modelRow.efforts.includes(binding.effort)) throw new Error("모델의 추론 단계를 확인하세요.");
    return binding;
  }

  resolvedFunction(functionId) {
    const resolved = assignments.resolveAssignment(this.settings.assignments, functionId);
    if (!resolved.binding) return { ...resolved, available: false, reason: resolved.source === "none" ? "설정에서 이 기능에 사용할 AI를 지정하세요." : "이 기능은 AI 사용 안 함으로 설정되어 있습니다." };
    try {
      this.validateAssignment(resolved.binding);
      return { ...resolved, available: true };
    } catch (error) {
      return { ...resolved, available: false, reason: safeError(error, this.secretValues()) };
    }
  }

  saveAssignment(payload = {}) {
    assignments.assignmentTarget(payload);
    const binding = payload.binding === null ? null : this.validateAssignment(payload.binding);
    const previous = this.settings.assignments;
    this.settings.assignments = assignments.saveAssignment(previous, payload, binding);
    try { this.saveSettings(); }
    catch (error) { this.settings.assignments = previous; throw error; }
    this.assignmentMigrationPending = false;
    this.emit();
    return this.snapshot();
  }

  clearAssignment(payload = {}) {
    const previous = this.settings.assignments;
    this.settings.assignments = assignments.clearAssignment(previous, payload);
    try { this.saveSettings(); }
    catch (error) { this.settings.assignments = previous; throw error; }
    this.assignmentMigrationPending = false;
    this.emit();
    return this.snapshot();
  }

  setFunctionInheritance(payload = {}) {
    const previous = this.settings.assignments;
    this.settings.assignments = assignments.setFunctionInheritance(previous, payload.functionId, payload.followGroup);
    try { this.saveSettings(); }
    catch (error) { this.settings.assignments = previous; throw error; }
    this.assignmentMigrationPending = false;
    this.emit();
    return this.snapshot();
  }

  analysisSelection(payload = {}) {
    if (payload.functionId !== undefined) {
      const resolved = this.resolvedFunction(payload.functionId);
      if (!resolved.available) throw new Error(resolved.reason);
      const provider = this.provider(resolved.binding.providerId);
      return { provider, config: { ...this.config(provider), ...resolved.binding }, functionId: payload.functionId, assignmentSource: resolved.source };
    }
    const provider = this.requireAdded(payload.providerId);
    return { provider, config: this.config(provider) };
  }

  hasInstalledAdapter(providerId) {
    try {
      const adapter = this.components?.load?.(providerId);
      return !!adapter && adapter.abiVersion === 1 && adapter.provider?.id === providerId;
    } catch { return false; }
  }

  saveSettings() {
    const serialized = JSON.stringify(this.settings, null, 2);
    if (Buffer.byteLength(serialized) > SETTINGS_BYTES_LIMIT) throw new Error("AI 설정이 너무 큽니다.");
    if (this.secretValues().some(secret => serialized.includes(secret))) throw new Error("API 키가 일반 AI 설정에 포함되어 있습니다. 모델 이름·URL에서 키를 지운 뒤 저장하세요.");
    atomicWrite(this.settingsFile, serialized, "utf8");
  }

  loadResults() {
    if (!this.storage || !this.storage.isEncryptionAvailable?.() || !fs.existsSync(this.resultsFile)) return [];
    try {
      const stat = fs.statSync(this.resultsFile);
      if (stat.size > RESULTS_BYTES_LIMIT * 2 + 16 * 1024) return [];
      const text = this.storage.decryptString(fs.readFileSync(this.resultsFile));
      if (Buffer.byteLength(text) > RESULTS_BYTES_LIMIT) return [];
      const value = JSON.parse(text);
      return Array.isArray(value) ? value.filter(row => isPlainObject(row) && typeof row.id === "string").slice(0, RESULT_LIMIT) : [];
    } catch { return []; }
  }

  saveResults(results = this.results) {
    if (!this.storage?.isEncryptionAvailable?.()) return false;
    const saved = [];
    for (const item of results.slice(-RESULT_LIMIT).reverse()) {
      const candidate = [...saved, item];
      const text = JSON.stringify(candidate);
      if (Buffer.byteLength(text) > RESULTS_BYTES_LIMIT) continue;
      saved.push(item);
    }
    saved.reverse();
    const text = JSON.stringify(saved);
    atomicWrite(this.resultsFile, this.storage.encryptString(text));
    this.results = saved;
    return true;
  }

  provider(providerId) {
    if (typeof providerId !== "string") throw new Error("AI 연결을 선택하세요.");
    const found = [...this.builtins, ...this.settings.customProviders].find(row => row.id === providerId);
    if (!found) throw new Error("지원하지 않는 AI 연결입니다.");
    return found;
  }

  adapterFor(providerId, { required = false, reload = false } = {}) {
    if (this.adapterCache.has(providerId) && !reload) return this.adapterCache.get(providerId);
    let descriptor = null;
    try {
      descriptor = this.components?.load?.(providerId) || null;
      if (descriptor && typeof descriptor.then === "function") throw new Error("Provider adapter loading must be synchronous.");
      if (descriptor && (descriptor.abiVersion !== 1 || descriptor.provider?.id !== providerId)) throw new Error("Provider adapter ABI does not match.");
    } catch (error) {
      if (required) throw new Error("연결 모듈을 검증하고 읽지 못했습니다.");
      descriptor = null;
    }
    if (descriptor) this.adapterCache.set(providerId, descriptor);
    else this.adapterCache.delete(providerId);
    if (!descriptor && required) throw new Error("먼저 이 공급자의 연결 모듈을 설치하세요.");
    return descriptor;
  }

  adapterBinding(provider, { required = false } = {}) {
    if (!provider.custom) return { componentId: provider.id, adapter: this.adapterFor(provider.id, { required }) };
    const componentId = ({ responses: "openai", chat: "deepseek", anthropic: "anthropic", gemini: "google" })[provider.protocol];
    const adapter = componentId ? this.adapterFor(componentId) : null;
    if (!adapter && required) throw new Error("호환 API 연결 모듈을 먼저 설치하고 업데이트하세요.");
    return {
      componentId,
      adapter,
      apiProvider: adapter ? { ...adapter.provider, id: provider.id, name: provider.name, protocol: provider.protocol, baseUrl: provider.baseUrl, custom: true } : provider,
    };
  }

  providerDescriptor(providerId, required = false) {
    const base = this.provider(providerId);
    if (base.custom) return base;
    const adapter = this.adapterFor(providerId, { required });
    return adapter ? { ...base, ...adapter.provider, id: base.id } : base;
  }

  config(provider) {
    const saved = this.settings.providers[provider.id] || {};
    return {
      added: provider.custom ? saved.added !== false : saved.added === true,
      enabled: saved.enabled === true,
      mode: provider.custom ? "api" : saved.mode === "api" ? "api" : "cli",
      model: typeof saved.model === "string" ? saved.model : "",
      effort: catalog.EFFORTS.includes(saved.effort) ? saved.effort : "default",
      ...(provider.id === "google" ? { shareCliLogin: saved.shareCliLogin === true } : {}),
    };
  }

  modelRows(provider, mode) {
    const cache = this.settings.modelCache?.[provider.id]?.[mode];
    const binding = this.adapterBinding(provider);
    const descriptor = binding.adapter;
    const componentVersion = this.components?.snapshot?.().byId?.[binding.componentId]?.version;
    if (!descriptor || !cache || !componentVersion || cache.componentVersion !== componentVersion) return [];
    const profiles = new Map((this.settings.capabilityProfiles?.[provider.id]?.models || []).map(row => [row.id, row]));
    return (cache?.models || []).map(row => {
      const profile = profiles.get(row.id);
      let advertised = row.efforts || [];
      let effortSource = row.effortsReported === true ? mode : "adapter";
      if (profile) { advertised = profile.efforts || []; effortSource = "profile"; }
      else if (row.effortsReported !== true && row.supportsEffort !== false) {
        try {
          const resolved = descriptor?.provider?.effortsFor?.({ mode, model: row.id, row: { ...row } });
          if (Array.isArray(resolved)) { advertised = resolved; effortSource = "adapter"; }
        } catch {}
      }
      const efforts = ["default", ...new Set(advertised.filter(value => catalog.EFFORTS.includes(value) && value !== "default"))];
      return {
        id: row.id,
        ...(row.name ? { name: row.name } : {}),
        efforts,
        effortSource,
        ...(row.defaultEffort && efforts.includes(row.defaultEffort) ? { defaultEffort: row.defaultEffort } : {}),
        ...(row.pricing ? { pricing: row.pricing } : this.pricingFor(provider.id, row.id) ? { pricing: this.pricingFor(provider.id, row.id) } : {}),
      };
    });
  }

  invalidateAdapterModels(componentId) {
    let changed = false;
    for (const provider of [...this.builtins, ...this.settings.customProviders]) {
      if (this.adapterBinding(provider).componentId !== componentId) continue;
      if (this.settings.modelCache?.[provider.id]) {
        delete this.settings.modelCache[provider.id];
        changed = true;
      }
      const saved = this.settings.providers[provider.id];
      if (saved && (saved.enabled || saved.model || saved.effort !== "default")) {
        this.settings.providers[provider.id] = { ...saved, enabled: false, model: "", effort: "default" };
        changed = true;
      }
      if (this.quotas.delete(provider.id)) changed = true;
    }
    if (changed) {
      this.saveSettings();
      this.emit();
    }
    return changed;
  }

  effortsFor(provider, model, mode) {
    if (!model) return ["default"];
    const row = this.modelRows(provider, mode).find(item => item.id === model);
    return row?.efforts || [];
  }

  pricingFor(providerId, modelId) {
    const provider = this.provider(providerId);
    const apiModel = this.settings.modelCache?.[providerId]?.api?.models?.find(row => row.id === modelId);
    const cached = apiModel?.pricing;
    const packaged = this.adapterBinding(provider).adapter?.pricing || [];
    const pricing = [...(this.settings.pricing || []), ...(cached ? [cached] : []), ...packaged];
    return usageHelpers?.getPricing?.(providerId, modelId, pricing) || null;
  }

  getCredentials() { return this.vault.accounts && isPlainObject(this.vault.accounts) ? this.vault.accounts : {}; }

  secretValues() { return Object.values(this.getCredentials()).filter(value => typeof value === "string" && value.length > 0); }

  redact(value) { return redactSecrets(value, this.secretValues()); }

  encrypted() { return !!this.storage?.isEncryptionAvailable?.(); }

  resultProviderName(job){return trimText(this.redact(job.providerName||this.builtins.find(provider=>provider.id===job.providerId)?.name||job.providerId||''),160);}

  safeResult(item) {
    return {
      id: item.id,
      createdAt: item.createdAt,
      providerId: item.providerId,
      providerName: this.resultProviderName(item),
      model: this.redact(item.model),
      mode: item.mode,
      effort: item.effort,
      ...(item.functionId ? { functionId: item.functionId, assignmentSource: item.assignmentSource } : {}),
      prompt: trimText(this.redact(item.request || ""), 500),
      scope: item.preview?.scope || item.scope || null,
      status: item.status,
    };
  }

  runtimeSnapshot() {
    try { return this.runtime?.snapshot?.() || { components: [], byId: {} }; }
    catch { return { components: [], byId: {} }; }
  }

  runtimeState(componentId) {
    const row = this.runtimeSnapshot().byId?.[componentId];
    if (!row) return { id: componentId, status: "not-detected", ...this.updateCheckState(`runtime:${componentId}`, null) };
    const result = { id: componentId, status: typeof row.status === "string" ? row.status : "unknown" };
    for (const field of ["version", "source", "previousVersion"]) if (typeof row[field] === "string") result[field] = trimText(row[field], 160);
    if (Number.isFinite(row.progress)) result.progress = Math.max(0, Math.min(1, row.progress));
    if (Number.isSafeInteger(row.bytes) && row.bytes >= 0) result.bytes = row.bytes;
    if (Number.isSafeInteger(row.totalInstalledBytes) && row.totalInstalledBytes >= 0) result.totalInstalledBytes = row.totalInstalledBytes;
    if (row.error) result.error = this.redact(safeError(row.error));
    Object.assign(result, this.updateCheckState(`runtime:${componentId}`, row.version, row));
    return result;
  }

  loginState(provider) {
    let adapter = null;
    try { adapter = this.adapterBinding(provider).adapter; } catch {}
    const auth = !provider.custom ? adapter?.cli?.auth : null;
    const config = this.config(provider);
    let observed = {};
    try { observed = this.loginManager?.snapshot?.(provider.id) || {}; } catch {}
    const attempt = this.loginAttempts.get(provider.id);
    const localError = this.loginErrors.get(provider.id);
    const outcome = this.loginOutcomes.get(provider.id);
    const preparing = !!attempt?.starting && !attempt.managerStarted;
    if (preparing) observed = {};
    const kind = LOGIN_KINDS.has(auth?.kind) ? auth.kind : undefined;
    const keyUrl = safeMetadataHttpsUrl(auth?.keyUrl);
    const cliSupported = !!auth && !!this.loginManager && ["browser", "device", "terminal"].includes(kind)
      && !(observed.supported === false && (observed.id || observed.startedAt));
    const supported = kind === "api-key" ? !!this.loginManager && !!keyUrl : cliSupported;
    const hasKey = !!this.getCredentials()[provider.id];
    const apiLogout = provider.custom || config.mode === "api" || auth?.logoutKind === "api-key";
    const logoutSupported = apiLogout
      ? hasKey || config.enabled || !!config.model
      : !!this.loginManager && !!this.runtime && !!this.components && !!adapter?.provider?.cliId;
    const operation = attempt?.operation || outcome?.operation || observed.operation;
    let status = preparing ? "starting" : LOGIN_STATUSES.has(observed.status) ? observed.status : "idle";
    if (!attempt && !observed.id && !observed.startedAt) status = "idle";
    if (!attempt && outcome && LOGIN_STATUSES.has(outcome.status)) status = outcome.status;
    if (attempt && status === "idle") status = "starting";
    if (localError) status = "failed";
    const result = { supported, status };
    result.logoutSupported = logoutSupported;
    if (operation === "login" || operation === "logout") result.operation = operation;
    const outputKind = kind;
    if (outputKind) result.kind = outputKind;
    if (LOGOUT_KINDS.has(auth?.logoutKind)) result.logoutKind = auth.logoutKind;
    const message = preparing ? (attempt.operation === "logout" ? "로그아웃 정보를 확인하고 있습니다." : "로그인 정보를 준비하고 있습니다.")
      : outcome?.message || localError?.message || observed.message;
    const error = outcome?.error || localError?.error || observed.error;
    const instructions = operation === "logout"
      ? observed.instructions || auth?.logoutInstructions || auth?.instructions
      : observed.instructions || auth?.instructions || (!auth && !provider.custom ? "로그인 기능을 사용하려면 연결 모듈을 업데이트하세요." : undefined);
    for (const [key, value, max] of [
      ["message", message, 300],
      ["error", error, 400],
      ["instructions", instructions, 500],
    ]) {
      if (typeof value === "string" && value) result[key] = trimText(this.redact(value), max);
    }
    if (typeof auth?.logoutInstructions === "string" && auth.logoutInstructions)
      result.logoutInstructions = trimText(this.redact(auth.logoutInstructions), 500);
    const url = safeLoginUrl(observed.url || observed.verificationUrl, auth);
    if (url) result.url = url;
    if (typeof observed.code === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{2,23}$/.test(observed.code)) result.code = observed.code;
    else if (typeof observed.userCode === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{2,23}$/.test(observed.userCode)) result.code = observed.userCode;
    if (typeof observed.method === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(observed.method)) result.method = observed.method;
    else if (kind) result.method = kind;
    if (observed.terminalClosed === true) result.terminalClosed = true;
    if (keyUrl) result.keyUrl = keyUrl;
    return result;
  }

  hasCliSession(provider) {
    if (provider.custom) return false;
    const adapter = this.adapterBinding(provider).adapter;
    const profile = this.cliProfileState(provider, adapter);
    if (!profile.supported && !profile.shared) return false;
    const auth = adapter?.cli?.auth;
    if (auth?.kind === "api-key") return !!this.getCredentials()[provider.id];
    const recorded = this.settings.cliSessions?.[provider.id];
    if (typeof recorded === "boolean") return recorded;
    return false;
  }

  cliProfileState(provider, adapter = this.adapterBinding(provider).adapter) {
    return this.cliProfiles.state(adapter?.cli?.profile, { providerId: provider.id, shared: this.config(provider).shareCliLogin === true });
  }

  providerState(provider) {
    const config = this.config(provider);
    const binding = this.adapterBinding(provider);
    const adapter = binding.adapter;
    const componentId = binding.componentId || provider.id;
    const componentRow = this.components?.snapshot?.().byId?.[componentId];
    const info = this.adapterInfo.get(provider.id);
    const component = componentRow ? {
      status: ["checking", "downloading", "verifying", "installing", "updating"].includes(componentRow.status) ? "installing" : componentRow.version || componentRow.status === "ready" || componentRow.status === "installed" ? "installed" : componentRow.status === "failed" || componentRow.status === "error" ? "error" : componentRow.status,
      ...(typeof componentRow.version === "string" ? { version: componentRow.version } : {}),
      ...(typeof componentRow.previousVersion === "string" ? { previousVersion: componentRow.previousVersion } : {}),
      ...(typeof componentRow.latestVersion === "string" ? { latestVersion: componentRow.latestVersion } : typeof info?.latest?.version === "string" ? { latestVersion: info.latest.version } : {}),
      ...(typeof componentRow.updateVersion === "string" ? { latestVersion: componentRow.updateVersion } : {}),
      ...(typeof componentRow.source === "string" ? { source: componentRow.source } : {}),
      ...(typeof componentRow.progress === "number" ? { progress: Math.max(0, Math.min(1, componentRow.progress)) } : {}),
      ...(Number.isSafeInteger(componentRow.bytes) ? { bytes: componentRow.bytes } : {}),
      ...(Number.isSafeInteger(componentRow.totalInstalledBytes) ? { totalInstalledBytes: componentRow.totalInstalledBytes } : {}),
      ...(typeof componentRow.updateAvailable === "boolean" ? { updateAvailable: componentRow.updateAvailable } : {}),
      ...(componentRow.error ? { error: trimText(this.redact(safeError(componentRow.error)), 300) } : {}),
    } : { status: adapter ? "installed" : "available" };
    Object.assign(component, this.updateCheckState(`adapter:${componentId}`, component.version));
    const cliId = adapter?.provider?.cliId;
    const cli = cliId ? this.runtimeState(cliId) : { status: "unavailable" };
    const modelCache = this.settings.modelCache?.[provider.id]?.[config.mode];
    const modelRows = adapter ? this.modelRows(provider, config.mode).map(row => ({ ...row, id: this.redact(row.id), ...(row.pricing ? { pricing: redactObjectStrings(row.pricing, this.secretValues()) } : {}) })) : [];
    return {
      id: provider.id,
      name: this.redact(provider.custom ? provider.name : adapter?.provider?.name || provider.name),
      ...(adapter?.provider?.apiName ? { apiName: adapter.provider.apiName } : {}),
      ...(adapter?.provider?.cliNote ? { cliNote: adapter.provider.cliNote } : {}),
      ...(provider.custom ? { custom: true } : {}),
      added: config.added,
      enabled: config.enabled,
      studioModes: ["cli"].filter(mode => talks.supports(adapter, mode)),
      mode: config.mode,
      model: this.redact(config.model),
      effort: config.effort,
      models: modelRows,
      ...(modelCache ? { modelsSource: modelCache.source, modelsQueriedAt: modelCache.queriedAt, ...(modelCache.currentModelId ? { currentModelId: this.redact(modelCache.currentModelId) } : {}) } : {}),
      hasKey: typeof this.getCredentials()[provider.id] === "string" && !!this.getCredentials()[provider.id],
      hasCliSession: this.hasCliSession(provider),
      cliProfile: this.cliProfileState(provider, adapter),
      shareCliLogin: config.shareCliLogin === true,
      cli,
      component,
      quota: redactObjectStrings(this.quotas.get(provider.id) || { available: false, windows: [], source: "not-refreshed", updatedAt: null, reason: "아직 사용량을 확인하지 않았습니다." }, this.secretValues()),
      login: this.loginState(provider),
      ...(provider.error ? { error: trimText(this.redact(provider.error), 300) } : {}),
    };
  }

  jobSnapshot(job, includeText = false) {
    if (!job) return null;
    const value = {
      id: job.id, status: job.status, providerId: job.providerId, providerName: this.resultProviderName(job),
      ...(job.videoId ? { videoId: job.videoId } : {}),
      ...(job.work ? { work: redactObjectStrings(job.work, this.secretValues()) } : {}),
      mode: job.mode, model: this.redact(job.model), effort: job.effort,
      ...(job.functionId ? { functionId: job.functionId, assignmentSource: job.assignmentSource } : {}),
      ...(job.progress != null ? { progress: job.progress } : {}),
      ...(job.error ? { error: this.redact(job.error) } : {}),
      ...(job.preview ? { preview: job.preview } : {}),
      ...(job.usage ? { usage: job.usage } : {}),
      ...(job.cost ? { cost: redactObjectStrings(job.cost, this.secretValues()) } : {}),
      ...(job.quotaBefore ? { quotaBefore: job.quotaBefore } : {}),
      ...(job.quotaAfter ? { quotaAfter: job.quotaAfter } : {}),
      ...(job.resultTruncated ? { resultTruncated: true } : {}),
      createdAt: job.createdAt,
      ...(job.scope ? { scope: job.preview?.scope || job.scope } : {}),
    };
    if (includeText) value.text = trimUtf8(this.redact(job.text || ""), MAX_RESULT_TEXT).text;
    return value;
  }

  snapshot() {
    const allProviders = [...this.builtins, ...this.settings.customProviders].map(provider => this.providerState(provider));
    return {
      providers: allProviders,
      job: this.jobSnapshot(this.jobs.get(this.latestJobId), false),
      results: this.results.map(row => this.safeResult(row)).reverse(),
      encrypted: this.encrypted(),
      assignments: redactObjectStrings(this.settings.assignments, this.secretValues()),
      resolvedFunctions: Object.fromEntries(assignments.catalog.functions.map(row => [row.id, redactObjectStrings(this.resolvedFunction(row.id), this.secretValues())])),
    };
  }

  emit() {
    if (this.notifyTimer || !this.isObserved()) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      if (!this.isObserved()) return;
      try { this.notify(this.snapshot()); } catch {}
    }, 120);
    this.notifyTimer.unref?.();
  }

  modelOptions(payload) {
    const provider = this.requireAdded(payload.providerId);
    this.adapterBinding(provider, { required: true });
    const mode = provider.custom ? "api" : payload.mode === "api" ? "api" : "cli";
    const model = typeof payload.model === "string" && payload.model ? validateModel(payload.model) : "";
    const rows = this.modelRows(provider, mode);
    if (model && !rows.some(row => row.id === model)) throw new Error("먼저 설정에서 이 모드의 모델 목록을 조회하세요.");
    const cache = this.settings.modelCache?.[provider.id]?.[mode];
    return { efforts: this.effortsFor(provider, model, mode), models: rows, ...(cache ? { source: cache.source, queriedAt: cache.queriedAt } : {}) };
  }

  async save(payload) {
    const provider = this.requireAdded(payload.providerId);
    const previous = this.config(provider);
    const mode = provider.custom ? "api" : payload.mode === "api" ? "api" : payload.mode === "cli" ? "cli" : previous.mode;
    if (this.loginAttempts.has(provider.id)) throw new Error("로그인 또는 로그아웃이 끝난 뒤 AI 연결 설정을 바꾸세요.");
    const model = !Object.hasOwn(payload,"model") ? previous.model : payload.model == null || payload.model === "" ? "" : validateModel(payload.model);
    if (this.redact(model) !== model) throw new Error("저장된 API 키를 모델 이름으로 사용할 수 없습니다.");
    const effort = payload.effort == null ? previous.effort : String(payload.effort);
    const enabled = payload.enabled == null ? previous.enabled : payload.enabled === true;
    if ((enabled || model) && !provider.custom) this.adapterBinding(provider, { required: true });
    const discovered = this.modelRows(provider, mode);
    if (model && !discovered.some(row => row.id === model)) throw new Error("먼저 설정에서 이 모드의 모델 목록을 조회하고 선택하세요.");
    if (enabled && !model) throw new Error("연결을 켜기 전에 설정에서 확인된 모델을 선택하세요.");
    if (!catalog.EFFORTS.includes(effort) || !this.effortsFor(provider, model, mode).includes(effort)) throw new Error("모델의 추론 단계를 확인하세요.");
    if (mode === "api" && enabled && !provider.custom && !this.getCredentials()[provider.id] && !trimText(payload.key || ""))
      throw new Error("API 키를 저장한 뒤 연결을 켜세요.");
    const cliApiKeyEnv = this.adapterBinding(provider).adapter?.provider?.cliApiKeyEnv;
    if (mode === "cli" && enabled && cliApiKeyEnv && !this.getCredentials()[provider.id]) throw new Error("이 CLI 연결에는 저장한 API 키가 필요합니다.");
    if (provider.custom && mode !== "api") throw new Error("사용자 연결은 API 모드만 지원합니다.");
    if (payload.key != null && payload.key !== "" && payload.key !== this.getCredentials()[provider.id])
      throw new Error("API 키를 먼저 저장하고 모델 목록을 다시 조회하세요.");
    const beforeSettings=structuredClone(this.settings);
    this.settings.providers[provider.id] = { ...previous, added: true, enabled, mode, model, effort };
    try{this.saveSettings();}catch(error){this.settings=beforeSettings;throw error;}
    this.emit();
    return this.snapshot();
  }

  setCliSharing(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    if (provider.id !== "google" || typeof payload.enabled !== "boolean") throw new Error("PC 로그인 공유 설정은 Google CLI에서만 변경할 수 있습니다.");
    if (this.loginAttempts.has(provider.id)) throw new Error("로그인 또는 로그아웃이 끝난 뒤 공유 설정을 바꾸세요.");
    if ([...this.jobs.values()].some(job => job.providerId === provider.id && job.mode === "cli" && ["preparing", "running"].includes(job.status)))
      throw new Error("CLI 분석이 끝난 뒤 공유 설정을 바꾸세요.");
    const config = this.config(provider);
    if (config.shareCliLogin === payload.enabled) return this.snapshot();
    const beforeSettings = JSON.parse(JSON.stringify(this.settings));
    this.settings.providers[provider.id] = {
      ...config, shareCliLogin: payload.enabled,
      ...(config.mode === "cli" ? { enabled: false, model: "", effort: "default" } : {}),
    };
    this.settings.cliSessions ||= {};
    this.settings.cliSessions[provider.id] = false;
    if (this.settings.modelCache?.[provider.id]) {
      delete this.settings.modelCache[provider.id].cli;
      if (!Object.keys(this.settings.modelCache[provider.id]).length) delete this.settings.modelCache[provider.id];
    }
    try { this.saveSettings(); }
    catch (error) { this.settings = beforeSettings; throw error; }
    this.invalidateModelQueries(provider.id,['cli']);
    this.quotas.delete(provider.id);
    this.loginErrors.delete(provider.id);
    this.loginModes.delete(provider.id);
    this.loginOutcomes.set(provider.id, { operation: "login", status: "idle", message: "공유 설정이 변경되었습니다. 로그인 상태를 다시 확인하세요." });
    this.emit();
    return this.snapshot();
  }

  setKey(providerId, keyValue) {
    const key = String(keyValue);
    if (!key || key.length > 8192 || /[\r\n\0]/.test(key)) throw new Error("API 키 형식을 확인하세요.");
    if (JSON.stringify(this.settings).includes(key)) throw new Error("API 키와 같은 문구가 AI 모델 이름 또는 URL에 있습니다. 설정에서 먼저 지우세요.");
    if (!this.vault.available()) throw new Error("Windows 보안 저장소를 사용할 수 없어 API 키를 저장하지 못했습니다.");
    const before = { ...this.vault.accounts };
    this.vault.accounts = { ...before, [providerId]: key };
    try { this.vault.save(); }
    catch (error) { this.vault.accounts = before; throw error; }
  }

  saveKey(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    if (this.loginAttempts.has(provider.id)) throw new Error("로그인 또는 로그아웃이 끝난 뒤 API 키를 바꾸세요.");
    const key=String(payload.key),oldKey=this.getCredentials()[provider.id];
    if(key===oldKey)return this.snapshot();
    if(!key||key.length>8192||/[\r\n\0]/.test(key)||JSON.stringify(this.settings).includes(key))throw new Error("API 키 형식을 확인하세요.");
    if(!this.vault.available())throw new Error("Windows 보안 저장소를 사용할 수 없어 API 키를 저장하지 못했습니다.");
    const beforeSettings=structuredClone(this.settings),beforeAccounts={...this.vault.accounts},modes=this.keyModelModes(provider);
    try{
      // Publish invalidation first: a crash cannot pair a new key with old models.
      this.clearModelModes(provider,modes);this.saveSettings();this.setKey(provider.id,key);
    }catch(error){this.settings=beforeSettings;this.vault.accounts=beforeAccounts;try{this.saveSettings();}catch{}throw error;}
    this.invalidateModelQueries(provider.id,modes);
    if(modes.includes('cli'))this.quotas.delete(provider.id);
    this.loginErrors.delete(provider.id);
    this.emit();
    return this.snapshot();
  }

  removeKey(providerId) {
    const provider=this.requireAdded(providerId);
    if (this.loginAttempts.has(providerId)) throw new Error("로그인 또는 로그아웃이 끝난 뒤 API 키를 삭제하세요.");
    if (!this.getCredentials()[providerId]) return this.snapshot();
    if (!this.vault.available()) throw new Error("Windows 보안 저장소를 사용할 수 없습니다.");
    this.clearConnectionState(provider,{clearKey:true});
    return this.snapshot();
  }

  keyModelModes(provider){
    const adapter=this.adapterBinding(provider).adapter;
    return ['api',...(!provider.custom&&(adapter?.provider?.cliApiKeyEnv||adapter?.cli?.models?.requiresApiModelList)?['cli']:[])];
  }
  invalidateModelQueries(providerId,modes=['api','cli']){
    for(const mode of modes)this.modelRequests.delete(providerId+':'+mode);
  }
  clearModelModes(provider,modes){
    const config=this.config(provider),cache=this.settings.modelCache?.[provider.id];
    if(cache){for(const mode of modes)delete cache[mode];if(!Object.keys(cache).length)delete this.settings.modelCache[provider.id];}
    if(modes.includes(config.mode))this.settings.providers[provider.id]={...config,enabled:false,model:'',effort:'default'};
    if(modes.includes('cli')){this.settings.cliSessions||={};this.settings.cliSessions[provider.id]=false;}
  }

  importProviderFile(file) {
    if (typeof file !== "string") throw new Error("AI 연결 파일을 선택하세요.");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) throw new Error("AI 연결 파일은 64KB 이내여야 합니다.");
    let imported;
    try { imported = catalog.validateProvider(JSON.parse(fs.readFileSync(file, "utf8"))); }
    catch (error) { throw new Error(safeError(error)); }
    if ([...this.builtins, ...this.settings.customProviders].some(row => row.id === imported.id)) throw new Error("같은 ID의 AI 연결이 이미 있습니다.");
    if (this.settings.customProviders.length >= 20) throw new Error("사용자 AI 연결은 최대 20개까지 저장할 수 있습니다.");
    this.settings.customProviders.push(imported);
    this.settings.providers[imported.id] = { added: true, enabled: false, mode: "api", model: "", effort: "default" };
    this.saveSettings();
    this.emit();
    return this.snapshot();
  }

  importDataFile(file) {
    if (typeof file !== "string") throw new Error("AI 데이터 파일을 선택하세요.");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) throw new Error("AI 데이터 파일은 64KB 이내여야 합니다.");
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { throw new Error("AI 데이터 JSON을 읽을 수 없습니다."); }
    if (raw?.type === "model-capabilities") {
      const knownIds = [...this.builtins, ...this.settings.customProviders].map(provider => provider.id);
      const imported = catalog.validateCapabilityProfile(raw, knownIds);
      const merged = new Map((this.settings.capabilityProfiles?.[imported.providerId]?.models || []).map(row => [row.id, row]));
      for (const row of imported.models) merged.set(row.id, row);
      this.settings.capabilityProfiles ||= {};
      this.settings.capabilityProfiles[imported.providerId] = { ...imported, models: [...merged.values()] };
      this.saveSettings();
      this.emit();
      return { type: raw.type, providerId: imported.providerId, state: this.snapshot() };
    }
    if (Array.isArray(raw) || raw?.type === "model-pricing" || raw?.type === "model-pricing-list" || raw?.type === "pricing") {
      if (!usageHelpers?.validatePricingImport || !usageHelpers?.mergePricing) throw new Error("모델 요금표 가져오기를 사용할 수 없습니다.");
      const incoming = usageHelpers.validatePricingImport(raw);
      const knownIds = new Set([...this.builtins, ...this.settings.customProviders].map(provider => provider.id));
      if (incoming.some(record => !knownIds.has(record.providerId))) throw new Error("등록된 AI 연결의 모델 요금만 가져올 수 있습니다.");
      this.settings.pricing = usageHelpers.mergePricing(this.settings.pricing || [], incoming);
      this.saveSettings();
      this.emit();
      return { type: "model-pricing", state: this.snapshot() };
    }
    const imported = catalog.validateProvider(raw);
    if (this.secretValues().some(secret => JSON.stringify(imported).includes(secret))) throw new Error("저장된 API 키가 사용자 연결 파일에 포함되어 있습니다.");
    if ([...this.builtins, ...this.settings.customProviders].some(row => row.id === imported.id)) throw new Error("같은 ID의 AI 연결이 이미 있습니다.");
    if (this.settings.customProviders.length >= 20) throw new Error("사용자 AI 연결은 최대 20개까지 저장할 수 있습니다.");
    this.settings.customProviders.push(imported);
    this.settings.providers[imported.id] = { added: true, enabled: false, mode: "api", model: "", effort: "default" };
    this.saveSettings();
    this.emit();
    return { type: "custom-provider", state: this.snapshot() };
  }

  clearConnectionState(provider, { clearKey = false, clearCliSession = false } = {}) {
    const beforeSettings = JSON.parse(JSON.stringify(this.settings));
    const key = this.getCredentials()[provider.id];
    const beforeAccounts = { ...this.vault.accounts };
    try {
      const modes=[...new Set([...(clearKey?this.keyModelModes(provider):[]),...(clearCliSession?['cli']:[])])];
      this.clearModelModes(provider,modes);
      this.saveSettings();
      if (clearKey && key) {
        if (!this.vault.available()) throw new Error("Windows 보안 저장소를 사용할 수 없어 저장된 API 키를 삭제하지 못했습니다.");
        delete this.vault.accounts[provider.id];
        this.vault.save();
      }
      this.invalidateModelQueries(provider.id,modes);
      if(modes.includes('cli'))this.quotas.delete(provider.id);
      this.emit();
      return { clearKey, keyRemoved: clearKey && !!key };
    } catch (error) {
      this.settings = beforeSettings;
      try{this.saveSettings();}catch{}
      if (clearKey && key && this.vault.available()) {
        this.vault.accounts = beforeAccounts;
        try { this.vault.save(); } catch {}
      }
      throw error;
    }
  }

  async completeSuccessfulLogout(provider, mode = this.config(provider).mode) {
    const auth = this.adapterBinding(provider).adapter?.cli?.auth;
    const clearKey = provider.custom || mode === "api" || auth?.logoutKind === "api-key";
    try {
      this.clearConnectionState(provider, { clearKey, clearCliSession: !clearKey });
      this.loginErrors.delete(provider.id);
      this.loginModes.delete(provider.id);
      this.loginOutcomes.set(provider.id, {
        operation: "logout", status: "succeeded",
        message: clearKey ? "저장된 API 연결을 해제했습니다." : "CLI 로그아웃을 확인했습니다.",
      });
      this.emit();
      return this.loginState(provider);
    } catch (error) {
      const message = safeError(error, this.secretValues());
      this.loginErrors.set(provider.id, { error: "로그아웃 후 저장된 연결을 정리하지 못했습니다." });
      this.loginOutcomes.set(provider.id, { operation: "logout", status: "failed", error: message });
      this.emit();
      throw error;
    }
  }

  async settleProviderOperations(providerId) {
    const operations = [...this.componentOperations.values()].filter(operation => operation.providers.has(providerId));
    for (const operation of operations) {
      operation.providers.delete(providerId);
      if (!operation.providers.size && operation.job?.controller && ["preparing", "running"].includes(operation.job.status))
        this.cancel(operation.job.id);
    }
    await Promise.allSettled(operations.map(operation => operation.promise).filter(Boolean));
  }

  async removeProvider(providerId) {
    const provider = this.provider(providerId);
    this.invalidateModelQueries(providerId);
    this.invalidateModelQueries(providerId);
    if (this.loginAttempts.has(providerId)) await this.cancelLogin(providerId);
    await this.settleProviderOperations(providerId);
    this.loginErrors.delete(providerId);
    this.loginOutcomes.delete(providerId);
    this.loginModes.delete(providerId);
    if (!provider.custom) {
      this.settings.providers[providerId] = { ...this.config(provider), added: false, enabled: false };
    } else {
      if(this.settings.modelCache)delete this.settings.modelCache[providerId];
      this.settings.customProviders = this.settings.customProviders.filter(row => row.id !== providerId);
      delete this.settings.providers[providerId];
      if(this.settings.modelCache)delete this.settings.modelCache[providerId];
      delete this.vault.accounts[providerId];
      if (this.vault.available()) this.vault.save();
    }
    this.saveSettings();
    this.emit();
    return this.snapshot();
  }

  addProvider(providerId) {
    const provider = this.provider(providerId);
    if (provider.custom) return this.snapshot();
    this.settings.providers[providerId] = { ...this.config(provider), added: true };
    this.saveSettings();
    this.emit();
    return this.snapshot();
  }

  requireAdded(providerId) {
    const provider = typeof providerId === "string" ? this.provider(providerId) : providerId;
    if (!this.config(provider).added) throw new Error("먼저 AI 제공자를 추가하세요.");
    return provider;
  }

  async modelList(payload) {
    const provider = this.requireAdded(payload.providerId);
    const binding = this.adapterBinding(provider, { required: true });
    const mode = provider.custom ? "api" : payload.mode === "api" ? "api" : "cli";
    const requestId=provider.id+':'+mode,ticket=Symbol(),definition=JSON.stringify(provider);
    const credential=this.getCredentials()[provider.id],keyBound=mode==='api'||!!binding.adapter?.provider?.cliApiKeyEnv||binding.adapter?.cli?.models?.requiresApiModelList===true;
    this.modelRequests.set(requestId,ticket);
    const checkCurrent=()=>{
      let current;try{current=this.requireAdded(provider.id);}catch{}
      if(this.modelRequests.get(requestId)!==ticket||!current||JSON.stringify(current)!==definition||(keyBound&&this.getCredentials()[provider.id]!==credential))
        throw new Error("AI 연결이 변경되었습니다. 모델 목록을 다시 조회하세요.");
    };
    if (this.loginAttempts.has(provider.id)) throw new Error("로그인 또는 로그아웃이 끝난 뒤 모델을 조회하세요.");
    if (this.componentOperations.has(`adapter:${binding.componentId}`)) throw new Error("연결 모듈 작업이 끝난 뒤 모델을 조회하세요.");
    const pin = await this.components?.pin?.(binding.componentId);
    if (!pin?.adapter || pin.adapter.abiVersion !== 1) throw new Error("먼저 이 공급자의 연결 모듈을 설치하세요.");
    try{checkCurrent();}catch(error){this.components?.release?.(binding.componentId,pin.version);throw error;}
    const adapter = pin.adapter;
    this.adapterCache.set(binding.componentId, adapter);
    const checkCache=()=>{checkCurrent();if(this.components?.snapshot?.().byId?.[binding.componentId]?.version!==pin.version)throw new Error("연결 모듈이 변경되었습니다. 모델 목록을 다시 조회하세요.");};
    let runtimeId = adapter.provider.cliId;
    let runtimePinned = false;
    let executable;
    const jobId = crypto.randomUUID();
    const cwd = path.join(this.jobsDirectory, jobId);
    if (mode === "cli") {
      if (!this.cliModelReader) {
        try { this.cliModelReader = require("./ai-models.cjs").readCliModels; } catch {}
      }
      try {
        if (typeof this.cliModelReader !== "function") throw new Error("설치한 CLI에서 모델 목록을 읽을 수 없습니다.");
        if (!runtimeId || !this.runtime) throw new Error("이 연결의 CLI 런타임을 사용할 수 없습니다.");
        fs.mkdirSync(cwd, { recursive: false });
        executable = await this.runtime.pin(runtimeId, { runtime: adapter.runtime });
        runtimePinned = !!executable;
        if (!executable) throw new Error("CLI가 설치되지 않았습니다. 먼저 설정에서 설치를 완료하세요.");
        let liveModels;
        if (adapter.cli.models.requiresApiModelList === true) {
          const key = credential;
          if (!key) throw new Error("API 키를 먼저 저장하세요.");
          liveModels = await this.api.listModels({ provider: binding.apiProvider || adapter.provider, adapter, key, signal: undefined });
        }
        const modelPlan = typeof adapter.cli.models.buildPlan === "function"
          ? adapter.cli.models.buildPlan({ jobDirectory: cwd, liveModels }) : { args: [], files: [] };
        const files = Array.isArray(modelPlan?.files) ? modelPlan.files : [];
        this.writeAdapterFiles(cwd, files);
        const result = await this.cliModelReader({
          cliId: runtimeId, providerId: provider.id, adapter: adapter.cli.models, executable, spawnImpl: this.spawnImpl,
          timeoutMs: 15000, env: this.envFor(provider, credential, adapter.provider, adapter),
          cwd, configArgs: modelPlan?.args || [],
        });
        const models = this.normalizeModelRows(provider, mode, result?.models);
        if (!models.length) throw new Error("설치한 CLI가 모델 목록을 반환하지 않았습니다. CLI를 업데이트하거나 로그인 상태를 확인하세요.");
        const queriedAt = new Date().toISOString();
        const currentModelId = models.some(row => row.id === result?.currentModelId) ? result.currentModelId : undefined;
        checkCache();
        this.settings.modelCache ||= {};
        this.settings.modelCache[provider.id] ||= {};
        this.settings.modelCache[provider.id][mode] = { models, source: "cli", queriedAt, componentVersion: pin.version, ...(currentModelId ? { currentModelId } : {}) };
        this.settings.cliSessions ||= {};
        this.settings.cliSessions[provider.id] = true;
        this.saveSettings();
        this.emit();
        return { models: this.modelRows(provider, mode), source: "cli", queriedAt, ...(currentModelId ? { currentModelId } : {}) };
      } catch (error) {
        throw new Error(safeError(error, [...this.secretValues(),credential]));
      } finally {
        if(this.modelRequests.get(requestId)===ticket)this.modelRequests.delete(requestId);
        if (runtimePinned) this.runtime?.release?.(runtimeId);
          this.components?.release?.(binding.componentId, pin.version);
        if (fs.existsSync(cwd)) try { this.removeJobDirectory(cwd, jobId); } catch {}
      }
    }
    try {
      fs.mkdirSync(cwd, { recursive: false });
      const key = credential;
      if (!key) throw new Error("API 키를 먼저 저장하세요.");
      const responseRows = await this.api.listModels({ provider: binding.apiProvider || adapter.provider, adapter, key, signal: undefined });
      const rows = this.normalizeModelRows(provider, mode, responseRows);
      if (!rows.length) throw new Error("API가 모델 목록을 반환하지 않았습니다.");
      const queriedAt = new Date().toISOString();
      checkCache();
      this.settings.modelCache ||= {};
      this.settings.modelCache[provider.id] ||= {};
      this.settings.modelCache[provider.id][mode] = { models: rows, source: "api", queriedAt, componentVersion: pin.version };
      this.saveSettings();
      this.emit();
      return { models: this.modelRows(provider, mode), source: "api", queriedAt };
    } catch (error) { throw new Error(safeError(error, [...this.secretValues(),credential])); }
    finally {
      if(this.modelRequests.get(requestId)===ticket)this.modelRequests.delete(requestId);
      this.components?.release?.(binding.componentId, pin.version);
      if (fs.existsSync(cwd)) try { this.removeJobDirectory(cwd, jobId); } catch {}
    }
  }

  normalizeModelRows(provider, mode, values) {
    if (!Array.isArray(values)) return [];
    const models = [];
    const seen = new Set();
    for (const raw of values.slice(0, MAX_DISCOVERED_MODELS)) {
      if (!isPlainObject(raw) || typeof raw.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(raw.id) || seen.has(raw.id)) continue;
      seen.add(raw.id);
      const efforts = Array.isArray(raw.efforts) ? [...new Set(raw.efforts.filter(value => catalog.EFFORTS.includes(value)))].slice(0, 10) : [];
      const row = { id: raw.id, efforts };
      row.effortsReported = typeof raw.effortsReported === "boolean" ? raw.effortsReported : Array.isArray(raw.efforts);
      if (raw.supportsEffort === true || raw.supportsEffort === false) row.supportsEffort = raw.supportsEffort;
      if (typeof raw.name === "string" && raw.name.trim()) row.name = trimText(this.redact(raw.name.trim()), 100);
      if (catalog.EFFORTS.includes(raw.defaultEffort) && (raw.defaultEffort === "default" || efforts.includes(raw.defaultEffort))) row.defaultEffort = raw.defaultEffort;
      if (raw.pricing && usageHelpers?.validatePricing) {
        try { row.pricing = usageHelpers.validatePricing(raw.pricing); } catch {}
      }
      models.push(row);
    }
    return models;
  }

  writeAdapterFiles(jobDirectory, files) {
    if (!Array.isArray(files) || files.length > 16) throw new Error("Adapter plan contains too many temporary files.");
    let total = 0;
    for (const item of files) {
      if (!isPlainObject(item) || typeof item.relativePath !== "string" || typeof item.contents !== "string" || item.relativePath.includes("\\") || item.relativePath.startsWith("/")) throw new Error("Adapter plan contains an invalid temporary file.");
      const segments = item.relativePath.split("/");
      if (segments.some(segment => !segment || segment === "." || segment === ".." || segment.includes(":")) || segments.length > 8) throw new Error("Adapter plan contains an invalid temporary path.");
      const target = path.resolve(jobDirectory, ...segments);
      const relative = path.relative(jobDirectory, target);
      if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) throw new Error("Adapter plan escaped its temporary directory.");
      total += Buffer.byteLength(item.contents, "utf8");
      if (total > 1024 * 1024) throw new Error("Adapter plan temporary files exceed the size limit.");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, item.contents, { flag: "wx", mode: 0o600 });
    }
  }

  async detect(payload = {}) {
    if (!this.runtime) throw new Error("AI 런타임을 사용할 수 없습니다.");
    const selected = payload.providerId
      ? [this.requireAdded(payload.providerId)]
      : [...this.builtins, ...this.settings.customProviders].filter(provider => this.config(provider).added);
    const results = [];
    for (const provider of selected) {
      const adapter = this.adapterFor(provider.id);
      const id = adapter?.provider?.cliId;
      if (!id) { results.push({ id: provider.id, status: "unavailable" }); continue; }
      try { await this.runtime.detect(id, { runtime: adapter.runtime }); results.push(this.runtimeState(id)); }
      catch (error) { results.push({ id, status: "error", error: safeError(error) }); }
    }
    this.emit();
    return { components: results, state: this.snapshot() };
  }

  async readQuota(provider, executable, signal, adapter) {
    const quota = await readCliQuota({
      cliId: adapter?.provider?.cliId, providerId: provider.id, descriptor: adapter?.cli?.quota, executable, signal,
      spawnImpl: this.spawnImpl, platform: this.platform, env: this.envFor(provider, undefined, adapter?.provider, adapter),
    });
    if(signal?.aborted)throw new Error("AI 분석을 취소했습니다.");
    this.quotas.set(provider.id, quota);
    this.emit();
    return quota;
  }

  async refreshQuota(payload = {}) {
    const providers = payload.providerId
      ? [this.requireAdded(payload.providerId)]
      : [...this.builtins, ...this.settings.customProviders].filter(provider => this.config(provider).added);
    const results = [];
    for (const provider of providers) {
      let adapterPin = null;
      let nativeId = "";
      let runtimePinned = false;
      try {
        adapterPin = await this.components?.pin?.(provider.id);
        const adapter = adapterPin?.adapter;
        if (!adapter) throw new Error("Adapter is not installed.");
        this.adapterCache.set(provider.id, adapter);
        if (adapter.cli?.quota?.driver === "unsupported") throw new Error("Quota is unavailable for this CLI.");
        nativeId = adapter.provider.cliId || "";
        if (!nativeId || !this.runtime) throw new Error("CLI is unavailable.");
        const executable = await this.runtime.pin(nativeId, { runtime: adapter.runtime });
        runtimePinned = !!executable;
        if (!executable) throw new Error("CLI is not installed.");
        const quota = await this.readQuota(provider, executable, undefined, adapter);
        results.push({ providerId: provider.id, quota });
      } catch {
        const quota = { available: false, windows: [], source: "unsupported", updatedAt: Date.now(), reason: "사용량 정보를 읽지 못했습니다." };
        this.quotas.set(provider.id, quota);
        results.push({ providerId: provider.id, quota });
      } finally {
        if (runtimePinned) this.runtime?.release?.(nativeId);
        if (adapterPin) this.components?.release?.(provider.id, adapterPin.version);
      }
    }
    this.emit();
    return { results, state: this.snapshot() };
  }
  async importFile(dialog) {
    const result = await dialog.showOpenDialog({
      title: "AI 연결·모델 데이터 가져오기",
      properties: ["openFile"],
      filters: [{ name: "AI 연결 JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
    return this.importDataFile(result.filePaths[0]);
  }

  async openDocs(providerId, shell) {
    const provider = this.requireAdded(providerId);
    const descriptor = this.adapterFor(provider.id, { required: true })?.provider;
    if (!descriptor?.docs || !this.shellOpenExternal && !shell?.openExternal)
      throw new Error("공식 문서를 열 수 없습니다.");
    const target = new URL(descriptor.docs);
    if (target.protocol !== "https:") throw new Error("공식 문서 주소를 확인할 수 없습니다.");
    await (this.shellOpenExternal || (url => shell.openExternal(url)))(target.href);
    return { opened: true };
  }

  envFor(provider, key, descriptor = this.adapterFor(provider.id)?.provider, adapter = this.adapterFor(provider.id)) {
    const env = this.cliProfiles.environment(provider.id, adapter?.cli?.profile, process.env, { shared: this.config(provider).shareCliLogin === true });
    for (const name of Object.keys(env)) if (SECRET_ENV.some(secret => secret.toLowerCase() === name.toLowerCase())) delete env[name];
    const envName = descriptor?.cliApiKeyEnv;
    if (!this.cliProfileState(provider, adapter).shared && key && typeof envName === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(envName) && SECRET_ENV.includes(envName)) env[envName] = key;
    return env;
  }

  startJob(job) {
    if (this.currentJob()) throw new Error("다른 AI 작업이 진행 중입니다.");
    job.id = crypto.randomUUID();
    job.createdAt = new Date().toISOString();
    job.status = "preparing";
    job.progress = 0;
    job.controller = new AbortController();
    this.jobs.set(job.id, job);
    this.latestJobId = job.id;
    this.trimJobs();
    this.emit();
    return job;
  }

  currentJob() {
    const job = this.jobs.get(this.latestJobId);
    return job && ["preparing", "running"].includes(job.status) ? job : null;
  }

  trimJobs() {
    const terminal = [...this.jobs.values()].filter(job => !["preparing", "running"].includes(job.status)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    while (this.jobs.size > MAX_MEMORY_JOBS && terminal.length) {
      const oldest = terminal.shift();
      if (oldest.id !== this.latestJobId) this.jobs.delete(oldest.id);
      else if (terminal.length) terminal.push(terminal.shift());
      else break;
    }
  }

  setJobText(job, value) {
    const bounded = trimUtf8(value, MAX_RESULT_TEXT);
    job.text = bounded.text;
    job.resultTruncated ||= bounded.truncated;
  }

  // The connection a request will use, checked before anything starts.
  connection(payload) {
    const selection = this.analysisSelection(payload);
    const { provider, config } = selection;
    if (this.loginAttempts.has(provider.id)) throw new Error("로그인 또는 로그아웃이 끝날 때까지 기다리세요.");
    const binding = this.adapterBinding(provider, { required: true });
    const descriptor = binding.adapter;
    const mode = config.mode;
    if (!selection.functionId && !config.enabled) throw new Error("먼저 AI 연결을 켜세요.");
    const model = config.model;
    if (this.redact(model) !== model) throw new Error("저장된 API 키를 모델 이름으로 사용할 수 없습니다.");
    if (!model || !this.modelRows(provider, mode).some(row => row.id === model)) throw new Error("설정에서 현재 CLI/API 모드의 모델 목록을 조회한 뒤 모델을 선택하세요.");
    const effort = config.effort;
    if (!catalog.EFFORTS.includes(effort) || !this.effortsFor(provider, model, mode).includes(effort)) throw new Error("모델의 추론 단계를 확인하세요.");
    const key = this.getCredentials()[provider.id];
    if (mode === "api" && !key) throw new Error("API 키를 먼저 저장하세요.");
    if (mode === "cli" && descriptor.provider.cliApiKeyEnv && !key) throw new Error("이 CLI 연결에는 저장한 API 키가 필요합니다.");
    return { selection, provider, config, binding, descriptor, mode, model, effort, key };
  }

  startAnalysis(payload, context) {
    if (payload.functionId === "broadcast.video") throw Error("영상은 영상 편집 화면에서 만들 수 있습니다.");
    const { selection, provider, config, binding, descriptor, mode, model, effort, key } = this.connection(payload);
    const request = normalizeRequest(this.redact(payload.prompt),mode);
    const scope = normalizeScope(payload.scope);
    const budget = undefined;
    const selectedSessions = typeof context.sessions === "function" ? selectAiSessions(context.sessions(scope.sessionId), scope) : [];
    const job = this.startJob({ providerId: provider.id, providerName: trimText(this.redact(provider.name),160), adapterComponentId: binding.componentId, customApiProvider: binding.apiProvider, mode, model, effort,
      ...(selection.functionId ? { functionId: selection.functionId, assignmentSource: selection.assignmentSource } : {}),
      request, scope, scopeSessionIds: selectedSessions.map(session => session.id), budget, includeIdentity: payload.includeIdentity === true, usage: null, cost: null, quotaBefore: null, quotaAfter: null, preview: null, text: "", error: "", runtimeId: descriptor.provider.cliId || "" });
    job.completion = this.executeAnalysis(job, provider, config, key, context);
    return { id: job.id };
  }

  async executeAnalysis(job, provider, config, key, context) {
    const secrets = [key];
    const controller=job.controller;
    const sourceStore=context.timelineStore,sourceRevision=sourceStore?.contentRevision;
    const active=()=>this.jobs.get(job.id)===job&&!controller.signal.aborted&&["preparing","running"].includes(job.status);
    const checkActive=()=>{
      if(!active())throw new Error("AI 분석을 취소했습니다.");
      if(sourceStore?.contentRevision!==sourceRevision)throw new Error("선택한 기록이 변경되었습니다. 분석을 다시 시작해 주세요.");
      context.assertHistoryUnchanged?.();
    };
    let runtimePinned = false;
    let nativeRuntimeId = "";
    let adapterVersion = "";
    let adapterPinned = false;
    let jobDirectory = "";
    try {
      const adapterComponentId = job.adapterComponentId || provider.id;
      const adapterPin = await this.components?.pin?.(adapterComponentId);
      if (!adapterPin?.adapter || adapterPin.adapter.abiVersion !== 1) throw new Error("먼저 이 공급자의 연결 모듈을 설치하세요.");
      const adapter = adapterPin.adapter;
      adapterVersion = adapterPin.version;
      adapterPinned = true;
      this.adapterCache.set(adapterComponentId, adapter);
      checkActive();
      const cachedModels = this.settings.modelCache?.[provider.id]?.[job.mode]?.models || [];
      const cacheVersion = this.settings.modelCache?.[provider.id]?.[job.mode]?.componentVersion;
      if (cacheVersion !== adapterVersion || !cachedModels.some(row => row.id === job.model)) throw new Error("연결 모듈이 변경되었습니다. 설정에서 모델 목록을 다시 조회하세요.");
      const sessions = selectAiSessions(context.sessions(job.scope.sessionId), job.scope);
      if (!sessions.length) throw new Error("선택한 방송 기록이 없습니다.");
      const modeCap = job.mode === "cli" ? CLI_CONTEXT_LIMIT : API_CONTEXT_LIMIT;
      const built = await this.contextBuilder({
        store: context.timelineStore, sessions, scope: job.scope, includeIdentity: job.includeIdentity,
        budget: job.budget, mode: job.mode, request: job.request, signal: job.controller.signal,
        onProgress: value => { checkActive(); job.progress = 0.05; job.scanned = value.scanned; this.emit(); },
      });
      checkActive();
      context.assertAnalysisConsent?.(built.preview);
      job.preview = built.preview;
      if(built.preview.totalEvents===0&&!built.stats?.markers?.length)
        throw new Error("선택 범위에 분석할 기록이 없습니다.");
      if (built.preview.bytes > modeCap) throw new Error("선택한 AI 컨텍스트가 허용 크기를 초과합니다.");
      job.status = "running";
      job.progress = 0.08;
      this.emit();
      if (job.mode === "api") {
        if (typeof this.api.runApi !== "function") throw new Error("AI API 기능을 사용할 수 없습니다.");
        const response = await this.api.runApi({
          provider: job.customApiProvider || adapter.provider, adapter,
          key, model: job.model || undefined, effort: job.effort, prompt: built.prompt,
          signal: job.controller.signal, maxOutputTokens: 8192,
          pricing: this.pricingFor(provider.id, job.model),
          onText: value => { if(active()){this.setJobText(job, (job.text || "") + String(value ?? "")); this.emit();} },
        });
        checkActive();
        if (typeof response?.text === "string" && response.text) this.setJobText(job, response.text);
        job.usage = response?.usage || null;
        job.cost = response?.cost || null;
      } else {
        nativeRuntimeId = adapter.provider.cliId || "";
        if (!nativeRuntimeId || !this.runtime) throw new Error("이 공급자의 CLI를 사용할 수 없습니다.");
        const executable = await this.runtime.pin(nativeRuntimeId, { runtime: adapter.runtime });
        runtimePinned = !!executable;
        checkActive();
        if (!executable) throw new Error("CLI가 설치되지 않았습니다. 설정에서 런타임을 설치하세요.");
        jobDirectory = path.join(this.jobsDirectory, job.id);
        fs.mkdirSync(jobDirectory, { recursive: false });
        const prompt = combinePrompt(built.prompt);
        const plan = adapter.cli.analysisPlan({ model: job.model, effort: job.effort, prompt, jobDirectory, verifiedModels: this.modelRows(provider, "cli") });
        if (!isPlainObject(plan) || !["stdin", "arg"].includes(plan.promptMode) || !Array.isArray(plan.args)) throw new Error("Adapter CLI plan is invalid.");
        // The combined transcript is multiline by design. Only its exact, single
        // argv entry may contain line breaks. The CLI is spawned without a shell.
        const args = plan.args;
        let promptCount = 0;
        let argvBytes = 0;
        for (const value of args) {
          if (typeof value !== "string" || value.length > 30000 || value.includes("\0")) throw new Error("Adapter CLI plan is invalid.");
          if (value === prompt) promptCount++;
          else if (/[\r\n]/.test(value)) throw new Error("Adapter CLI plan is invalid.");
          argvBytes += Buffer.byteLength(value, "utf8") + 1;
        }
        if (promptCount !== (plan.promptMode === "arg" ? 1 : 0)) throw new Error("Adapter CLI plan is invalid.");
        if (argvBytes > 25000) throw new Error("CLI 입력이 너무 깁니다. 분석 범위를 줄여 주세요.");
        this.writeAdapterFiles(jobDirectory, plan.files || []);
        const env = this.envFor(provider, key, adapter.provider, adapter);
        if (plan.envVars !== undefined) {
          if (!isPlainObject(plan.envVars) || Object.keys(plan.envVars).length > 16) throw new Error("Adapter environment plan is invalid.");
          for (const [name, value] of Object.entries(plan.envVars)) {
            if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name) || /(?:KEY|TOKEN|SECRET|PASSWORD)/.test(name) || SECRET_ENV.includes(name) || PROTECTED_PLAN_ENV.has(name) || typeof value !== "string" || value.length > 1024 || /[\0\r\n]/.test(value) || key && value.includes(key)) throw new Error("Adapter environment plan is unsafe.");
            env[name] = value;
          }
        }
        if (adapter.cli.quota?.driver !== "unsupported") job.quotaBefore = await this.readQuota(provider, executable, job.controller.signal, adapter);
        checkActive();
        const cliText = await this.runCli({
          executable, args, cwd: jobDirectory, env,
          prompt: plan.promptMode === "stdin" ? prompt : null,
          adapter, signal: job.controller.signal, jobDirectory,
          onText: value => { if(active()){this.setJobText(job, value); this.emit();} },
          onTruncated: () => { if(active()){job.resultTruncated = true; this.emit();} },
          onUsage: raw => {
            if (!active()) return;
            job.usage = validUsage(raw) || validUsage(adapter.api.normalizeUsage({ raw, source: "cli" })) || job.usage;
            this.emit();
          },
          onQuota: quota => { if (active()&&quota) { this.quotas.set(provider.id, quota); this.emit(); } },
        });
        checkActive();
        this.setJobText(job, cliText);
        if (adapter.cli.quota?.driver !== "unsupported" && !job.controller.signal.aborted) job.quotaAfter = await this.readQuota(provider, executable, job.controller.signal, adapter);
        checkActive();
        if (usageHelpers?.estimateCost) job.cost = usageHelpers.estimateCost({ providerId: provider.id, modelId: job.model, usage: job.usage, pricing: this.pricingFor(provider.id, job.model) });
      }
      if (job.controller.signal.aborted) throw new Error("AI 분석을 취소했습니다.");
      if (!job.text.trim()) throw new Error(job.mode === "api"
        ? "AI API에서 답변을 받지 못했습니다. 선택한 모델과 AI 연결 모듈을 확인하세요."
        : "CLI에서 최종 답변을 받지 못했습니다. 설정에서 AI 연결 모듈과 CLI 버전을 확인하세요.");
      job.status = "completed";
      job.progress = 1;
      job.finishedAt = new Date().toISOString();
      this.remember(job);
    } catch (error) {
      if(job.status!=="canceled"){
        job.status = controller.signal.aborted ? "canceled" : "failed";
        job.error = safeError(error, secrets);
        job.finishedAt = new Date().toISOString();
      }
    } finally {
      if (runtimePinned) this.runtime?.release?.(nativeRuntimeId);
      if (adapterPinned) this.components?.release?.(job.adapterComponentId || provider.id, adapterVersion);
      if (jobDirectory) try { this.removeJobDirectory(jobDirectory, job.id); } catch {}
      job.controller = null;
      this.trimJobs();
      this.emit();
    }
  }

  // A long piece of work made of several conversations. `work` decides what is
  // said and when; this only lends it the chosen connection and shows how far it is.
  startWork(payload, { videoId, work }) {
    const { selection, provider, binding, descriptor, mode, model, effort, key } = this.connection(payload);
    if (!talks.supports(descriptor, mode)) throw new Error(talks.unsupported);
    const job = this.startJob({ providerId: provider.id, providerName: trimText(this.redact(provider.name),160), adapterComponentId: binding.componentId, mode, model, effort,
      functionId: selection.functionId, assignmentSource: selection.assignmentSource, videoId, usage: null, work: {}, text: "", error: "", runtimeId: descriptor.provider.cliId || "" });
    job.completion = this.executeWork(job, provider, key, work);
    return { id: job.id };
  }

  // Work on this PC alone. It shares the one place where work is shown and
  // stopped, so it cannot fight a film being made for the graphics card.
  startLocal({ videoId, work }) {
    const job = this.startJob({ providerId: "", providerName: "", mode: "local", model: "", videoId, usage: null, work: {}, text: "", error: "" });
    job.status = "running";
    job.completion = (async () => {
      const { signal } = job.controller;
      try {
        await work({ signal, job, report: value => { if (!signal.aborted) { job.work = value; this.emit(); } } });
        signal.throwIfAborted();
        job.status = "completed";
        job.progress = 1;
      } catch (error) {
        if (job.status !== "canceled") {
          job.status = signal.aborted ? "canceled" : "failed";
          job.error = safeError(error, []);
        }
      } finally {
        job.finishedAt = new Date().toISOString();
        job.controller = null;
        this.trimJobs();
        this.emit();
      }
    })();
    return { id: job.id };
  }

  async executeWork(job, provider, key, work) {
    const { controller } = job, { signal } = controller;
    let pin, nativeId = "", directory = "";
    const open = new Set();
    try {
      pin = await this.components.pin(job.adapterComponentId);
      const { adapter } = pin || {};
      if (!talks.supports(adapter, job.mode)) throw new Error(talks.unsupported);
      const executable = await this.runtime?.pin(adapter.provider.cliId, { runtime: adapter.runtime });
      if (!executable) throw new Error("CLI가 설치되지 않았습니다. 설정에서 런타임을 설치하세요.");
      nativeId = adapter.provider.cliId;
      signal.throwIfAborted();
      directory = path.join(this.jobsDirectory, job.id);
      fs.mkdirSync(directory, { recursive: false });
      job.status = "running";
      const talk = (role, system, { web = false } = {}) => {
        const value = talks.open({ service: this, adapter, provider, key, model: job.model, effort: job.effort, executable, directory, signal, system, web,
          onUsage: raw => {
            const usage = validUsage(raw) || validUsage(adapter.api.normalizeUsage({ raw, source: "cli" }));
            if (usage) job.usage = Object.fromEntries(Object.entries(usage).map(([name, n]) => [name, Number.isFinite(n) ? n + (job.usage?.[name] || 0) : job.usage?.[name] ?? n]));
          } });
        open.add(value);
        return value;
      };
      const report = value => {
        if (signal.aborted) return;
        job.work = value;
        this.emit();
      };
      await work({ signal, talk, report, job });
      signal.throwIfAborted();
      job.status = "completed";
      job.progress = 1;
    } catch (error) {
      if (job.status !== "canceled") {
        job.status = signal.aborted ? "canceled" : "failed";
        job.error = safeError(error, [key]);
      }
    } finally {
      job.finishedAt = new Date().toISOString();
      await Promise.all([...open].map(value => value.close()));
      if (nativeId) this.runtime?.release?.(nativeId);
      if (pin) this.components?.release?.(job.adapterComponentId, pin.version);
      if (directory) try { this.removeJobDirectory(directory, job.id); } catch {}
      job.controller = null;
      this.trimJobs();
      this.emit();
    }
  }

  runCli({ executable, args, cwd, env, prompt, adapter, signal, jobDirectory, onText, onUsage, onQuota, onTruncated, minutes = MAX_JOB_MS / 60000 }) {
    return new Promise((resolve, reject) => {
      let child;
      let output = "";
      let stderrBytes = 0;
      let stderrSample = "";
      let stdoutBytes = 0;
      let lineBuffer = "";
      let timer;
      let completed = false;
      let providerFailure = false;
      const decoder = new StringDecoder("utf8");
      const terminate = () => {
        if (!child) return;
        if (this.platform === "win32" && child.pid) {
          const systemRoot = process.env.SystemRoot || "C:\\Windows";
          const taskkill = path.join(systemRoot, "System32", "taskkill.exe");
          try { this.spawnImpl(taskkill, ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", shell: false }); } catch {}
        } else {
          try { child.kill("SIGTERM"); } catch {}
          const killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 1500);
          killTimer.unref?.();
        }
      };
      const finishError = error => {
        if (completed) return;
        completed = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        reject(error);
      };
      const appendLine = line => {
        if(completed||signal?.aborted)return;
        let event;
        try { event = JSON.parse(line); } catch { return; }
        if (!isPlainObject(event) || !adapter?.cli || typeof adapter.cli.parseEvent !== "function") return;
        let parsed;
        try {
          parsed = adapter.cli.parseEvent({ event });
          // Installed Codex adapters through 0.2.0 only recognize camelCase.
          // Retry just an unhandled final answer, leaving all errors and tool events intact.
          if (adapter.provider?.cliId === "codex" && event.type === "item.completed" &&
              event.item?.type === "agent_message" && (event.item.phase == null || event.item.phase === "final_answer") &&
              isPlainObject(parsed) && !Object.keys(parsed).length) {
            parsed = adapter.cli.parseEvent({ event: { ...event, item: { ...event.item, type: "agentMessage" } } });
          }
        } catch { providerFailure = true; return; }
        if (!parsed || typeof parsed !== "object") return;
        if (parsed.quota) { try { onQuota?.(parsed.quota); } catch {} }
        if (parsed.usage) { try { onUsage?.(parsed.usage); } catch {} }
        if (parsed.error || parsed.toolRequest || parsed.incomplete) { providerFailure = true; return; }
        if (parsed.text) {
          const bounded = trimUtf8(parsed.appendText ? output + parsed.text : parsed.text, MAX_RESULT_TEXT);
          output = bounded.text;
          if (bounded.truncated) { try { onTruncated?.(); } catch {} }
          try { onText?.(output); } catch {}
        }
      };
      const abort = () => {
        if (completed) return;
        terminate();
        finishError(new Error("AI 분석을 취소했습니다."));
      };
      if (signal?.aborted) return reject(new Error("AI 분석을 취소했습니다."));
      try {
        child = this.spawnImpl(executable, args, { cwd, env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) { return reject(new Error(error?.code === "ENOENT" ? "CLI 실행 파일을 찾을 수 없습니다." : "CLI를 시작하지 못했습니다.")); }
      signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => { terminate(); finishError(new Error("AI 요청이 " + minutes + "분 제한 시간을 초과했습니다.")); }, minutes * 60000);
      timer.unref?.();
      child.stdout?.on("data", chunk => {
        if(completed||signal?.aborted)return;
        stdoutBytes += chunk.length;
        if (stdoutBytes > 8 * 1024 * 1024) { terminate(); return finishError(new Error("CLI 응답이 허용 크기를 초과했습니다.")); }
        lineBuffer += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        if (lineBuffer.length > MAX_CLI_LINE && !lineBuffer.includes("\n")) { terminate(); return finishError(new Error("CLI 응답 줄이 허용 크기를 초과했습니다.")); }
        let newline;
        while ((newline = lineBuffer.indexOf("\n")) >= 0) {
          const line = lineBuffer.slice(0, newline).trim();
          lineBuffer = lineBuffer.slice(newline + 1);
          if (line) appendLine(line);
        }
      });
      child.stderr?.on("data", chunk => {
        if(completed||signal?.aborted)return;
        stderrBytes = Math.min(stderrBytes + chunk.length, 4 * 1024 * 1024);
        if (Buffer.byteLength(stderrSample) < 8192) stderrSample = trimText(stderrSample + (Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk)), 8192);
      });
      child.on("error", error => finishError(new Error(error?.code === "ENOENT" ? "CLI 실행 파일을 찾을 수 없습니다." : "CLI를 시작하지 못했습니다.")));
      child.on("close", code => {
        if (completed) return;
        lineBuffer += decoder.end();
        if (lineBuffer.trim()) appendLine(lineBuffer.trim());
        const finalText = output;
        const lowered = stderrSample.toLowerCase();
        if (code !== 0 || providerFailure) {
          if (/unknown (?:option|argument)|unrecognized (?:option|argument)|unknown flag/.test(lowered)) return finishError(new Error("설치한 CLI 버전이 필요한 제한 옵션을 지원하지 않습니다. 설정에서 런타임을 업데이트하세요."));
          if (/not logged in|authentication|unauthorized|login required|sign in/.test(lowered)) return finishError(new Error("CLI 계정 로그인이 필요합니다. 설정에서 로그인을 완료하세요."));
          if (/git.*(?:not found|missing|install)|bash.*(?:not found|missing|install)/.test(lowered)) return finishError(new Error("이 CLI에 필요한 Git for Windows 구성 요소를 설치한 뒤 다시 시도하세요."));
          if (code !== 0) return finishError(new Error(`CLI 요청이 실패했습니다 (종료 코드 ${Number.isInteger(code) ? code : "알 수 없음"}).`));
          return finishError(new Error("CLI가 안전 설정 또는 요청 처리 오류를 보고했습니다. 런타임을 업데이트하고 다시 시도하세요."));
        }
        if (!finalText.trim()) return finishError(new Error("CLI에서 최종 답변을 받지 못했습니다. 설정에서 AI 연결 모듈과 CLI 버전을 확인하세요."));
        completed = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        resolve(finalText);
      });
      if (prompt != null) {
        try { child.stdin?.end(prompt, "utf8"); }
        catch { terminate(); finishError(new Error("CLI 입력을 전달하지 못했습니다.")); }
      } else child.stdin?.end();
    });
  }

  remember(job) {
    if (!this.encrypted()) return;
    const saved = {
      id: job.id, createdAt: job.createdAt, finishedAt: job.finishedAt,
      providerId: job.providerId, providerName: this.resultProviderName(job), mode: job.mode, model: this.redact(job.model),
      ...(job.functionId ? { functionId: job.functionId, assignmentSource: job.assignmentSource } : {}),
      effort: job.effort, request: trimText(this.redact(job.request), 10000),
      scope: job.scope, preview: job.preview, usage: redactObjectStrings(job.usage, this.secretValues()),
      cost: redactObjectStrings(job.cost, this.secretValues()), quotaBefore: redactObjectStrings(job.quotaBefore, this.secretValues()), quotaAfter: redactObjectStrings(job.quotaAfter, this.secretValues()),
      resultTruncated: job.resultTruncated === true,
      status: job.status, text: trimUtf8(this.redact(job.text), MAX_RESULT_TEXT).text,
    };
    this.saveResults([...this.results.filter(item => item.id !== saved.id), saved]);
  }

  getJob(id) {
    if (typeof id !== "string") throw new Error("AI 작업 ID를 확인하세요.");
    const job = this.jobs.get(id) || this.results.find(row => row.id === id);
    if (!job) throw new Error("AI 결과를 찾을 수 없습니다.");
    return this.jobSnapshot(job, true);
  }

  deleteResult(id) {
    if (typeof id !== "string") throw new Error("AI 결과 ID를 확인하세요.");
    this.saveResults(this.results.filter(item => item.id !== id));
    const job = this.jobs.get(id);
    if (job && ["preparing", "running"].includes(job.status)) this.cancel(id);
    this.jobs.delete(id);
    if (this.latestJobId === id) this.latestJobId = null;
    this.emit();
    return this.snapshot();
  }

  async quiesceAnalysis() {
    const jobs=[...this.jobs.values()].filter(job=>['api','cli','local'].includes(job.mode)&&job.controller);
    for(const job of jobs)this.cancel(job.id);
    await Promise.allSettled(jobs.map(job=>job.completion));
  }

  clearResults({removeFile=true}={}) {
    for (const job of this.jobs.values()) if (["api", "cli"].includes(job.mode) && job.controller && ["preparing", "running"].includes(job.status)) this.cancel(job.id);
    for (const [id, job] of this.jobs) if (["api", "cli"].includes(job.mode)) this.jobs.delete(id);
    if (!this.jobs.has(this.latestJobId)) this.latestJobId = null;
    if(removeFile)fs.rmSync(this.resultsFile, { force: true });
    this.results = [];
    this.emit();
    return this.snapshot();
  }

  async deleteResultsForPlatform(platform, sessionIds = []) {
    // A mixed result can contain chat excerpts even when its selected platform was
    // not retained by an older version. Unknown/mixed scopes are removed conservatively.
    const matches = item => {
      const selected = item.preview?.scope?.platform || item.scope?.platform;
      const ids = item.preview?.scope?.sessionIds || item.scopeSessionIds || (item.scope?.sessionId ? [item.scope.sessionId] : []);
      if (platform === "youtube" && typeof item.preview?.includesYoutube === "boolean") return item.preview.includesYoutube;
      return !selected || selected === platform || !ids.length || ids.some(id => sessionIds.includes(id));
    };
    const jobs = [...this.jobs.values()].filter(job => ["api", "cli"].includes(job.mode) && matches(job));
    for (const job of jobs) job.controller?.abort();
    await Promise.all(jobs.map(job => job.completion));
    for (const job of jobs) {
      const directory = path.join(this.jobsDirectory, job.id);
      if (fs.existsSync(directory) && !this.removeJobDirectory(directory, job.id)) throw new Error("AI 임시 기록 경로를 확인한 뒤 YouTube 정리를 재시도하세요.");
      this.jobs.delete(job.id);
    }
    this.saveResults(this.results.filter(item => !matches(item)));
    if (!this.jobs.has(this.latestJobId)) this.latestJobId = null;
    this.emit();
  }
  retentionMatches(item, before, sessionIds) {
    if (item.preview?.includesYoutube === false) return false;
    const scope = item.preview?.scope || item.scope || {};
    const ids = scope.sessionIds || item.scopeSessionIds || (scope.sessionId ? [scope.sessionId] : []);
    const mayContainYoutube = !scope.platform || scope.platform === "youtube";
    return (ids.some(id => sessionIds.includes(id)) || mayContainYoutube && (!ids.length || !Number.isFinite(Date.parse(item.createdAt)) || Date.parse(item.createdAt) <= before));
  }
  async deleteResultsForRetention(before, sessionIds) {
    const jobs = [...this.jobs.values()].filter(job => ["api", "cli"].includes(job.mode) && this.retentionMatches(job, before, sessionIds));
    for (const job of jobs) job.controller?.abort();
    await Promise.all(jobs.map(job => job.completion));
    for (const job of jobs) {
      const directory = path.join(this.jobsDirectory, job.id);
      if (fs.existsSync(directory) && !this.removeJobDirectory(directory, job.id)) throw new Error("AI 임시 기록을 정리하지 못했습니다.");
      this.jobs.delete(job.id);
    }
    this.saveResults(this.results.filter(item => !this.retentionMatches(item, before, sessionIds)));
    if (!this.jobs.has(this.latestJobId)) this.latestJobId = null;
    this.emit();
  }

  async deleteResultsForDates(deletions) {
    if (!deletions.length) return;
    const matches=item=>require('./ai-date-dependencies.cjs').matchesDeletedDates(item,deletions);
    const jobs=[...this.jobs.values()].filter(job=>['api','cli'].includes(job.mode)&&matches(job));
    for(const job of jobs)this.cancel(job.id);
    await Promise.allSettled(jobs.map(job=>job.completion));
    const removed=this.results.filter(matches),retained=this.results.filter(item=>!matches(item));
    // Remove abandoned prompt files before forgetting their result IDs. A
    // failed removal remains retryable even for jobs evicted from memory.
    for(const id of new Set([...jobs.map(job=>job.id),...removed.map(result=>result.id)])){
      const directory=path.join(this.jobsDirectory,id);
      if(fs.existsSync(directory)&&!this.removeJobDirectory(directory,id))throw Error('AI 임시 기록 경로를 확인하세요.');
    }
    if(retained.length!==this.results.length&&!this.saveResults(retained))throw Error('AI 결과를 암호화 저장하지 못했습니다.');
    for(const job of jobs)this.jobs.delete(job.id);
    if (!this.jobs.has(this.latestJobId)) this.latestJobId = null;
    this.emit();
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job || !job.controller || !["preparing", "running"].includes(job.status)) return { canceled: false };
    job.controller.abort();
    job.status = "canceled";
    job.error = "AI 분석을 취소했습니다.";
    job.finishedAt = new Date().toISOString();
    this.emit();
    return { canceled: true };
  }

  cancelAll() {
    for (const job of this.jobs.values()) if (job.controller && ["preparing", "running"].includes(job.status)) this.cancel(job.id);
  }

  updateCheckState(key, installedVersion, fallback = {}) {
    const check = this.updateChecks.get(key);
    const status = check?.status || fallback.updateCheckStatus || "unchecked";
    const latestVersion = check?.latestVersion || fallback.latestVersion;
    const checkedAt = check?.checkedAt ?? fallback.updateCheckedAt;
    const error = check?.error || fallback.updateCheckError;
    return {
      updateCheckStatus: status,
      updateAvailable: status === "checked" && typeof installedVersion === "string" && typeof latestVersion === "string"
        && compareVersions(latestVersion.replace(/^v/, ""), installedVersion.replace(/^v/, "")) > 0,
      ...(typeof latestVersion === "string" ? { latestVersion: trimText(latestVersion, 160) } : {}),
      ...(Number.isFinite(checkedAt) ? { updateCheckedAt: checkedAt } : {}),
      ...(status === "failed" && error ? { updateCheckError: trimText(this.redact(safeError(error)), 300) } : {}),
    };
  }

  async cachedUpdateCheck(key, check, { force = false } = {}) {
    const running = this.updateCheckRequests.get(key);
    if (running) return running;
    const cached = this.updateChecks.get(key);
    if (!force && cached && Number.isFinite(cached.checkedAt) && this.now() - cached.checkedAt < UPDATE_CHECK_TTL_MS) return cached;
    this.updateChecks.set(key, { ...cached, status: "checking" });
    this.emit();
    const request = (async () => {
      let result;
      try { result = { ...(await check()), status: "checked", checkedAt: this.now() }; }
      catch (error) { result = { status: "failed", checkedAt: this.now(), error: trimText(safeError(error, this.secretValues()), 300) }; }
      this.updateChecks.set(key, result);
      this.updateCheckRequests.delete(key);
      this.emit();
      return result;
    })();
    this.updateCheckRequests.set(key, request);
    return request;
  }

  async latestUpdateCatalog(force) {
    if (this.updateCatalogRequest) return this.updateCatalogRequest;
    if (!force && this.updateCatalog && this.now() - this.updateCatalog.checkedAt < UPDATE_CHECK_TTL_MS) return this.updateCatalog.catalog;
    const request = (async () => {
      const latest = await this.components.catalog({ refresh: true });
      if (latest.stale) throw new Error("연결 모듈의 최신 버전을 확인하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.");
      if (!Array.isArray(latest.components)) throw new Error("연결 모듈 버전 정보가 올바르지 않습니다.");
      this.updateCatalog = { catalog: latest, checkedAt: this.now() };
      return latest;
    })();
    this.updateCatalogRequest = request;
    try { return await request; }
    finally { if (this.updateCatalogRequest === request) this.updateCatalogRequest = null; }
  }

  async checkComponentUpdate(provider, { force = false } = {}) {
    if (provider.custom || !this.components) return { status: "unchecked" };
    const binding = this.adapterBinding(provider);
    const componentId = binding.componentId || provider.id;
    if (typeof this.components.catalog !== "function" && typeof this.components.info !== "function") return { status: "unchecked" };
    const result = await this.cachedUpdateCheck(`adapter:${componentId}`, async () => {
      let latest;
      let component;
      if (typeof this.components.catalog === "function") {
        const currentCatalog = await this.latestUpdateCatalog(force);
        latest = currentCatalog.components.find(row => row.id === componentId);
        component = this.components.snapshot?.().byId?.[componentId];
      } else {
        const info = await this.components.info(componentId);
        if (info.stale) throw new Error("연결 모듈의 최신 버전을 확인하지 못했습니다.");
        latest = info.latest;
        component = info.component;
      }
      if (typeof latest?.version !== "string") throw new Error("이 연결 모듈의 최신 버전을 찾을 수 없습니다.");
      return { latestVersion: latest.version, latest, component };
    }, { force });
    if (result.status === "checked") this.adapterInfo.set(provider.id, { latest: result.latest, component: result.component });
    return result;
  }

  async checkRuntimeUpdate(provider, { force = false } = {}) {
    const adapter = this.adapterBinding(provider).adapter;
    const runtimeId = adapter?.provider?.cliId;
    const current = runtimeId && this.runtimeSnapshot().byId?.[runtimeId];
    if (!runtimeId || !current?.version || typeof this.runtime?.info !== "function") return { status: "unchecked" };
    return this.cachedUpdateCheck(`runtime:${runtimeId}`, async () => {
      const info = await this.runtime.info(runtimeId, { runtime: adapter.runtime, force });
      if (typeof info.latestVersion !== "string") throw new Error("CLI 최신 버전 정보가 올바르지 않습니다.");
      return { latestVersion: info.latestVersion };
    }, { force });
  }

  async checkUpdates(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    const [component, cli] = await Promise.all([
      this.checkComponentUpdate(provider, { force: payload.force === true }),
      this.checkRuntimeUpdate(provider, { force: payload.force === true }),
    ]);
    return { providerId: provider.id, component, cli, state: this.snapshot() };
  }

  async checkAdapters(payload = {}) {
    if (!this.components) throw new Error("AI 연결 모듈 관리자를 사용할 수 없습니다.");
    const providers = payload.providerId
      ? [this.requireAdded(payload.providerId)]
      : [...this.builtins, ...this.settings.customProviders].filter(provider => this.config(provider).added && !provider.custom);
    const results = await Promise.all(providers.map(async provider => {
      const check = await this.checkComponentUpdate(provider, { force: true });
      const component = this.components.snapshot?.().byId?.[this.adapterBinding(provider).componentId || provider.id];
      return { providerId: provider.id, component, latest: check.latest,
        updateAvailable: this.updateCheckState(`adapter:${this.adapterBinding(provider).componentId || provider.id}`, component?.version).updateAvailable,
        ...(check.error ? { error: check.error } : {}) };
    }));
    return { results, state: this.snapshot() };
  }

  async startAdapterAction(action, payload = {}) {
    if (!this.components) throw new Error("AI 연결 모듈 관리자를 사용할 수 없습니다.");
    const provider = this.requireAdded(payload.providerId);
    const binding = this.adapterBinding(provider);
    const componentId = binding.componentId || provider.id;
    if (!["ai-adapter-install", "ai-adapter-update", "ai-adapter-remove", "ai-adapter-rollback"].includes(action)) throw new Error("지원하지 않는 연결 모듈 작업입니다.");
    const operationKey = `adapter:${componentId}`;
    const currentOperation = this.componentOperations.get(operationKey);
    if (currentOperation) {
      if (currentOperation.action !== action) throw new Error("이 연결 모듈에서 다른 작업이 진행 중입니다.");
      currentOperation.providers.add(provider.id);
      return { id: currentOperation.job.id };
    }
    const activeAuth = [...this.loginAttempts.values()].find(attempt => attempt.componentId === componentId);
    if (activeAuth) throw new Error(activeAuth.operation === "logout" ? "로그아웃이 끝난 뒤 연결 모듈을 변경하세요." : "로그인이 끝난 뒤 연결 모듈을 변경하세요.");
    const job = this.startJob({ providerId: provider.id, mode: "adapter", model: "", effort: "default", request: "", text: "", error: "", runtimeId: componentId });
    const operation = { key: operationKey, action, componentId, providers: new Set([provider.id]), job, promise: null };
    this.componentOperations.set(operationKey, operation);
    operation.promise = (async () => {
      try {
        job.status = "running";
        this.emit();
        if (action === "ai-adapter-remove") {
          const inUse = [...this.builtins, ...this.settings.customProviders].some(other => other.id !== provider.id && this.adapterBinding(other).componentId === componentId && this.config(other).enabled);
          if (inUse) throw new Error("다른 활성 AI 연결이 사용하는 공용 연결 모듈은 제거할 수 없습니다.");
        }
        if (action === "ai-adapter-install") await this.components.install(componentId, { signal: job.controller.signal, version: payload.version });
        else if (action === "ai-adapter-update") await this.components.update(componentId, { signal: job.controller.signal, version: payload.version });
        else if (action === "ai-adapter-remove") await this.components.remove(componentId);
        else if (action === "ai-adapter-rollback") await this.components.rollback(componentId);
        else throw new Error("지원하지 않는 연결 모듈 작업입니다.");
        const state = this.components.snapshot().byId?.[componentId];
        this.adapterCache.delete(componentId);
        if (state?.version) {
          const adapter = this.components.load(componentId);
          if (adapter?.abiVersion === 1) this.adapterCache.set(componentId, adapter);
        }
        this.invalidateAdapterModels(componentId);
        job.status = "completed";
        job.progress = 1;
      } catch (error) {
        job.status = job.controller?.signal.aborted ? "canceled" : "failed";
        job.error = safeError(error, this.secretValues());
      } finally {
        job.finishedAt = new Date().toISOString();
        job.controller = null;
        if (this.componentOperations.get(operationKey) === operation) this.componentOperations.delete(operationKey);
        this.emit();
      }
    })();
    return { id: job.id };
  }

  async startRuntimeAction(action, payload) {
    const provider = this.requireAdded(payload.providerId);
    const adapter = this.adapterFor(provider.id, { required: true });
    const adapterComponentId = provider.id;
    const componentId = adapter.provider.cliId;
    if (!componentId || !this.runtime) throw new Error("이 연결에는 관리할 CLI가 없습니다.");
    if (!["ai-install", "ai-update", "ai-component-remove", "ai-rollback"].includes(action)) throw new Error("지원하지 않는 AI 런타임 동작입니다.");
    const operationKey = `runtime:${componentId}`;
    const currentOperation = this.componentOperations.get(operationKey);
    if (currentOperation) {
      if (currentOperation.action !== action) throw new Error("이 CLI 런타임에서 다른 작업이 진행 중입니다.");
      currentOperation.providers.add(provider.id);
      return { id: currentOperation.job.id };
    }
    const refreshAdapter = action === "ai-install" || action === "ai-update";
    const adapterOperationKey = `adapter:${adapterComponentId}`;
    if (refreshAdapter && this.componentOperations.has(adapterOperationKey))
      throw new Error("연결 모듈 작업이 끝난 뒤 CLI를 설치하세요.");
    const activeAuth = [...this.loginAttempts.values()].find(attempt => attempt.runtimeId === componentId || refreshAdapter && attempt.componentId === adapterComponentId);
    if (activeAuth) throw new Error(activeAuth.operation === "logout" ? "로그아웃이 끝난 뒤 CLI 런타임을 변경하세요." : "로그인이 끝난 뒤 CLI 런타임을 변경하세요.");
    if (action === "ai-component-remove") {
      for (const other of [...this.builtins, ...this.settings.customProviders]) {
        if (other.id !== provider.id && this.adapterFor(other.id)?.provider?.cliId === componentId && this.config(other).enabled)
          throw new Error("다른 활성 AI 연결이 사용하는 공용 CLI는 제거할 수 없습니다.");
      }
    }
    const job = this.startJob({ providerId: provider.id, mode: "runtime", model: "", effort: "default", runtimeId: componentId, request: "", text: "", error: "" });
    const operation = { key: operationKey, action, componentId, providers: new Set([provider.id]), job, promise: null };
    this.componentOperations.set(operationKey, operation);
    if (refreshAdapter) this.componentOperations.set(adapterOperationKey, operation);
    operation.promise = (async () => {
      let adapterPin = null;
      try {
        job.status = "running"; this.emit();
        if (refreshAdapter) {
          if (typeof this.components?.update !== "function") throw new Error("최신 연결 모듈을 확인할 수 없습니다. 연결 모듈을 업데이트하세요.");
          const oldVersion = this.components.snapshot?.().byId?.[adapterComponentId]?.version;
          await this.components.update(adapterComponentId, { refresh: true, signal: job.controller.signal });
          job.controller.signal.throwIfAborted();
          adapterPin = await this.components.pin(adapterComponentId);
          const latestAdapter = adapterPin?.adapter;
          if (latestAdapter?.abiVersion !== 1 || latestAdapter.provider?.id !== adapterComponentId || latestAdapter.provider.cliId !== componentId)
            throw new Error("연결 모듈의 CLI 구성이 변경되었습니다. 설치를 다시 시작하세요.");
          this.adapterCache.set(adapterComponentId, latestAdapter);
          if (oldVersion && oldVersion !== adapterPin.version) this.invalidateAdapterModels(adapterComponentId);
          job.controller.signal.throwIfAborted();
          await this.runtime.install(componentId, { version: payload.version, signal: job.controller.signal, runtime: latestAdapter.runtime });
          job.controller.signal.throwIfAborted();
        }
        else if (action === "ai-component-remove") await this.runtime.remove(componentId, { runtime: adapter.runtime });
        else if (action === "ai-rollback") await this.runtime.rollback(componentId, { runtime: adapter.runtime });
        else throw new Error("지원하지 않는 AI 런타임 동작입니다.");
        job.status = "completed"; job.progress = 1;
      } catch (error) {
        job.status = job.controller?.signal.aborted ? "canceled" : "failed";
        job.error = safeError(error);
      } finally {
        if (adapterPin) try { this.components.release(adapterComponentId, adapterPin.version); } catch {}
        job.finishedAt = new Date().toISOString(); job.controller = null;
        if (this.componentOperations.get(operationKey) === operation) this.componentOperations.delete(operationKey);
        if (this.componentOperations.get(adapterOperationKey) === operation) this.componentOperations.delete(adapterOperationKey);
        this.emit();
      }
    })();
    return { id: job.id };
  }

  async finishLoginAttempt(attempt, status) {
    if (!attempt || attempt.finished) return;
    attempt.finished = true;
    if (this.loginAttempts.get(attempt.providerId) === attempt) this.loginAttempts.delete(attempt.providerId);
    if (attempt.operation === "logout" && status === "succeeded") {
      try { await this.completeSuccessfulLogout(this.provider(attempt.providerId), attempt.logoutMode); }
      catch {}
    }
    if (attempt.operation === "login" && status === "succeeded") {
      this.settings.cliSessions ||= {};
      this.settings.cliSessions[attempt.providerId] = true;
      try { this.saveSettings(); }
      catch { this.loginErrors.set(attempt.providerId, { error: "CLI 로그인 상태를 저장하지 못했습니다." }); }
    }
    if (attempt.operation === "logout" && !(status === "waiting" && attempt.logoutKind === "terminal")) this.loginModes.delete(attempt.providerId);
    if (attempt.runtimePinned) {
      try { await this.runtime?.release?.(attempt.runtimeId); } catch {}
      attempt.runtimePinned = false;
    }
    if (attempt.componentPinned) {
      try { await this.components?.release?.(attempt.componentId, attempt.componentVersion); } catch {}
      attempt.componentPinned = false;
    }
    if (attempt.directoryId && attempt.cwd && fs.existsSync(attempt.cwd)) {
      try { this.removeJobDirectory(attempt.cwd, attempt.directoryId); } catch {}
    }
    this.emit();
  }

  async cancelLogin(providerId) {
    const provider = this.requireAdded(providerId);
    const attempt = this.loginAttempts.get(providerId);
    if (attempt?.starting && !attempt.managerStarted) {
      attempt.cancelRequested = true;
      try { attempt.controller?.abort(); } catch {}
      try { await attempt.preparing; } catch {}
    }
    const active = this.loginAttempts.get(providerId);
    const state = this.loginState(provider);
    if ((active || state.kind === "terminal" && state.status === "waiting" && state.terminalClosed) && this.loginManager?.cancel) {
      let state;
      try { state = await this.loginManager.cancel(providerId); }
      finally { await this.finishLoginAttempt(active, state?.status); }
    }
    this.loginErrors.delete(providerId);
    this.emit();
    return this.loginState(provider);
  }

  async loginStatus(providerId) {
    const provider = this.requireAdded(providerId);
    const state = this.loginState(provider);
    if (state.operation === "login" && state.kind === "terminal" && ["waiting", "verifying"].includes(state.status)) {
      await this.loginManager?.checkLogin?.(provider.id);
    }
    return this.loginState(provider);
  }

  async login(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    const config = this.config(provider);
    const current = this.loginState(provider);
    const requestedMode = payload.mode === "cli" ? "cli" : config.mode;
    if (requestedMode !== "cli" || current.kind === "api-key" || !current.supported) return current;
    const currentAttempt = this.loginAttempts.get(provider.id);
    if (currentAttempt) {
      if (currentAttempt.operation === "login") return current;
      throw new Error("로그아웃이 끝난 뒤 로그인하세요.");
    }
    if (!this.loginManager || !this.components || !this.runtime) {
      this.loginErrors.set(provider.id, { error: "로그인 실행 환경을 사용할 수 없습니다." });
      return this.loginState(provider);
    }

    const binding = this.adapterBinding(provider, { required: true });
    const componentId = binding.componentId || provider.id;
    if (this.componentOperations.has(`adapter:${componentId}`)) throw new Error("연결 모듈 작업이 끝난 뒤 로그인하세요.");
    const runtimeId = binding.adapter?.provider?.cliId;
    if (runtimeId && this.componentOperations.has(`runtime:${runtimeId}`)) throw new Error("CLI 런타임 작업이 끝난 뒤 로그인하세요.");
    const attempt = {
      providerId: provider.id, operation: "login", componentId, runtimeId: "", componentVersion: null,
      componentPinned: false, runtimePinned: false, directoryId: null, cwd: null,
      starting: true, managerStarted: false, cancelRequested: false, finished: false, controller: new AbortController(),
    };
    attempt.preparing = new Promise(resolve => { attempt.resolvePreparing = resolve; });
    this.loginAttempts.set(provider.id, attempt);
    this.loginErrors.delete(provider.id);
    this.loginOutcomes.delete(provider.id);
    this.emit();
    void this.prepareLogin(attempt, provider);
    return this.loginState(provider);
  }

  async prepareLogin(attempt, provider) {
    try {
      if (typeof this.components.update !== "function") throw new Error("module-update");
      const oldVersion = this.components.snapshot?.().byId?.[attempt.componentId]?.version;
      await this.components.update(attempt.componentId, { refresh: true, signal: attempt.controller.signal });
      if (attempt.cancelRequested) throw new Error("canceled");
      const componentPin = await this.components.pin(attempt.componentId);
      if (!componentPin?.adapter || componentPin.adapter.abiVersion !== 1) throw new Error("adapter");
      attempt.componentVersion = componentPin.version;
      attempt.componentPinned = true;
      if (oldVersion && oldVersion !== componentPin.version) this.invalidateAdapterModels(attempt.componentId);
      const adapter = componentPin.adapter;
      this.adapterCache.set(attempt.componentId, adapter);
      const descriptor = adapter.cli?.auth;
      const kind = descriptor?.kind;
      if (!descriptor || !LOGIN_KINDS.has(kind) || kind === "api-key") throw new Error("auth");
      if (descriptor.requiresTty === true && kind !== "terminal") throw new Error("tty");
      const runtimeId = adapter.provider?.cliId;
      if (typeof runtimeId !== "string" || !runtimeId) throw new Error("runtime");
      attempt.runtimeId = runtimeId;
      const executable = await this.runtime.pin(runtimeId, { runtime: adapter.runtime });
      if (!executable || typeof executable !== "string" || !path.isAbsolute(executable) || !/\.exe$/i.test(executable)) throw new Error("executable");
      attempt.runtimePinned = true;
      if (attempt.cancelRequested) throw new Error("canceled");

      const directoryId = crypto.randomUUID();
      const cwd = path.join(this.jobsDirectory, directoryId);
      this.assertJobStorage();
      fs.mkdirSync(cwd, { recursive: false });
      attempt.directoryId = directoryId;
      attempt.cwd = cwd;
      const started = await this.loginManager.start({
        providerId: provider.id, descriptor, executable,
        env: this.envFor(provider, undefined, adapter.provider, adapter), cwd,
        operation: "login", force: true, signal: attempt.controller.signal,
        onPhase: async event => {
          if (event?.phase === "signed-out") this.clearConnectionState(provider, { clearKey: false, clearCliSession: true });
        },
        onExit: event => this.finishLoginAttempt(attempt, event?.status),
      });
      attempt.managerStarted = ["starting", "waiting", "verifying"].includes(started?.state?.status);
      const state = started?.state || this.loginManager.snapshot(provider.id) || {};
      if (!attempt.managerStarted || state.supported === false || LOGIN_STATUSES.has(state.status) && !["starting", "waiting", "verifying"].includes(state.status))
        await this.finishLoginAttempt(attempt, state.status);
      this.emit();
    } catch (error) {
      if (!attempt.cancelRequested) {
        const errorMessage = error?.message === "executable" || error?.message === "runtime"
          ? "CLI를 설치한 뒤 로그인하세요."
          : error?.code === "CLI_PROFILE_UNAVAILABLE"
            ? safeError(error, this.secretValues())
          : error?.message === "auth" || error?.message === "tty"
            ? "이 CLI 로그인 방식은 지원되지 않습니다. 연결 모듈을 업데이트하세요."
            : error?.message === "module-update"
              ? "최신 연결 모듈을 확인하지 못했습니다. 연결 모듈을 업데이트하세요."
              : "로그인을 시작하지 못했습니다. 연결 모듈과 CLI 설치를 확인하세요.";
        this.loginErrors.set(provider.id, { error: errorMessage });
        this.loginOutcomes.set(provider.id, { operation: "login", status: "failed", error: errorMessage });
      } else {
        this.loginOutcomes.set(provider.id, { operation: "login", status: "canceled", message: "로그인이 취소되었습니다." });
      }
      if (attempt.managerStarted) {
        try { await this.loginManager.cancel(provider.id); } catch {}
      }
      await this.finishLoginAttempt(attempt, attempt.cancelRequested ? "canceled" : "failed");
    } finally {
      attempt.starting = false;
      attempt.resolvePreparing?.();
      this.emit();
    }
  }

  async logout(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    const active = this.loginAttempts.get(provider.id);
    if (active) {
      if (active.operation === "logout") return this.loginState(provider);
      throw new Error("로그인이 끝난 뒤 로그아웃하세요.");
    }
    const config = this.config(provider);
    const requestedMode = payload.mode === "api" ? "api" : payload.mode === "cli" ? "cli" : config.mode;
    const binding = this.adapterBinding(provider);
    const adapter = binding.adapter;
    const auth = adapter?.cli?.auth;
    const apiLogout = provider.custom || requestedMode === "api" || auth?.logoutKind === "api-key";
    if (apiLogout) {
      if (this.currentJob()) throw new Error("다른 AI 작업이 끝난 뒤 로그아웃하세요.");
      this.loginErrors.delete(provider.id);
      this.loginOutcomes.set(provider.id, { operation: "logout", status: "starting", message: "저장된 연결을 해제하고 있습니다." });
      this.loginModes.set(provider.id, requestedMode);
      this.emit();
      try { return await this.completeSuccessfulLogout(provider, requestedMode); }
      catch (error) {
        this.loginOutcomes.set(provider.id, { operation: "logout", status: "failed", error: safeError(error, this.secretValues()) });
        this.loginErrors.set(provider.id, { error: "저장된 AI 연결을 해제하지 못했습니다." });
        this.emit();
        throw new Error("저장된 AI 연결을 해제하지 못했습니다.");
      }
    }
    if (!this.loginManager || !this.components || !this.runtime || !adapter?.provider?.cliId)
      throw new Error("CLI 로그아웃 환경을 사용할 수 없습니다.");
    const componentId = binding.componentId || provider.id;
    const runtimeId = adapter.provider.cliId;
    if (this.componentOperations.has(`adapter:${componentId}`)) throw new Error("연결 모듈 작업이 끝난 뒤 로그아웃하세요.");
    if (this.componentOperations.has(`runtime:${runtimeId}`)) throw new Error("CLI 런타임 작업이 끝난 뒤 로그아웃하세요.");
    if (this.currentJob()) throw new Error("다른 AI 작업이 끝난 뒤 로그아웃하세요.");
    const attempt = {
      providerId: provider.id, operation: "logout", componentId, runtimeId: "", componentVersion: null,
      componentPinned: false, runtimePinned: false, directoryId: null, cwd: null,
      logoutMode: requestedMode, logoutKind: auth?.logoutKind,
      starting: true, managerStarted: false, cancelRequested: false, finished: false, controller: new AbortController(),
    };
    attempt.preparing = new Promise(resolve => { attempt.resolvePreparing = resolve; });
    this.loginAttempts.set(provider.id, attempt);
    this.loginErrors.delete(provider.id);
    this.loginOutcomes.delete(provider.id);
    this.loginModes.set(provider.id, requestedMode);
    this.emit();
    void this.prepareLogout(attempt, provider);
    return this.loginState(provider);
  }

  async prepareLogout(attempt, provider) {
    try {
      if (typeof this.components.update !== "function") throw new Error("module-update");
      const oldVersion = this.components.snapshot?.().byId?.[attempt.componentId]?.version;
      await this.components.update(attempt.componentId, { refresh: true, signal: attempt.controller.signal });
      if (attempt.cancelRequested) throw new Error("canceled");
      const componentPin = await this.components.pin(attempt.componentId);
      if (!componentPin?.adapter || componentPin.adapter.abiVersion !== 1) throw new Error("adapter");
      attempt.componentVersion = componentPin.version;
      attempt.componentPinned = true;
      if (oldVersion && oldVersion !== componentPin.version) this.invalidateAdapterModels(attempt.componentId);
      const adapter = componentPin.adapter;
      this.adapterCache.set(attempt.componentId, adapter);
      const descriptor = adapter.cli?.auth;
      const logoutKind = descriptor?.logoutKind;
      attempt.logoutKind = logoutKind;
      if (logoutKind === "api-key") {
        await this.finishLoginAttempt(attempt, "succeeded");
        return;
      }
      if (!descriptor || !LOGOUT_KINDS.has(logoutKind) || !["command", "terminal", "acp"].includes(logoutKind)) throw new Error("logout-metadata");
      if (logoutKind === "terminal" && !descriptor.logoutInstructions) throw new Error("logout-instructions");
      const runtimeId = adapter.provider?.cliId;
      if (typeof runtimeId !== "string" || !runtimeId) throw new Error("runtime");
      attempt.runtimeId = runtimeId;
      const executable = await this.runtime.pin(runtimeId, { runtime: adapter.runtime });
      if (!executable || typeof executable !== "string" || !path.isAbsolute(executable) || !/\.exe$/i.test(executable)) throw new Error("executable");
      attempt.runtimePinned = true;
      if (attempt.cancelRequested) throw new Error("canceled");

      const directoryId = crypto.randomUUID();
      const cwd = path.join(this.jobsDirectory, directoryId);
      this.assertJobStorage();
      fs.mkdirSync(cwd, { recursive: false });
      attempt.directoryId = directoryId;
      attempt.cwd = cwd;
      const started = await this.loginManager.start({
        providerId: provider.id, descriptor, executable,
        env: this.envFor(provider, undefined, adapter.provider, adapter), cwd,
        operation: "logout", signal: attempt.controller.signal,
        onExit: event => this.finishLoginAttempt(attempt, event?.status),
      });
      attempt.managerStarted = ["starting", "waiting", "verifying"].includes(started?.state?.status);
      const state = started?.state || this.loginManager.snapshot(provider.id) || {};
      if (!attempt.managerStarted || state.supported === false || LOGIN_STATUSES.has(state.status) && !["starting", "waiting", "verifying"].includes(state.status))
        await this.finishLoginAttempt(attempt, state.status);
      this.emit();
    } catch (error) {
      if (!attempt.cancelRequested) {
        const message = error?.message === "logout-metadata" || error?.message === "logout-instructions"
          ? "연결 모듈에 공식 로그아웃 절차가 없습니다. 연결 모듈을 다시 확인하세요."
          : error?.code === "CLI_PROFILE_UNAVAILABLE"
            ? safeError(error, this.secretValues())
          : error?.message === "executable" || error?.message === "runtime"
            ? "CLI를 설치한 뒤 로그아웃하세요."
            : "CLI 로그아웃을 시작하지 못했습니다. 연결 모듈과 CLI 설치를 확인하세요.";
        this.loginErrors.set(provider.id, { error: message });
        this.loginOutcomes.set(provider.id, { operation: "logout", status: "failed", error: message });
      }
      if (attempt.managerStarted) {
        try { await this.loginManager.cancel(provider.id); } catch {}
      }
      await this.finishLoginAttempt(attempt, attempt.cancelRequested ? "canceled" : "failed");
    } finally {
      attempt.starting = false;
      attempt.resolvePreparing?.();
      this.emit();
    }
  }

  async confirmLogout(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    if (!this.loginManager || typeof this.loginManager.confirmLogout !== "function") throw new Error("수동 로그아웃 확인 기능을 사용할 수 없습니다.");
    if (this.loginAttempts.has(provider.id)) throw new Error("CLI 창이 닫힌 뒤 로그아웃을 확인하세요.");
    const observed = this.loginManager.snapshot(provider.id) || {};
    if (observed.operation !== "logout" || observed.status !== "waiting" || observed.terminalClosed !== true)
      throw new Error("공식 CLI 창을 닫은 뒤 로그아웃 완료를 확인하세요.");
    const state = await this.loginManager.confirmLogout(provider.id);
    if (state?.operation === "logout" && state.status === "succeeded") return this.completeSuccessfulLogout(provider, this.loginModes.get(provider.id) || this.config(provider).mode);
    if (state?.status === "failed") this.loginOutcomes.set(provider.id, { operation: "logout", status: "failed", error: state.error || "CLI 로그아웃을 확인하지 못했습니다." });
    this.emit();
    return this.loginState(provider);
  }

  async openLoginBrowser(payload = {}) {
    const provider = this.requireAdded(payload.providerId);
    if (!this.loginManager || provider.custom) throw new Error("공식 로그인 링크를 열 수 없습니다.");
    const binding = this.adapterBinding(provider, { required: true });
    const adapter = binding.adapter;
    const descriptor = adapter?.cli?.auth;
    if (!descriptor || !safeMetadataHttpsUrl(descriptor.keyUrl)) throw new Error("연결 모듈에 확인된 공식 API 키 페이지가 없습니다.");
    const mode = payload.mode === "api" ? "api" : payload.mode === "cli" ? "cli" : this.config(provider).mode;
    if (mode === "api" || descriptor.kind === "api-key") {
      const result = await this.loginManager.openBrowser(provider.id, { mode: "api", descriptor });
      if (result?.opened !== true) throw new Error("공식 API 키 페이지를 열지 못했습니다.");
      return { opened: true };
    }
    const result = await this.loginManager.openBrowser(provider.id, { mode: "cli", descriptor });
    if (result?.opened !== true) throw new Error("인증 브라우저를 열 수 없습니다. 먼저 CLI 로그인을 시작하세요.");
    return { opened: true };
  }

  async handle(action, payload = {}, context = {}) {
    switch (action) {
      case "ai-state": return this.snapshot();
      case "ai-model-options": return this.modelOptions(payload);
      case "ai-save": return this.save(payload);
      case "ai-assignment-save": return this.saveAssignment(payload);
      case "ai-assignment-clear": return this.clearAssignment(payload);
      case "ai-assignment-inherit": return this.setFunctionInheritance(payload);
      case "ai-cli-sharing": return this.setCliSharing(payload);
      case "ai-key-save": return this.saveKey(payload);
      case "ai-key-remove": return this.removeKey(payload.providerId);
      case "ai-provider-import": return this.importFile(context.dialog);
      case "ai-provider-add": return this.addProvider(payload.providerId);
      case "ai-provider-remove": return this.removeProvider(payload.providerId);
      case "ai-open-docs": case "ai-docs-open": return this.openDocs(payload.providerId, context.shell);
      case "ai-cli-login": case "ai-login": return this.login(payload);
      case "ai-logout": return this.logout(payload);
      case "ai-logout-confirm": return this.confirmLogout(payload);
      case "ai-login-status": return this.loginStatus(payload.providerId);
      case "ai-login-cancel": return this.cancelLogin(payload.providerId);
      case "ai-login-open-browser": return this.openLoginBrowser(payload);
      case "ai-detect": return this.detect(payload);
      case "ai-install": case "ai-update": case "ai-component-remove": case "ai-rollback": case "ai-component-rollback": return this.startRuntimeAction(action === "ai-component-rollback" ? "ai-rollback" : action, payload);
      case "ai-adapter-check": return this.checkAdapters(payload);
      case "ai-update-check": return this.checkUpdates(payload);
      case "ai-adapter-install": case "ai-adapter-update": case "ai-adapter-remove": case "ai-adapter-rollback": return this.startAdapterAction(action, payload);
      case "ai-models": return this.modelList(payload);
      case "ai-quota-refresh": return this.refreshQuota(payload);
      case "ai-preview": {
        if (context.historyBusy || context.isHistoryBusy?.()) throw new Error("선택한 기록을 정리 중입니다.");
        const { config } = this.analysisSelection(payload);
        const mode = config.mode;
        const sessionScope = normalizeScope(payload.scope);
        const sessions = selectAiSessions(context.sessions(sessionScope.sessionId), sessionScope);
        const built = await this.contextBuilder({ store: context.timelineStore, sessions, scope: sessionScope, includeIdentity: payload.includeIdentity === true, budget: undefined, mode, request: payload.prompt, signal: undefined });
        return built.preview;
      }
      case "ai-run": {
        if (context.historyBusy || context.isHistoryBusy?.()) throw new Error("선택한 기록을 정리 중입니다.");
        return this.startAnalysis(payload, context);
      }
      case "ai-cancel": return this.cancel(payload.id);
      case "ai-job-status": return this.getJob(payload.id);
      case "ai-results-get": return this.getJob(payload.id);
      case "ai-result-delete": return this.deleteResult(payload.id);
      case "ai-results-clear": return this.clearResults();
      default: throw new Error("지원하지 않는 AI 요청입니다.");
    }
  }

  shutdown() {
    this.deleted = true;
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
    this.notifyTimer = null;
    this.cancelAll();
    let shutdown;
    try { shutdown = this.loginManager?.shutdown?.(); } catch { shutdown = null; }
    if (shutdown && typeof shutdown.then === "function") {
      return Promise.resolve(shutdown).catch(() => {}).then(async () => {
        await Promise.all([...this.loginAttempts.values()].map(attempt => this.finishLoginAttempt(attempt)));
      });
    }
    if (!this.loginAttempts.size) return undefined;
    return Promise.all([...this.loginAttempts.values()].map(attempt => this.cancelLogin(attempt.providerId))).catch(() => {});
  }
}

module.exports = { CommonAiService, safeError, SECRET_ENV, RESULTS_BYTES_LIMIT, RESULT_LIMIT };
