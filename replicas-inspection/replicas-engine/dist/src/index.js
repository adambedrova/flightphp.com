#!/usr/bin/env node

// src/index.ts
import { serve } from "@hono/node-server";
import { Hono as Hono2 } from "hono";
import { readFile as readFile13 } from "fs/promises";
import { execSync } from "child_process";
import { randomUUID as randomUUID5 } from "crypto";

// src/managers/github-token-manager.ts
import { promises as fs } from "fs";
import path from "path";

// src/engine-env.ts
import { homedir } from "os";
import { join } from "path";
function readEnv(name) {
  const value = process.env[name]?.trim();
  return value ? value : void 0;
}
function parsePort(value) {
  if (!value) {
    return 3737;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Invalid engine environment: REPLICAS_ENGINE_PORT must be a positive integer");
  }
  return parsed;
}
function requireDefined(value, name) {
  if (value === void 0 || value === null) {
    throw new Error(`Invalid engine environment: ${name} is required`);
  }
  return value;
}
function requireValidURL(value, name) {
  try {
    new URL(value);
    return value;
  } catch {
    throw new Error(`Invalid engine environment: ${name} must be a valid URL`);
  }
}
var IS_WARMING_MODE = process.argv.includes("--warming");
function loadEngineEnv() {
  const HOME_DIR = homedir();
  const env = {
    // Defined: always available
    REPLICAS_ENGINE_SECRET: requireDefined(readEnv("REPLICAS_ENGINE_SECRET"), "REPLICAS_ENGINE_SECRET"),
    REPLICAS_ENGINE_PORT: parsePort(readEnv("REPLICAS_ENGINE_PORT")),
    MONOLITH_URL: requireValidURL(requireDefined(readEnv("MONOLITH_URL"), "MONOLITH_URL"), "MONOLITH_URL"),
    GH_TOKEN: readEnv("GH_TOKEN"),
    HOME_DIR,
    WORKSPACE_ROOT: join(HOME_DIR, "workspaces"),
    // Runtime: may not be set during warming
    WORKSPACE_ID: readEnv("WORKSPACE_ID"),
    WORKSPACE_BRANCH_NAME: readEnv("WORKSPACE_BRANCH_NAME"),
    LINEAR_SESSION_ID: readEnv("LINEAR_SESSION_ID"),
    LINEAR_ACCESS_TOKEN: readEnv("LINEAR_ACCESS_TOKEN"),
    SLACK_BOT_TOKEN: readEnv("SLACK_BOT_TOKEN"),
    SLACK_CHANNEL_ID: readEnv("SLACK_CHANNEL_ID"),
    SLACK_THREAD_TS: readEnv("SLACK_THREAD_TS"),
    ANTHROPIC_API_KEY: readEnv("ANTHROPIC_API_KEY"),
    OPENAI_API_KEY: readEnv("OPENAI_API_KEY"),
    CLAUDE_CODE_USE_BEDROCK: readEnv("CLAUDE_CODE_USE_BEDROCK"),
    AWS_ACCESS_KEY_ID: readEnv("AWS_ACCESS_KEY_ID"),
    AWS_SECRET_ACCESS_KEY: readEnv("AWS_SECRET_ACCESS_KEY"),
    AWS_REGION: readEnv("AWS_REGION")
  };
  if (!IS_WARMING_MODE && !env.WORKSPACE_ID) {
    console.error("WORKSPACE_ID is not set \u2014 this is required in normal (non-warming) mode");
  }
  return env;
}
var ENGINE_ENV = loadEngineEnv();

// src/managers/base-refresh-manager.ts
var BaseRefreshManager = class {
  constructor(managerName, intervalMs = 15 * 60 * 1e3) {
    this.managerName = managerName;
    this.intervalMs = intervalMs;
    this.health = {
      isRunning: false,
      intervalMs: this.intervalMs,
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorMessage: null
    };
  }
  managerName;
  intervalMs;
  intervalHandle = null;
  health;
  async start() {
    if (this.intervalHandle) {
      return;
    }
    const skipReason = this.getSkipReason();
    if (skipReason) {
      console.log(`[${this.managerName}] Skipping: ${skipReason}`);
      return;
    }
    console.log(`[${this.managerName}] Starting token refresh service`);
    this.health.isRunning = true;
    const config = this.getRuntimeConfig();
    if (config) {
      this.health.lastAttemptAt = (/* @__PURE__ */ new Date()).toISOString();
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await this.doRefresh(config);
          this.health.lastSuccessAt = (/* @__PURE__ */ new Date()).toISOString();
          this.health.lastErrorAt = null;
          this.health.lastErrorMessage = null;
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown error";
          this.health.lastErrorAt = (/* @__PURE__ */ new Date()).toISOString();
          this.health.lastErrorMessage = message;
          if (attempt < 3) {
            console.warn(`[${this.managerName}] Initial refresh attempt ${attempt} failed, retrying in 2s...`);
            await new Promise((resolve2) => setTimeout(resolve2, 2e3));
          } else {
            console.error(`[${this.managerName}] Initial refresh failed after 3 attempts:`, error);
          }
        }
      }
    }
    this.intervalHandle = setInterval(() => {
      this.refreshOnce().catch((error) => {
        console.error(`[${this.managerName}] Scheduled refresh failed:`, error);
      });
    }, this.intervalMs);
    console.log(`[${this.managerName}] Token refresh scheduled every ${Math.round(this.intervalMs / 6e4)} minutes`);
  }
  stop() {
    if (!this.intervalHandle) {
      return;
    }
    clearInterval(this.intervalHandle);
    this.intervalHandle = null;
    this.health.isRunning = false;
    console.log(`[${this.managerName}] Stopped`);
  }
  getHealthStatus() {
    return { ...this.health };
  }
  getSkipReason() {
    return null;
  }
  getRuntimeConfig() {
    if (!ENGINE_ENV.WORKSPACE_ID) {
      return null;
    }
    return {
      monolithUrl: ENGINE_ENV.MONOLITH_URL,
      workspaceId: ENGINE_ENV.WORKSPACE_ID,
      engineSecret: ENGINE_ENV.REPLICAS_ENGINE_SECRET
    };
  }
  async refreshOnce() {
    if (this.getSkipReason()) {
      return;
    }
    const config = this.getRuntimeConfig();
    if (!config) return;
    this.health.lastAttemptAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      await this.doRefresh(config);
      this.health.lastSuccessAt = (/* @__PURE__ */ new Date()).toISOString();
      this.health.lastErrorAt = null;
      this.health.lastErrorMessage = null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.health.lastErrorAt = (/* @__PURE__ */ new Date()).toISOString();
      this.health.lastErrorMessage = message;
      console.error(`[${this.managerName}] Failed to refresh credentials:`, error);
    }
  }
};

// src/managers/github-token-manager.ts
var GitHubTokenManager = class extends BaseRefreshManager {
  constructor() {
    super("GitHubTokenManager");
  }
  async doRefresh(config) {
    console.log("[GitHubTokenManager] Refreshing GitHub token...");
    const response = await fetch(`${config.monolithUrl}/v1/engine/github/refresh-token`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.engineSecret}`,
        "X-Workspace-Id": config.workspaceId,
        "Content-Type": "application/json"
      }
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Token refresh failed: ${response.status} ${errorText}`);
    }
    const data = await response.json();
    await this.updateGitCredentials(data.token);
    ENGINE_ENV.GH_TOKEN = data.token;
    process.env.GH_TOKEN = data.token;
    console.log(`[GitHubTokenManager] Token refreshed successfully, expires at ${data.expiresAt}`);
  }
  async updateGitCredentials(token) {
    const workspaceHome = ENGINE_ENV.HOME_DIR;
    const credentialsPath = path.join(workspaceHome, ".git-credentials");
    const credentialsContent = `https://x-access-token:${token}@github.com
`;
    try {
      await fs.writeFile(credentialsPath, credentialsContent, { mode: 384 });
      console.log(`[GitHubTokenManager] Updated ${credentialsPath}`);
    } catch (error) {
      console.error("[GitHubTokenManager] Failed to update git credentials:", error);
    }
  }
};
var githubTokenManager = new GitHubTokenManager();

// src/managers/claude-token-manager.ts
import { promises as fs2 } from "fs";
import path2 from "path";
var ClaudeTokenManager = class extends BaseRefreshManager {
  constructor() {
    super("ClaudeTokenManager");
  }
  getSkipReason() {
    if (ENGINE_ENV.ANTHROPIC_API_KEY) {
      return "ANTHROPIC_API_KEY is set";
    }
    return null;
  }
  async doRefresh(config) {
    console.log("[ClaudeTokenManager] Refreshing Claude credentials...");
    const response = await fetch(`${config.monolithUrl}/v1/engine/claude/refresh-credentials`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.engineSecret}`,
        "X-Workspace-Id": config.workspaceId,
        "Content-Type": "application/json"
      }
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Credentials refresh failed: ${response.status} ${errorText}`);
    }
    const data = await response.json();
    await this.updateClaudeCredentials(data);
    console.log(`[ClaudeTokenManager] Credentials refreshed successfully, expires at ${data.expiresAt}`);
  }
  /**
   * Re-fetches credentials from the monolith after an auth failure is detected.
   * With the 1-hour refresh threshold, the monolith will have already
   * proactively refreshed the token, so this just pulls the latest.
   *
   * Returns true if credentials were successfully updated, false otherwise.
   */
  async fetchFreshCredentials() {
    if (this.getSkipReason()) {
      return false;
    }
    const config = this.getRuntimeConfig();
    if (!config) return false;
    try {
      console.log("[ClaudeTokenManager] Fetching fresh credentials from monolith after auth failure...");
      await this.doRefresh(config);
      return true;
    } catch (error) {
      console.error("[ClaudeTokenManager] Failed to fetch fresh credentials:", error);
      return false;
    }
  }
  async updateClaudeCredentials(credentials) {
    const workspaceHome = ENGINE_ENV.HOME_DIR;
    const claudeDir = path2.join(workspaceHome, ".claude");
    const credentialsPath = path2.join(claudeDir, ".credentials.json");
    const claudeCliConfig = {
      claudeAiOauth: {
        accessToken: credentials.accessToken,
        refreshToken: credentials.refreshToken,
        expiresAt: new Date(credentials.expiresAt).getTime(),
        scopes: credentials.scopes,
        subscriptionType: credentials.subscriptionType
      }
    };
    try {
      await fs2.mkdir(claudeDir, { recursive: true, mode: 448 });
      await fs2.writeFile(credentialsPath, JSON.stringify(claudeCliConfig, null, 2), { mode: 384 });
      console.log(`[ClaudeTokenManager] Updated ${credentialsPath}`);
    } catch (error) {
      console.error("[ClaudeTokenManager] Failed to update credentials file:", error);
    }
  }
};
var claudeTokenManager = new ClaudeTokenManager();

// src/managers/codex-token-manager.ts
import { promises as fs3 } from "fs";
import path3 from "path";
var CodexTokenManager = class extends BaseRefreshManager {
  constructor() {
    super("CodexTokenManager");
  }
  async doRefresh(config) {
    console.log("[CodexTokenManager] Refreshing Codex credentials...");
    const response = await fetch(`${config.monolithUrl}/v1/engine/codex/refresh-credentials`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.engineSecret}`,
        "X-Workspace-Id": config.workspaceId,
        "Content-Type": "application/json"
      }
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Credentials refresh failed: ${response.status} ${errorText}`);
    }
    const data = await response.json();
    await this.updateCodexCredentials(data);
    console.log(`[CodexTokenManager] Credentials refreshed successfully, expires at ${data.expiresAt}`);
  }
  async updateCodexCredentials(credentials) {
    const workspaceHome = ENGINE_ENV.HOME_DIR;
    const codexDir = path3.join(workspaceHome, ".codex");
    const authPath = path3.join(codexDir, "auth.json");
    const codexAuthConfig = {
      OPENAI_API_KEY: null,
      tokens: {
        id_token: credentials.idToken,
        access_token: credentials.accessToken,
        refresh_token: credentials.refreshToken,
        account_id: credentials.accountId
      },
      last_refresh: (/* @__PURE__ */ new Date()).toISOString()
    };
    try {
      await fs3.mkdir(codexDir, { recursive: true, mode: 448 });
      await fs3.writeFile(authPath, JSON.stringify(codexAuthConfig, null, 2), { mode: 384 });
      console.log(`[CodexTokenManager] Updated ${authPath}`);
    } catch (error) {
      console.error("[CodexTokenManager] Failed to update credentials file:", error);
    }
  }
};
var codexTokenManager = new CodexTokenManager();

// src/git/service.ts
import { readdir, stat } from "fs/promises";
import { existsSync as existsSync2 } from "fs";
import { execFileSync as execFileSync2 } from "child_process";
import { join as join3 } from "path";

// src/utils/state.ts
import { readFile, writeFile, mkdir, rename, unlink } from "fs/promises";
import { existsSync } from "fs";
import { join as join2 } from "path";
import { homedir as homedir2 } from "os";

// src/utils/type-guards.ts
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

// src/utils/state.ts
var STATE_DIR = join2(homedir2(), ".replicas");
var STATE_FILE = join2(STATE_DIR, "engine-state.json");
var DEFAULT_STATE = {
  repos: {}
};
var stateWriteChain = Promise.resolve();
function enqueueStateWrite(operation) {
  const result = stateWriteChain.then(operation);
  stateWriteChain = result.then(() => void 0, () => void 0);
  return result;
}
async function updateEngineState(updater) {
  await enqueueStateWrite(async () => {
    await mkdir(STATE_DIR, { recursive: true });
    const currentState = await loadEngineState();
    const nextState = updater(currentState);
    const tmpFile = `${STATE_FILE}.${process.pid}.tmp`;
    try {
      await writeFile(tmpFile, JSON.stringify(nextState, null, 2), "utf-8");
      await rename(tmpFile, STATE_FILE);
    } catch (err) {
      await unlink(tmpFile).catch(() => void 0);
      throw err;
    }
  });
}
function isEngineRepoDiff(value) {
  return isRecord(value) && typeof value.added === "number" && typeof value.removed === "number";
}
function coerceRepoState(value) {
  if (!isRecord(value)) {
    return null;
  }
  if (typeof value.name !== "string") return null;
  if (typeof value.path !== "string") return null;
  if (typeof value.defaultBranch !== "string") return null;
  if (typeof value.currentBranch !== "string") return null;
  if (!(value.prUrl === null || typeof value.prUrl === "string")) return null;
  if (!(value.gitDiff === null || isEngineRepoDiff(value.gitDiff))) return null;
  if (typeof value.startHooksCompleted !== "boolean") return null;
  return {
    name: value.name,
    path: value.path,
    defaultBranch: value.defaultBranch,
    currentBranch: value.currentBranch,
    prUrl: value.prUrl,
    gitDiff: value.gitDiff,
    startHooksCompleted: value.startHooksCompleted
  };
}
function coerceEngineState(value) {
  if (!isRecord(value)) {
    return {};
  }
  const partial = {};
  if (isRecord(value.repos)) {
    const repos = {};
    for (const [repoName, repoState] of Object.entries(value.repos)) {
      const coerced = coerceRepoState(repoState);
      if (coerced) {
        repos[repoName] = coerced;
      }
    }
    partial.repos = repos;
  }
  return partial;
}
async function loadEngineState() {
  try {
    if (!existsSync(STATE_FILE)) {
      return { ...DEFAULT_STATE };
    }
    const content = await readFile(STATE_FILE, "utf-8");
    const state = coerceEngineState(JSON.parse(content));
    return {
      ...DEFAULT_STATE,
      ...state,
      repos: state.repos ?? {}
    };
  } catch (error) {
    console.error("[EngineState] Failed to load state, using defaults:", error);
    return { ...DEFAULT_STATE };
  }
}
async function loadRepoState(repoName) {
  const state = await loadEngineState();
  return state.repos[repoName] ?? null;
}
async function saveRepoState(repoName, state, fallbackState) {
  await updateEngineState((currentState) => {
    const currentRepoState = currentState.repos[repoName] ?? fallbackState;
    return {
      ...currentState,
      repos: {
        ...currentState.repos,
        [repoName]: {
          ...currentRepoState,
          ...state
        }
      }
    };
  });
}

// src/git/commands.ts
import { execFileSync } from "child_process";
function runGitCommand(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"]
  }).trim();
}
function branchExists(branchName, cwd) {
  try {
    runGitCommand(["rev-parse", "--verify", branchName], cwd);
    return true;
  } catch {
    return false;
  }
}
function getCurrentBranch(cwd) {
  try {
    return runGitCommand(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
  } catch (error) {
    console.error("Error getting current branch:", error);
    return null;
  }
}

// src/git/service.ts
var GitService = class {
  defaultBranchCache = /* @__PURE__ */ new Map();
  cachedPrByRepo = /* @__PURE__ */ new Map();
  getWorkspaceRoot() {
    return ENGINE_ENV.WORKSPACE_ROOT;
  }
  async listRepositories() {
    const root = this.getWorkspaceRoot();
    const rootStat = await this.safeStat(root);
    if (!rootStat?.isDirectory()) {
      return [];
    }
    const entries = await readdir(root);
    const repos = [];
    for (const entry of entries) {
      const fullPath = join3(root, entry);
      try {
        const entryStat = await stat(fullPath);
        if (!entryStat.isDirectory()) {
          continue;
        }
        const hasGit = Boolean(await this.safeStat(join3(fullPath, ".git")));
        if (!hasGit) {
          continue;
        }
        repos.push({
          name: entry,
          path: fullPath,
          defaultBranch: this.resolveDefaultBranch(fullPath)
        });
      } catch {
      }
    }
    return repos.sort((a, b) => a.name.localeCompare(b.name));
  }
  async listRepos(options) {
    const includeDiffs = options?.includeDiffs === true;
    if (includeDiffs) {
      const repos2 = await this.refreshRepos();
      return repos2.map((repo) => ({
        ...repo,
        gitDiff: repo.gitDiff ? { ...repo.gitDiff, fullDiff: this.getFullGitDiff(repo.path, repo.defaultBranch) } : null
      }));
    }
    const repos = await this.listRepositories();
    const states = [];
    for (const repo of repos) {
      try {
        const persistedState = await loadRepoState(repo.name);
        const currentBranch = getCurrentBranch(repo.path) ?? repo.defaultBranch;
        const persistedMatchesCurrentBranch = persistedState?.currentBranch === currentBranch;
        states.push({
          name: repo.name,
          path: repo.path,
          defaultBranch: repo.defaultBranch,
          currentBranch,
          prUrl: persistedMatchesCurrentBranch ? persistedState.prUrl : null,
          gitDiff: persistedMatchesCurrentBranch ? persistedState.gitDiff : null,
          startHooksCompleted: persistedState?.startHooksCompleted ?? false
        });
      } catch {
      }
    }
    return states;
  }
  async refreshRepos() {
    const repos = await this.listRepositories();
    const states = [];
    for (const repo of repos) {
      try {
        const persistedState = await loadRepoState(repo.name);
        const currentBranch = getCurrentBranch(repo.path) ?? repo.defaultBranch;
        const startHooksCompleted = persistedState?.startHooksCompleted ?? false;
        states.push(await this.refreshRepoMetadata(repo, currentBranch, startHooksCompleted, persistedState));
      } catch {
      }
    }
    return states;
  }
  async setBranchNameAndCheckout(name) {
    ENGINE_ENV.WORKSPACE_BRANCH_NAME = name;
    return this.initializeGitRepository();
  }
  async initializeGitRepository() {
    const workspaceName = ENGINE_ENV.WORKSPACE_BRANCH_NAME;
    if (!workspaceName) {
      console.info("No WORKSPACE_BRANCH_NAME set \u2014 skipping branch checkout");
      return {
        success: true,
        repos: []
      };
    }
    const repos = await this.listRepositories();
    if (repos.length === 0) {
      return {
        success: true,
        repos: []
      };
    }
    const results = [];
    for (const repo of repos) {
      if (!this.pathExists(repo.path)) {
        results.push({ name: repo.name, success: true, currentBranch: repo.defaultBranch });
        continue;
      }
      try {
        const baselineState = {
          name: repo.name,
          path: repo.path,
          defaultBranch: repo.defaultBranch,
          currentBranch: repo.defaultBranch,
          prUrl: null,
          gitDiff: null,
          startHooksCompleted: false
        };
        const persistedState = await loadRepoState(repo.name);
        const persistedBranch = persistedState?.currentBranch;
        runGitCommand(["fetch", "--all", "--prune"], repo.path);
        if (persistedBranch && branchExists(persistedBranch, repo.path)) {
          const currentBranch = getCurrentBranch(repo.path);
          if (currentBranch !== persistedBranch) {
            runGitCommand(["checkout", persistedBranch], repo.path);
          }
          results.push({
            name: repo.name,
            success: true,
            currentBranch: persistedBranch,
            resumed: true
          });
          continue;
        }
        runGitCommand(["checkout", repo.defaultBranch], repo.path);
        try {
          runGitCommand(["pull", "--rebase", "--autostash"], repo.path);
        } catch {
        }
        const branchName = this.findAvailableBranchName(workspaceName, repo.path);
        runGitCommand(["checkout", "-b", branchName], repo.path);
        await saveRepoState(repo.name, { currentBranch: branchName, prUrl: null }, baselineState);
        results.push({
          name: repo.name,
          success: true,
          currentBranch: branchName,
          resumed: false
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        results.push({
          name: repo.name,
          success: false,
          currentBranch: repo.defaultBranch,
          error: errorMessage
        });
      }
    }
    const failed = results.filter((result) => !result.success);
    return {
      success: failed.length === 0,
      repos: results,
      error: failed.length > 0 ? `Git init failed for ${failed.length} repo(s)` : void 0
    };
  }
  getGitDiffStats(repoPath, defaultBranch) {
    try {
      const diffBase = this.getDiffBase(repoPath, defaultBranch);
      const shortstat = runGitCommand(["diff", diffBase, "--shortstat", "-M"], repoPath);
      let added = 0;
      let removed = 0;
      const addedMatch = shortstat.match(/(\d+) insertion/);
      const removedMatch = shortstat.match(/(\d+) deletion/);
      if (addedMatch) {
        added = parseInt(addedMatch[1], 10);
      }
      if (removedMatch) {
        removed = parseInt(removedMatch[1], 10);
      }
      return {
        added,
        removed
      };
    } catch (error) {
      console.error("Error getting git diff:", error);
      return null;
    }
  }
  getFullGitDiff(repoPath, defaultBranch) {
    try {
      const diffBase = this.getDiffBase(repoPath, defaultBranch);
      return execFileSync2("git", ["diff", diffBase, "-M", "-C"], {
        cwd: repoPath,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"]
      });
    } catch {
      return "";
    }
  }
  getDiffBase(repoPath, defaultBranch) {
    const baseBranch = `origin/${defaultBranch}`;
    try {
      return runGitCommand(["merge-base", baseBranch, "HEAD"], repoPath);
    } catch {
      return baseBranch;
    }
  }
  async getPullRequestUrl(repoName, repoPath, currentBranchArg, persistedRepoStateArg) {
    try {
      const currentBranch = currentBranchArg ?? getCurrentBranch(repoPath);
      if (!currentBranch) {
        return { status: "not_found" };
      }
      const cachedPr = this.cachedPrByRepo.get(repoName);
      if (cachedPr && cachedPr.currentBranch === currentBranch) {
        return { status: "found", url: cachedPr.prUrl };
      }
      const persistedRepoState = persistedRepoStateArg ?? await loadRepoState(repoName);
      if (persistedRepoState?.prUrl && persistedRepoState.currentBranch === currentBranch) {
        this.cachedPrByRepo.set(repoName, {
          prUrl: persistedRepoState.prUrl,
          currentBranch
        });
        return { status: "found", url: persistedRepoState.prUrl };
      }
      this.cachedPrByRepo.delete(repoName);
      if (persistedRepoState?.prUrl && persistedRepoState.currentBranch !== currentBranch) {
        await saveRepoState(repoName, { prUrl: null }, persistedRepoState);
      }
      try {
        const remoteRef = execFileSync2("git", ["ls-remote", "--heads", "origin", currentBranch], {
          cwd: repoPath,
          encoding: "utf-8",
          stdio: ["pipe", "pipe", "pipe"]
        }).trim();
        if (!remoteRef) {
          return { status: "not_found" };
        }
      } catch {
        return { status: "error" };
      }
      try {
        const prInfo = execFileSync2("gh", ["pr", "view", "--json", "url", "--jq", ".url"], {
          cwd: repoPath,
          encoding: "utf-8",
          stdio: ["pipe", "pipe", "pipe"]
        }).trim();
        if (prInfo) {
          this.cachedPrByRepo.set(repoName, {
            prUrl: prInfo,
            currentBranch
          });
          if (persistedRepoState) {
            await saveRepoState(repoName, { prUrl: prInfo }, persistedRepoState);
          }
          return { status: "found", url: prInfo };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[GitService] gh pr view failed for ${repoName}: ${message}`);
        return { status: "error" };
      }
      return { status: "not_found" };
    } catch (error) {
      console.error("Error checking for pull request:", error);
      return { status: "error" };
    }
  }
  resolveDefaultBranch(repoPath) {
    const cached = this.defaultBranchCache.get(repoPath);
    if (cached) {
      return cached;
    }
    const fromSymbolicRef = this.resolveDefaultBranchFromSymbolicRef(repoPath);
    if (fromSymbolicRef) {
      this.defaultBranchCache.set(repoPath, fromSymbolicRef);
      return fromSymbolicRef;
    }
    const fallback = "main";
    this.defaultBranchCache.set(repoPath, fallback);
    return fallback;
  }
  resolveDefaultBranchFromSymbolicRef(repoPath) {
    try {
      const output = runGitCommand(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repoPath);
      const match = output.match(/^origin\/(.+)$/);
      return match ? match[1] : null;
    } catch {
      return null;
    }
  }
  findAvailableBranchName(baseName, cwd) {
    const sanitizedBaseName = this.sanitizeBranchName(baseName);
    if (!branchExists(sanitizedBaseName, cwd)) {
      return sanitizedBaseName;
    }
    return `${sanitizedBaseName}-${Date.now()}`;
  }
  sanitizeBranchName(name) {
    const normalized = name.toLowerCase().replace(/[^a-z0-9._/-]+/g, "-").replace(/\/{2,}/g, "/").replace(/^-+|-+$/g, "");
    return normalized || "replicas";
  }
  async refreshRepoMetadata(repo, currentBranch, startHooksCompleted, persistedState) {
    const prResult = await this.getPullRequestUrl(repo.name, repo.path, currentBranch, persistedState);
    let prUrl;
    if (prResult.status === "found") {
      prUrl = prResult.url;
    } else if (prResult.status === "not_found") {
      prUrl = null;
    } else {
      prUrl = persistedState?.prUrl ?? null;
    }
    const state = {
      name: repo.name,
      path: repo.path,
      defaultBranch: repo.defaultBranch,
      currentBranch,
      prUrl,
      gitDiff: this.getGitDiffStats(repo.path, repo.defaultBranch),
      startHooksCompleted
    };
    await saveRepoState(repo.name, state, state);
    return state;
  }
  pathExists(path4) {
    return existsSync2(path4);
  }
  async safeStat(path4) {
    try {
      return await stat(path4);
    } catch {
      return null;
    }
  }
};
var gitService = new GitService();

// src/utils/logger.ts
import { appendFile, mkdir as mkdir2, writeFile as writeFile2 } from "fs/promises";
import { homedir as homedir3 } from "os";
import { join as join4 } from "path";
import { format } from "util";
import { randomBytes } from "crypto";
var LOG_DIR = join4(homedir3(), ".replicas", "logs");
var EngineLogger = class {
  _sessionId = null;
  filePath = null;
  writeChain = Promise.resolve();
  patched = false;
  get sessionId() {
    return this._sessionId;
  }
  async initialize() {
    await mkdir2(LOG_DIR, { recursive: true });
    this._sessionId = this.createSessionId();
    this.filePath = join4(LOG_DIR, `${this._sessionId}.log`);
    await writeFile2(this.filePath, `=== Replicas Engine Session ${this._sessionId} ===
`, "utf-8");
    this.patchConsole();
    this.log("INFO", `Engine logging initialized at ${this.filePath}`);
  }
  patchConsole() {
    if (this.patched) return;
    this.patched = true;
    console.log = (...args) => {
      this.log("INFO", format(...args));
    };
    console.info = (...args) => {
      this.log("INFO", format(...args));
    };
    console.warn = (...args) => {
      this.log("WARN", format(...args));
    };
    console.error = (...args) => {
      this.log("ERROR", format(...args));
    };
    console.debug = (...args) => {
      this.log("DEBUG", format(...args));
    };
  }
  log(level, message) {
    if (!this.filePath) return;
    const line = `[${(/* @__PURE__ */ new Date()).toISOString()}] [${level}] ${message}
`;
    this.writeChain = this.writeChain.then(() => appendFile(this.filePath, line, "utf-8")).catch((error) => {
      try {
        const err = error instanceof Error ? error.message : "Unknown error";
        process.stderr.write(`[EngineLogger] Failed to append log line: ${err}
`);
      } catch {
      }
    });
  }
  /** Wait for all queued log writes to complete. */
  flush() {
    return this.writeChain;
  }
  createSessionId() {
    const timestamp = (/* @__PURE__ */ new Date()).toISOString().replace(/:/g, "-");
    const suffix = randomBytes(3).toString("hex");
    return `${timestamp}-${suffix}`;
  }
};
var engineLogger = new EngineLogger();

// src/services/replicas-config-service.ts
import { readFile as readFile4, appendFile as appendFile2, writeFile as writeFile5, mkdir as mkdir5 } from "fs/promises";
import { existsSync as existsSync4 } from "fs";
import { join as join7 } from "path";
import { homedir as homedir5 } from "os";
import { exec } from "child_process";
import { promisify as promisify2 } from "util";

// ../shared/src/pricing.ts
var PLANS = {
  hobby: {
    id: "hobby",
    name: "Hobby",
    monthlyPrice: 0,
    seatPriceCents: 0,
    creditsIncluded: 20,
    features: ["20 hours of usage"]
  },
  developer: {
    id: "developer",
    name: "Developer",
    monthlyPrice: 30,
    seatPriceCents: 3e3,
    creditsIncluded: 0,
    features: ["Unlimited usage", "API access ($1/hr)"]
  },
  team: {
    id: "team",
    name: "Team",
    monthlyPrice: 120,
    seatPriceCents: 12e3,
    creditsIncluded: 0,
    features: [
      "Unlimited usage",
      "API access",
      "Higher API rate limits",
      "Warm hooks and pool access",
      "Optional add-ons for higher resources, warm pools, rate limits, and SOC 2"
    ]
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    monthlyPrice: 0,
    seatPriceCents: 0,
    creditsIncluded: 0,
    features: [
      "Unlimited usage",
      "Custom API rates",
      "Custom rate limits",
      "Custom warm hooks and pools",
      "SOC 2"
    ]
  }
};
var TEAM_PLAN = PLANS.team;
var ENTERPRISE_PLAN = PLANS.enterprise;

// ../shared/src/sandbox.ts
var SANDBOX_LIFECYCLE = {
  AUTO_STOP_MINUTES: 60,
  AUTO_ARCHIVE_MINUTES: 60 * 24 * 7,
  AUTO_DELETE_MINUTES: -1,
  SSH_TOKEN_EXPIRATION_MINUTES: 3 * 60
};
var SANDBOX_PATHS = {
  HOME_DIR: "/home/ubuntu",
  WORKSPACES_DIR: "/home/ubuntu/workspaces",
  REPLICAS_DIR: "/home/ubuntu/.replicas",
  REPLICAS_FILES_DIR: "/home/ubuntu/.replicas/files",
  REPLICAS_FILES_DISPLAY_DIR: "~/.replicas/files",
  REPLICAS_RUNTIME_ENV_FILE: "/home/ubuntu/.replicas/runtime-env.sh",
  REPLICAS_PREVIEW_PORTS_FILE: "/home/ubuntu/.replicas/preview-ports.json"
};

// ../shared/src/replicas-config.ts
import { parse as parseYaml } from "yaml";

// ../shared/src/warm-hooks.ts
var DEFAULT_WARM_HOOK_TIMEOUT_MS = 5 * 60 * 1e3;
var MAX_WARM_HOOK_TIMEOUT_MS = 15 * 60 * 1e3;
var DEFAULT_WARM_HOOK_OUTPUT_MAX_CHARS = 12e3;
function isRecord2(value) {
  return typeof value === "object" && value !== null;
}
function clampWarmHookTimeoutMs(timeoutMs) {
  if (!timeoutMs || Number.isNaN(timeoutMs) || timeoutMs <= 0) {
    return DEFAULT_WARM_HOOK_TIMEOUT_MS;
  }
  return Math.min(timeoutMs, MAX_WARM_HOOK_TIMEOUT_MS);
}
function truncateWarmHookOutput(text, maxChars = DEFAULT_WARM_HOOK_OUTPUT_MAX_CHARS) {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}
...[truncated]`;
}
function parseWarmHookConfig(value, filename = "replicas.json") {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord2(value)) {
    throw new Error(`Invalid ${filename}: "warmHook" must be a string or object`);
  }
  if (!Array.isArray(value.commands) || !value.commands.every((entry) => typeof entry === "string")) {
    throw new Error(`Invalid ${filename}: "warmHook.commands" must be an array of shell commands`);
  }
  if (value.timeout !== void 0 && (typeof value.timeout !== "number" || value.timeout <= 0)) {
    throw new Error(`Invalid ${filename}: "warmHook.timeout" must be a positive number`);
  }
  return {
    commands: value.commands,
    timeout: value.timeout
  };
}
function resolveWarmHookConfig(value) {
  if (value === void 0) {
    return null;
  }
  const parsed = parseWarmHookConfig(value);
  const commands = typeof parsed === "string" ? [parsed.trim()].filter(Boolean) : parsed.commands.map((command) => command.trim()).filter(Boolean);
  if (commands.length === 0) {
    return null;
  }
  return {
    commands,
    timeoutMs: typeof parsed === "string" ? void 0 : parsed.timeout
  };
}

// ../shared/src/replicas-config.ts
var REPLICAS_CONFIG_FILENAMES = ["replicas.json", "replicas.yaml", "replicas.yml"];
function isRecord3(value) {
  return typeof value === "object" && value !== null;
}
function parseReplicasConfig(value, filename = "replicas.json") {
  if (!isRecord3(value)) {
    throw new Error(`Invalid ${filename}: expected an object`);
  }
  const config = {};
  if ("organizationId" in value) {
    if (typeof value.organizationId !== "string") {
      throw new Error(`Invalid ${filename}: "organizationId" must be a string`);
    }
    config.organizationId = value.organizationId;
  }
  if ("systemPrompt" in value) {
    if (typeof value.systemPrompt !== "string") {
      throw new Error(`Invalid ${filename}: "systemPrompt" must be a string`);
    }
    config.systemPrompt = value.systemPrompt;
  }
  if ("startHook" in value) {
    if (!isRecord3(value.startHook)) {
      throw new Error(`Invalid ${filename}: "startHook" must be an object with "commands" array`);
    }
    const { commands, timeout } = value.startHook;
    if (!Array.isArray(commands) || !commands.every((entry) => typeof entry === "string")) {
      throw new Error(`Invalid ${filename}: "startHook.commands" must be an array of shell commands`);
    }
    if (timeout !== void 0 && (typeof timeout !== "number" || timeout <= 0)) {
      throw new Error(`Invalid ${filename}: "startHook.timeout" must be a positive number`);
    }
    config.startHook = { commands, timeout };
  }
  if ("warmHook" in value) {
    config.warmHook = parseWarmHookConfig(value.warmHook, filename);
  }
  return config;
}
function parseReplicasConfigString(content, filename) {
  const isYaml = filename.endsWith(".yaml") || filename.endsWith(".yml");
  let parsed;
  if (isYaml) {
    parsed = parseYaml(content);
  } else {
    parsed = JSON.parse(content);
  }
  return parseReplicasConfig(parsed, filename);
}

// ../shared/src/engine/environment.ts
var DAYTONA_SNAPSHOT_ID = "06-04-2026-islington-v5";

// ../shared/src/engine/types.ts
var DEFAULT_CHAT_TITLES = {
  claude: "Claude Code",
  codex: "Codex"
};
var IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// ../shared/src/routes/workspaces.ts
var WORKSPACE_FILE_UPLOAD_MAX_SIZE_BYTES = 20 * 1024 * 1024;
var WORKSPACE_FILE_CONTENT_MAX_SIZE_BYTES = 1 * 1024 * 1024;

// src/services/environment-details-service.ts
import { mkdir as mkdir3, readFile as readFile2, writeFile as writeFile3 } from "fs/promises";
import { existsSync as existsSync3 } from "fs";
import { homedir as homedir4 } from "os";
import { join as join5 } from "path";
import { execFile } from "child_process";
import { promisify } from "util";
var execFileAsync = promisify(execFile);
var REPLICAS_DIR = SANDBOX_PATHS.REPLICAS_DIR;
var DETAILS_FILE = join5(REPLICAS_DIR, "environment-details.json");
var CLAUDE_CREDENTIALS_PATH = join5(homedir4(), ".claude", ".credentials.json");
var CODEX_AUTH_PATH = join5(homedir4(), ".codex", "auth.json");
function detectClaudeAuthMethod() {
  if (existsSync3(CLAUDE_CREDENTIALS_PATH)) {
    return "oauth";
  }
  if (ENGINE_ENV.CLAUDE_CODE_USE_BEDROCK && ENGINE_ENV.AWS_ACCESS_KEY_ID && ENGINE_ENV.AWS_SECRET_ACCESS_KEY) {
    return "bedrock";
  }
  if (ENGINE_ENV.ANTHROPIC_API_KEY) {
    return "api_key";
  }
  return "none";
}
function detectCodexAuthMethod() {
  if (existsSync3(CODEX_AUTH_PATH)) {
    return "oauth";
  }
  if (ENGINE_ENV.OPENAI_API_KEY) {
    return "api_key";
  }
  return "none";
}
async function detectGitIdentityConfigured() {
  try {
    const { stdout } = await execFileAsync("git", ["config", "--global", "user.name"]);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}
function upsertRepositoryStatus(current, incoming) {
  const byName = new Map(current.map((r) => [r.repositoryName, r]));
  for (const repo of incoming) {
    const existing = byName.get(repo.repositoryName);
    byName.set(repo.repositoryName, {
      repositoryName: repo.repositoryName,
      warmHookCompleted: repo.warmHookCompleted !== "n/a" ? repo.warmHookCompleted : existing?.warmHookCompleted ?? "n/a",
      startHookCompleted: repo.startHookCompleted !== "n/a" ? repo.startHookCompleted : existing?.startHookCompleted ?? "n/a"
    });
  }
  return [...byName.values()].sort((a, b) => a.repositoryName.localeCompare(b.repositoryName));
}
function createDefaultDetails() {
  return {
    engineVersion: DAYTONA_SNAPSHOT_ID,
    globalWarmHookCompleted: { status: "n/a", details: null },
    repositories: [],
    filesUploaded: [],
    envVarsSet: [],
    skillsInstalled: [],
    gitIdentityConfigured: false,
    githubCredentialsConfigured: false,
    linearAccessConfigured: false,
    slackAccessConfigured: false,
    githubAccessConfigured: false,
    claudeAuthMethod: "none",
    codexAuthMethod: "none",
    lastUpdatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function readDetails() {
  try {
    if (!existsSync3(DETAILS_FILE)) {
      return createDefaultDetails();
    }
    const raw = await readFile2(DETAILS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return { ...createDefaultDetails(), ...parsed };
  } catch {
    return createDefaultDetails();
  }
}
async function writeDetails(details) {
  await mkdir3(REPLICAS_DIR, { recursive: true });
  await writeFile3(DETAILS_FILE, `${JSON.stringify(details, null, 2)}
`, "utf-8");
}
var EnvironmentDetailsService = class {
  async getDetails() {
    const [details, repositories, gitIdentityConfigured] = await Promise.all([
      readDetails(),
      gitService.listRepositories(),
      detectGitIdentityConfigured()
    ]);
    details.engineVersion = DAYTONA_SNAPSHOT_ID;
    details.claudeAuthMethod = detectClaudeAuthMethod();
    details.codexAuthMethod = detectCodexAuthMethod();
    details.gitIdentityConfigured = gitIdentityConfigured;
    details.githubAccessConfigured = Boolean(ENGINE_ENV.GH_TOKEN);
    details.githubCredentialsConfigured = Boolean(ENGINE_ENV.GH_TOKEN);
    details.linearAccessConfigured = Boolean(ENGINE_ENV.LINEAR_SESSION_ID || ENGINE_ENV.LINEAR_ACCESS_TOKEN);
    details.slackAccessConfigured = Boolean(ENGINE_ENV.SLACK_BOT_TOKEN);
    const freshRepos = repositories.map((repo) => ({
      repositoryName: repo.name,
      warmHookCompleted: "n/a",
      startHookCompleted: "n/a"
    }));
    details.repositories = upsertRepositoryStatus(details.repositories, freshRepos);
    return details;
  }
  async trackEnvironment(req) {
    const details = await readDetails();
    if (req.filesUploaded) {
      details.filesUploaded = req.filesUploaded;
    }
    if (req.envVarsSet) {
      details.envVarsSet = req.envVarsSet;
    }
    if (req.skillsInstalled) {
      details.skillsInstalled = req.skillsInstalled;
    }
    details.lastUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await writeDetails(details);
  }
  async setGlobalWarmHook(status, details) {
    const current = await readDetails();
    current.globalWarmHookCompleted = { status, details: details ?? null };
    current.lastUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await writeDetails(current);
  }
  async setRepositoryWarmHook(repositoryName, status) {
    const current = await readDetails();
    current.repositories = upsertRepositoryStatus(current.repositories, [{
      repositoryName,
      warmHookCompleted: status,
      startHookCompleted: "n/a"
    }]);
    current.lastUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await writeDetails(current);
  }
  async setRepositoryStartHook(repositoryName, status) {
    const current = await readDetails();
    current.repositories = upsertRepositoryStatus(current.repositories, [{
      repositoryName,
      warmHookCompleted: "n/a",
      startHookCompleted: status
    }]);
    current.lastUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await writeDetails(current);
  }
};
var environmentDetailsService = new EnvironmentDetailsService();

// src/services/start-hook-logs-service.ts
import { createHash } from "crypto";
import { mkdir as mkdir4, readFile as readFile3, writeFile as writeFile4, readdir as readdir2 } from "fs/promises";
import { join as join6 } from "path";
var LOGS_DIR = join6(SANDBOX_PATHS.REPLICAS_DIR, "start-hook-logs");
function sanitizeFilename(name) {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 8);
  return `${safe}-${hash}`;
}
var StartHookLogsService = class {
  async ensureDir() {
    await mkdir4(LOGS_DIR, { recursive: true });
  }
  async saveRepoLog(repoName, entry) {
    await this.ensureDir();
    const log = { repoName, ...entry };
    const filename = `repo-${sanitizeFilename(repoName)}.json`;
    await writeFile4(join6(LOGS_DIR, filename), `${JSON.stringify(log, null, 2)}
`, "utf-8");
  }
  async getAllLogs() {
    let files;
    try {
      files = await readdir2(LOGS_DIR);
    } catch (err) {
      if (err.code === "ENOENT") {
        return [];
      }
      throw err;
    }
    const logs = [];
    for (const file of files) {
      if (!file.endsWith(".json")) {
        continue;
      }
      try {
        const raw = await readFile3(join6(LOGS_DIR, file), "utf-8");
        logs.push(JSON.parse(raw));
      } catch {
      }
    }
    logs.sort((a, b) => a.repoName.localeCompare(b.repoName));
    return logs;
  }
};
var startHookLogsService = new StartHookLogsService();

// src/services/replicas-config-service.ts
var execAsync = promisify2(exec);
var START_HOOKS_LOG = join7(homedir5(), ".replicas", "startHooks.log");
var START_HOOKS_RUNNING_PROMPT = `IMPORTANT - Start Hooks Running:
Start hooks are shell commands/scripts set by repository owners that run on workspace startup.
These hooks are currently executing in the background. You can:
- Check the status and output by reading ~/.replicas/startHooks.log
- View hook commands in each repository's replicas.json (under the "startHook" field)

The start hooks may install dependencies, build projects, or perform other setup tasks.
If your task depends on setup being complete, check the log file before proceeding.`;
async function readReplicasConfigFromDir(dirPath) {
  for (const filename of REPLICAS_CONFIG_FILENAMES) {
    const configPath = join7(dirPath, filename);
    if (!existsSync4(configPath)) {
      continue;
    }
    const data = await readFile4(configPath, "utf-8");
    const config = parseReplicasConfigString(data, filename);
    return { config, filename };
  }
  return null;
}
var ReplicasConfigService = class {
  configs = [];
  hooksRunning = false;
  hooksCompleted = false;
  hooksFailed = false;
  /**
   * Initialize by reading all replicas config files and running start hooks.
   */
  async initialize() {
    await this.loadConfigs();
    void this.executeStartHooks().catch((error) => {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.hooksFailed = true;
      this.hooksRunning = false;
      console.error("[ReplicasConfig] Start hooks execution failed:", errorMessage);
    });
  }
  /**
   * Load and parse replicas config from each discovered repository root.
   * Checks replicas.json first, then falls back to replicas.yaml/replicas.yml.
   */
  async loadConfigs() {
    const repos = await gitService.listRepositories();
    const configs = [];
    for (const repo of repos) {
      try {
        const result = await readReplicasConfigFromDir(repo.path);
        if (!result) {
          continue;
        }
        configs.push({
          repoName: repo.name,
          workingDirectory: repo.path,
          defaultBranch: repo.defaultBranch,
          config: result.config
        });
      } catch (error) {
        if (error instanceof SyntaxError) {
          console.error(`[ReplicasConfig] Failed to parse ${repo.name} config:`, error.message);
        } else if (error instanceof Error) {
          console.error(`[ReplicasConfig] Error loading ${repo.name} config:`, error.message);
        }
      }
    }
    this.configs = configs;
  }
  /**
   * Write a message to the start hooks log file.
   */
  async logToFile(message) {
    const timestamp = (/* @__PURE__ */ new Date()).toISOString();
    const logLine = `[${timestamp}] ${message}
`;
    try {
      await mkdir5(join7(homedir5(), ".replicas"), { recursive: true });
      await appendFile2(START_HOOKS_LOG, logLine, "utf-8");
    } catch (error) {
      console.error("Failed to write to start hooks log:", error);
    }
  }
  /**
   * Execute start hooks from all repositories sequentially.
   */
  async executeStartHooks() {
    const hookEntries = this.configs.filter((entry) => entry.config.startHook && entry.config.startHook.commands.length > 0);
    if (hookEntries.length === 0) {
      this.hooksRunning = false;
      this.hooksCompleted = true;
      this.hooksFailed = false;
      const repos = await gitService.listRepositories();
      for (const repo of repos) {
        await environmentDetailsService.setRepositoryStartHook(repo.name, "n/a");
      }
      return;
    }
    this.hooksRunning = true;
    this.hooksCompleted = false;
    try {
      await mkdir5(join7(homedir5(), ".replicas"), { recursive: true });
      await writeFile5(
        START_HOOKS_LOG,
        `=== Start Hooks Execution Log ===
Started: ${(/* @__PURE__ */ new Date()).toISOString()}
Repositories: ${hookEntries.length}

`,
        "utf-8"
      );
      const repos = await gitService.listRepositories();
      const reposWithHooks = new Set(hookEntries.map((entry) => entry.repoName));
      for (const repo of repos) {
        if (!reposWithHooks.has(repo.name)) {
          await environmentDetailsService.setRepositoryStartHook(repo.name, "n/a");
        }
      }
      for (const entry of hookEntries) {
        const startHookConfig = entry.config.startHook;
        if (!startHookConfig) {
          continue;
        }
        const persistedRepoState = await loadRepoState(entry.repoName);
        if (persistedRepoState?.startHooksCompleted) {
          await this.logToFile(`[${entry.repoName}] Start hooks already completed in this workspace lifecycle, skipping`);
          await environmentDetailsService.setRepositoryStartHook(entry.repoName, "yes");
          continue;
        }
        const timeout = startHookConfig.timeout ?? 3e5;
        let repoFailed = false;
        let lastExitCode = 0;
        let repoTimedOut = false;
        const repoOutput = [];
        await this.logToFile(`[${entry.repoName}] Executing ${startHookConfig.commands.length} hook(s) with timeout ${timeout}ms`);
        for (const hook of startHookConfig.commands) {
          try {
            await this.logToFile(`[${entry.repoName}] --- Running: ${hook} ---`);
            const { stdout, stderr } = await execAsync(hook, {
              cwd: entry.workingDirectory,
              timeout,
              env: process.env
            });
            if (stdout) {
              repoOutput.push(stdout);
              await this.logToFile(`[${entry.repoName}] [stdout] ${stdout}`);
            }
            if (stderr) {
              repoOutput.push(stderr);
              await this.logToFile(`[${entry.repoName}] [stderr] ${stderr}`);
            }
            await this.logToFile(`[${entry.repoName}] --- Completed: ${hook} ---`);
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "Unknown error";
            const execError = error;
            lastExitCode = execError.code ?? 1;
            if (execError.killed) {
              repoTimedOut = true;
            }
            this.hooksFailed = true;
            repoFailed = true;
            repoOutput.push(`[ERROR] ${hook} failed: ${errorMessage}`);
            await this.logToFile(`[${entry.repoName}] [ERROR] ${hook} failed: ${errorMessage}`);
            await environmentDetailsService.setRepositoryStartHook(entry.repoName, "no");
          }
        }
        await startHookLogsService.saveRepoLog(entry.repoName, {
          hookCommands: startHookConfig.commands,
          output: repoOutput.join("\n"),
          exitCode: lastExitCode,
          timedOut: repoTimedOut,
          executedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        const fallbackRepoState = persistedRepoState ?? {
          name: entry.repoName,
          path: entry.workingDirectory,
          defaultBranch: entry.defaultBranch,
          currentBranch: entry.defaultBranch,
          prUrl: null,
          gitDiff: null,
          startHooksCompleted: false
        };
        await saveRepoState(entry.repoName, { startHooksCompleted: true }, fallbackRepoState);
        await environmentDetailsService.setRepositoryStartHook(entry.repoName, repoFailed ? "no" : "yes");
      }
      this.hooksCompleted = true;
      await this.logToFile(`=== All start hooks completed at ${(/* @__PURE__ */ new Date()).toISOString()} ===`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.hooksFailed = true;
      this.hooksCompleted = false;
      console.error("[ReplicasConfig] Start hooks execution failed:", errorMessage);
      await this.logToFile(`[SYSTEM] [ERROR] Start hooks execution failed: ${errorMessage}`);
      throw error;
    } finally {
      this.hooksRunning = false;
    }
  }
  /**
   * Check if start hooks are currently running.
   */
  areHooksRunning() {
    return this.hooksRunning;
  }
  areHooksCompleted() {
    return this.hooksCompleted;
  }
  didHooksFail() {
    return this.hooksFailed;
  }
  /**
   * Get aggregated start hook metadata.
   */
  getStartHookConfig() {
    const commands = this.configs.flatMap((entry) => {
      const repoCommands = entry.config.startHook?.commands ?? [];
      return repoCommands.map((command) => `[${entry.repoName}] ${command}`);
    });
    if (commands.length === 0) {
      return void 0;
    }
    return { commands };
  }
  getSystemPrompts() {
    const prompts = [];
    for (const entry of this.configs) {
      if (typeof entry.config.systemPrompt !== "string") {
        continue;
      }
      const prompt = entry.config.systemPrompt.trim();
      if (!prompt) {
        continue;
      }
      prompts.push(`[${entry.repoName}] ${prompt}`);
    }
    return prompts;
  }
};
var replicasConfigService = new ReplicasConfigService();

// src/services/event-service.ts
import { appendFile as appendFile3, mkdir as mkdir6 } from "fs/promises";
import { homedir as homedir6 } from "os";
import { join as join8 } from "path";
import { randomUUID } from "crypto";
var ENGINE_DIR = join8(homedir6(), ".replicas", "engine");
var EVENTS_FILE = join8(ENGINE_DIR, "events.jsonl");
var EventService = class {
  subscribers = /* @__PURE__ */ new Map();
  writeChain = Promise.resolve();
  async initialize() {
    await mkdir6(ENGINE_DIR, { recursive: true });
  }
  subscribe(subscriber) {
    const id = randomUUID();
    this.subscribers.set(id, subscriber);
    return () => {
      this.subscribers.delete(id);
    };
  }
  getSubscriberCount() {
    return this.subscribers.size;
  }
  async publish(event) {
    this.writeChain = this.writeChain.catch((error) => {
      const message = error instanceof Error ? error.message : "Unknown error";
      process.stderr.write(`[EventService] Previous write failed, continuing: ${message}
`);
    }).then(() => appendFile3(EVENTS_FILE, JSON.stringify(event) + "\n", "utf-8"));
    for (const subscriber of this.subscribers.values()) {
      try {
        subscriber(event);
      } catch {
      }
    }
    await this.writeChain;
  }
};
var eventService = new EventService();

// src/services/preview-service.ts
import { mkdir as mkdir7, readFile as readFile5, writeFile as writeFile6 } from "fs/promises";
import { existsSync as existsSync5 } from "fs";
import { randomUUID as randomUUID2 } from "crypto";
import { dirname } from "path";
var PREVIEW_PORTS_FILE = SANDBOX_PATHS.REPLICAS_PREVIEW_PORTS_FILE;
async function readPreviewsFile() {
  try {
    if (!existsSync5(PREVIEW_PORTS_FILE)) {
      return { previews: [] };
    }
    const raw = await readFile5(PREVIEW_PORTS_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return { previews: [] };
  }
}
async function writePreviewsFile(data) {
  const dir = dirname(PREVIEW_PORTS_FILE);
  await mkdir7(dir, { recursive: true });
  await writeFile6(PREVIEW_PORTS_FILE, `${JSON.stringify(data, null, 2)}
`, "utf-8");
}
var PreviewService = class {
  async initialize() {
    await writePreviewsFile({ previews: [] });
  }
  async addPreview(port2, publicUrl) {
    const data = await readPreviewsFile();
    const existing = data.previews.find((p) => p.port === port2);
    if (existing) {
      throw new Error(`Preview already exists for port ${port2}`);
    }
    const preview = {
      port: port2,
      publicUrl,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    data.previews.push(preview);
    await writePreviewsFile(data);
    eventService.publish({
      id: randomUUID2(),
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      type: "preview.changed",
      payload: { previews: data.previews }
    });
    return preview;
  }
  async listPreviews() {
    const data = await readPreviewsFile();
    return data.previews;
  }
};
var previewService = new PreviewService();

// src/services/chat/chat-service.ts
import { mkdir as mkdir10, readFile as readFile8, rm, writeFile as writeFile8 } from "fs/promises";
import { homedir as homedir9 } from "os";
import { join as join11 } from "path";
import { randomUUID as randomUUID4 } from "crypto";

// src/managers/claude-manager.ts
import {
  query
} from "@anthropic-ai/claude-agent-sdk";
import { join as join9 } from "path";
import { mkdir as mkdir8, appendFile as appendFile4 } from "fs/promises";
import { homedir as homedir7 } from "os";

// src/utils/jsonl-reader.ts
import { readFile as readFile6 } from "fs/promises";
function isJsonlEvent(value) {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.timestamp === "string" && typeof value.type === "string" && isRecord(value.payload);
}
function parseJsonlEvents(lines) {
  const events = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (isJsonlEvent(parsed)) {
        events.push(parsed);
      }
    } catch {
    }
  }
  return events;
}
async function readJSONL(filePath) {
  try {
    const content = await readFile6(filePath, "utf-8");
    const lines = content.split("\n").filter((line) => line.trim());
    return parseJsonlEvents(lines);
  } catch (error) {
    return [];
  }
}

// src/services/monolith-service.ts
var MonolithService = class {
  async sendEvent(event) {
    if (!ENGINE_ENV.WORKSPACE_ID) {
      return;
    }
    try {
      const response = await fetch(`${ENGINE_ENV.MONOLITH_URL}/v1/engine/webhook`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ENGINE_ENV.REPLICAS_ENGINE_SECRET}`,
          "X-Workspace-Id": ENGINE_ENV.WORKSPACE_ID,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(event)
      });
      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[MonolithService] Failed to send event: ${response.status} ${errorText}`);
      }
    } catch (error) {
      console.error("[MonolithService] Failed to send event:", error);
    }
  }
};
var monolithService = new MonolithService();

// src/utils/linear-converter.ts
function linearThoughtToResponse(thought) {
  return {
    linearSessionId: thought.linearSessionId,
    content: {
      type: "response",
      body: thought.content.body
    }
  };
}
function summarizeInput(input) {
  if (!input) return "";
  if (typeof input === "string") return input;
  if (typeof input === "object") {
    const obj = input;
    if (obj.file_path) return String(obj.file_path);
    if (obj.command) return String(obj.command);
    if (obj.pattern) return `pattern: ${String(obj.pattern)}`;
    if (obj.query) return String(obj.query);
    if (obj.url) return String(obj.url);
    if (obj.todos && Array.isArray(obj.todos)) {
      const todos = obj.todos;
      const completed = todos.filter((t) => t.status === "completed").length;
      const total = todos.length;
      const currentTask = todos.find((t) => t.status === "in_progress");
      const summary = `${completed}/${total}`;
      return currentTask?.content ? `${summary}: ${currentTask.content}` : summary;
    }
    const keys = Object.keys(obj);
    if (keys.length > 0) {
      const firstKey = keys[0];
      return `${firstKey}: ${String(obj[firstKey])}`;
    }
  }
  return "";
}
function convertClaudeEvent(event, linearSessionId) {
  if (event.type === "assistant") {
    const message = event;
    const contentBlocks = message.message?.content || [];
    for (const block of contentBlocks) {
      if (block.type === "text" && block.text) {
        return {
          linearSessionId,
          content: {
            type: "thought",
            body: block.text
          }
        };
      }
      if (block.type === "thinking" && block.text) {
        return {
          linearSessionId,
          content: {
            type: "thought",
            body: block.text
          }
        };
      }
      if (block.type === "tool_use" && block.name) {
        const toolName = block.name;
        const parameter = summarizeInput(block.input);
        let action = toolName;
        switch (toolName) {
          case "Bash":
            action = "Running command";
            break;
          case "Edit":
            action = "Editing file";
            break;
          case "Write":
            action = "Writing file";
            break;
          case "Read":
            action = "Reading file";
            break;
          case "Glob":
            action = "Searching files";
            break;
          case "Grep":
            action = "Searching code";
            break;
          case "WebSearch":
            action = "Web search";
            break;
          case "WebFetch":
            action = "Fetching URL";
            break;
          case "Task":
            action = "Spawning subagent";
            break;
          case "TodoWrite":
            action = "Updating plan";
            break;
        }
        return {
          linearSessionId,
          content: {
            type: "action",
            action,
            parameter
          }
        };
      }
    }
  }
  if (event.type === "user") {
    const message = event;
    const contentBlocks = message.message?.content || [];
    for (const block of contentBlocks) {
      if (block.type === "tool_result") {
        let resultText = "";
        if (typeof block.content === "string") {
          resultText = block.content;
        } else if (Array.isArray(block.content)) {
          resultText = block.content.filter((c) => c.type === "text").map((c) => c.text || "").join("\n");
        }
        const isError = block.is_error || false;
        const result = isError ? `Error: ${resultText}` : resultText || "Done";
        return {
          linearSessionId,
          content: {
            type: "action",
            action: "Tool completed",
            parameter: "",
            result
          }
        };
      }
    }
  }
  return null;
}
function mapTodoStatus(status) {
  if (status === "in_progress") {
    return "inProgress";
  }
  if (status === "completed") {
    return "completed";
  }
  if (status === "cancelled" || status === "canceled") {
    return "canceled";
  }
  return "pending";
}
function extractPlanFromClaudeEvent(event) {
  if (event.type !== "assistant") {
    return null;
  }
  const message = event;
  const contentBlocks = message.message?.content || [];
  for (const block of contentBlocks) {
    if (block.type !== "tool_use" || block.name !== "TodoWrite") {
      continue;
    }
    const input = typeof block.input === "string" ? (() => {
      try {
        return JSON.parse(block.input);
      } catch {
        return null;
      }
    })() : typeof block.input === "object" && block.input !== null ? block.input : null;
    const todos = input?.todos;
    if (!todos || todos.length === 0) {
      return null;
    }
    return todos.filter((todo) => Boolean(todo.content && todo.content.trim().length > 0)).map((todo) => ({
      content: todo.content.trim(),
      status: mapTodoStatus(todo.status)
    }));
  }
  return null;
}
function convertCodexEvent(event, linearSessionId) {
  if (event.type === "turn.started") {
    return {
      linearSessionId,
      content: {
        type: "thought",
        body: "Processing..."
      }
    };
  }
  if (event.type === "item.started") {
    const item = event.item;
    if (!item) return null;
    if (item.type === "agent_message") {
      const text = "text" in item ? String(item.text || "") : "";
      if (text) {
        return {
          linearSessionId,
          content: {
            type: "thought",
            body: text
          }
        };
      }
    }
    if (item.type === "reasoning") {
      const text = "text" in item ? String(item.text || "") : "";
      if (text) {
        return {
          linearSessionId,
          content: {
            type: "thought",
            body: text
          }
        };
      }
    }
    if (item.type === "command_execution") {
      const command = "command" in item ? String(item.command || "") : "";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "Running command",
          parameter: command
        }
      };
    }
    if (item.type === "file_change") {
      const changes = "changes" in item && Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.map((c) => c.path || "").filter(Boolean);
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "File change",
          parameter: paths.join(", ") || ""
        }
      };
    }
    if (item.type === "mcp_tool_call") {
      const tool = "tool" in item ? String(item.tool || "") : "";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: tool || "MCP tool call",
          parameter: ""
        }
      };
    }
    if (item.type === "web_search") {
      const query2 = "query" in item ? String(item.query || "") : "";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "Web search",
          parameter: query2
        }
      };
    }
    if (item.type === "todo_list") {
      const items = "items" in item && Array.isArray(item.items) ? item.items : [];
      const completed = items.filter((t) => t.completed).length;
      const total = items.length;
      const currentTask = items.find((t) => !t.completed);
      const summary = `${completed}/${total}`;
      const parameter = currentTask?.text ? `${summary}: ${currentTask.text}` : summary;
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "Updating plan",
          parameter
        }
      };
    }
  }
  if (event.type === "item.completed") {
    const item = event.item;
    if (!item) return null;
    if (item.type === "command_execution") {
      const command = "command" in item ? String(item.command || "") : "";
      const output = "aggregated_output" in item ? String(item.aggregated_output || "") : "";
      const exitCode = "exit_code" in item ? item.exit_code : void 0;
      const result = exitCode !== void 0 ? `Exit code: ${exitCode}` : output || "Done";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "Running command",
          parameter: command,
          result
        }
      };
    }
    if (item.type === "file_change") {
      const changes = "changes" in item && Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.map((c) => c.path || "").filter(Boolean);
      const status = "status" in item ? String(item.status || "") : "";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "File change",
          parameter: paths.join(", ") || "",
          result: status === "completed" ? "Done" : status || "Done"
        }
      };
    }
    if (item.type === "mcp_tool_call") {
      const tool = "tool" in item ? String(item.tool || "") : "";
      const status = "status" in item ? String(item.status || "") : "";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: tool || "MCP tool call",
          parameter: "",
          result: status === "completed" ? "Done" : status || "Done"
        }
      };
    }
    if (item.type === "web_search") {
      const query2 = "query" in item ? String(item.query || "") : "";
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "Web search",
          parameter: query2,
          result: "Done"
        }
      };
    }
    if (item.type === "todo_list") {
      const items = "items" in item && Array.isArray(item.items) ? item.items : [];
      const completed = items.filter((t) => t.completed).length;
      const total = items.length;
      const currentTask = items.find((t) => !t.completed);
      const summary = `${completed}/${total}`;
      const parameter = currentTask?.text ? `${summary}: ${currentTask.text}` : summary;
      return {
        linearSessionId,
        content: {
          type: "action",
          action: "Updating plan",
          parameter,
          result: "Done"
        }
      };
    }
    if (item.type === "agent_message") {
      const text = "text" in item ? String(item.text || "") : "";
      if (text) {
        return {
          linearSessionId,
          content: {
            type: "thought",
            body: text
          }
        };
      }
    }
  }
  return null;
}
function extractPlanFromCodexEvent(event) {
  if (event.type !== "item.started" && event.type !== "item.completed") {
    return null;
  }
  const item = event.item;
  if (!item || item.type !== "todo_list") {
    return null;
  }
  const items = "items" in item && Array.isArray(item.items) ? item.items : [];
  if (items.length === 0) {
    return null;
  }
  const hasIncomplete = items.some((entry) => !entry.completed);
  return items.filter((entry) => Boolean(entry.text && entry.text.trim().length > 0)).map((entry) => ({
    content: entry.text.trim(),
    status: entry.completed ? "completed" : hasIncomplete ? "inProgress" : "pending"
  }));
}

// src/utils/image-utils.ts
function isImageMediaType(value) {
  return IMAGE_MEDIA_TYPES.includes(value);
}
function inferMediaType(url, contentType) {
  if (contentType) {
    const normalized = contentType.toLowerCase().split(";")[0].trim();
    if (isImageMediaType(normalized)) {
      return normalized;
    }
    if (normalized === "image/jpg") {
      return "image/jpeg";
    }
  }
  const urlLower = url.toLowerCase();
  if (urlLower.includes(".png")) return "image/png";
  if (urlLower.includes(".jpg") || urlLower.includes(".jpeg")) return "image/jpeg";
  if (urlLower.includes(".gif")) return "image/gif";
  if (urlLower.includes(".webp")) return "image/webp";
  return "image/jpeg";
}
async function fetchImageAsBase64(url) {
  const headers = {};
  const hostname = new URL(url).hostname;
  if (hostname === "uploads.linear.app") {
    const token = ENGINE_ENV.LINEAR_ACCESS_TOKEN;
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }
  if (hostname === "files.slack.com") {
    const token = ENGINE_ENV.SLACK_BOT_TOKEN;
    if (!token) {
      throw new Error(`Cannot fetch Slack file from ${url}: SLACK_BOT_TOKEN is not configured`);
    }
    headers["Authorization"] = `Bearer ${token}`;
  }
  const response = await fetch(url, { headers, redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Failed to fetch image from ${url}: ${response.status} ${response.statusText}`);
  }
  const contentType = response.headers.get("content-type");
  if (contentType) {
    const normalizedContentType = contentType.toLowerCase().split(";")[0].trim();
    if (!normalizedContentType.startsWith("image/")) {
      throw new Error(
        `Expected image content from ${url} but received Content-Type: ${normalizedContentType}. This may indicate an authentication or redirect issue.`
      );
    }
  }
  const mediaType = inferMediaType(url, contentType);
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const data = buffer.toString("base64");
  return {
    type: "base64",
    media_type: mediaType,
    data
  };
}
async function normalizeImages(images) {
  const normalized = [];
  for (const image of images) {
    if (image.source.type === "base64") {
      normalized.push({
        type: "image",
        source: image.source
      });
    } else if (image.source.type === "url") {
      const base64Source = await fetchImageAsBase64(image.source.url);
      normalized.push({
        type: "image",
        source: base64Source
      });
    }
  }
  return normalized;
}

// src/services/message-queue-service.ts
var MessageQueueService = class {
  queue = [];
  processing = false;
  messageIdCounter = 0;
  processMessage;
  constructor(processMessage) {
    this.processMessage = processMessage;
  }
  generateMessageId() {
    return `msg_${Date.now()}_${++this.messageIdCounter}`;
  }
  /**
   * Add a message to the queue or start processing immediately if not busy
   * @returns Object indicating whether the message was queued or started processing
   */
  async enqueue(request) {
    const messageId = this.generateMessageId();
    const queuedMessage = {
      id: messageId,
      ...request,
      queuedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (this.processing) {
      this.queue.push(queuedMessage);
      return {
        queued: true,
        messageId,
        position: this.queue.length
      };
    }
    this.startProcessing(queuedMessage).catch((error) => {
      console.error("[MessageQueue] Unhandled error in startProcessing:", error);
    });
    return {
      queued: false,
      messageId,
      position: 0
    };
  }
  async startProcessing(queuedMessage) {
    this.processing = true;
    try {
      await this.processMessage(queuedMessage);
    } catch (error) {
      console.error("[MessageQueue] Error processing message:", error);
    } finally {
      this.processing = false;
      await this.processNextInQueue();
    }
  }
  async processNextInQueue() {
    const nextMessage = this.queue.shift();
    if (nextMessage) {
      await this.startProcessing(nextMessage);
    }
  }
  /**
   * Check if currently processing a message
   */
  isProcessing() {
    return this.processing;
  }
  drainQueue(options) {
    const maxItems = options?.maxItems ?? this.queue.length;
    const maxChars = options?.maxChars ?? Number.POSITIVE_INFINITY;
    const drained = [];
    let totalChars = 0;
    for (const message of this.queue) {
      if (drained.length >= maxItems) break;
      const text = message.message;
      if (totalChars + text.length > maxChars) break;
      drained.push(text);
      totalChars += text.length;
    }
    this.queue = [];
    return drained;
  }
  /**
   * Reset everything including clearing processing state
   */
  reset() {
    this.queue = [];
    this.processing = false;
  }
};

// src/managers/coding-agent-manager.ts
var MAX_INTERRUPT_QUEUE_ITEMS = 1e3;
var MAX_INTERRUPT_QUEUE_CHARS = 2e5;
var CodingAgentManager = class {
  workingDirectory;
  messageQueue;
  initialized;
  initialSessionId;
  onSaveSessionId;
  onEvent;
  onTurnComplete;
  constructor(options) {
    this.workingDirectory = options.workingDirectory ?? ENGINE_ENV.WORKSPACE_ROOT;
    this.initialSessionId = options.initialSessionId;
    this.onSaveSessionId = options.onSaveSessionId;
    this.onEvent = options.onEvent;
    this.onTurnComplete = options.onTurnComplete;
  }
  initializeManager(processMessage) {
    this.messageQueue = new MessageQueueService(processMessage);
    this.initialized = this.initialize();
  }
  async interrupt() {
    const { queue, isProcessing } = this.drainQueueForInterrupt();
    if (isProcessing) {
      await this.interruptActiveTurn();
    }
    this.emitInterruptedQueueEvent(queue);
    return {
      interrupted: isProcessing || queue.length > 0,
      queue
    };
  }
  isProcessing() {
    return this.messageQueue.isProcessing();
  }
  async enqueueMessage(request) {
    await this.initialized;
    return this.messageQueue.enqueue(request);
  }
  buildCombinedInstructions(customInstructions) {
    const startHooksInstruction = this.getStartHooksInstruction();
    const repositorySystemPromptInstruction = this.getRepositorySystemPromptInstruction();
    const enginePortProtectionInstruction = this.getEnginePortProtectionInstruction();
    const parts = [];
    if (enginePortProtectionInstruction) {
      parts.push(enginePortProtectionInstruction);
    }
    if (startHooksInstruction) {
      parts.push(startHooksInstruction);
    }
    if (repositorySystemPromptInstruction) {
      parts.push(repositorySystemPromptInstruction);
    }
    if (customInstructions) {
      parts.push(customInstructions);
    }
    return parts.length > 0 ? parts.join("\n\n") : void 0;
  }
  drainQueueForInterrupt() {
    const queue = this.messageQueue.drainQueue({
      maxItems: MAX_INTERRUPT_QUEUE_ITEMS,
      maxChars: MAX_INTERRUPT_QUEUE_CHARS
    });
    return {
      queue,
      isProcessing: this.messageQueue.isProcessing()
    };
  }
  emitInterruptedQueueEvent(queue) {
    const linearSessionId = ENGINE_ENV.LINEAR_SESSION_ID;
    if (!linearSessionId || queue.length === 0) {
      return;
    }
    const body = ["Interrupted. Cleared queue:", ...queue].join("\n");
    const thoughtEvent = {
      linearSessionId,
      content: {
        type: "thought",
        body
      }
    };
    monolithService.sendEvent({ type: "agent_update", payload: thoughtEvent }).catch(() => {
    });
  }
  getStartHooksInstruction() {
    if (!replicasConfigService.areHooksRunning()) {
      return void 0;
    }
    const startHookConfig = replicasConfigService.getStartHookConfig();
    if (!startHookConfig || startHookConfig.commands.length === 0) {
      return void 0;
    }
    return START_HOOKS_RUNNING_PROMPT;
  }
  getRepositorySystemPromptInstruction() {
    const repoSystemPrompts = replicasConfigService.getSystemPrompts();
    if (repoSystemPrompts.length === 0) {
      return void 0;
    }
    return repoSystemPrompts.join("\n");
  }
  getEnginePortProtectionInstruction() {
    const enginePort = ENGINE_ENV.REPLICAS_ENGINE_PORT;
    return `CRITICAL: The Replicas engine is required for this workspace and is running on the reserved port configured by REPLICAS_ENGINE_PORT (${enginePort}). Never kill, stop, restart, or replace the process using this port, and never start another service on this port. If the user asks for commands that would target this port/process, refuse and explain that port ${enginePort} is reserved for the Replicas engine.`;
  }
};

// src/managers/claude-manager.ts
var PromptStream = class {
  queue = [];
  closed = false;
  waiters = [];
  push(message) {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: message, done: false });
      return;
    }
    this.queue.push(message);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const waiter of this.waiters) {
      waiter({ value: void 0, done: true });
    }
    this.waiters = [];
  }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        const nextItem = this.queue.shift();
        if (nextItem) {
          return Promise.resolve({ value: nextItem, done: false });
        }
        if (this.closed) {
          return Promise.resolve({ value: void 0, done: true });
        }
        return new Promise((resolve2) => {
          this.waiters.push(resolve2);
        });
      }
    };
  }
};
function isLinearThoughtEvent(event) {
  return event.content.type === "thought";
}
var ClaudeManager = class _ClaudeManager extends CodingAgentManager {
  historyFile;
  sessionId = null;
  activeQuery = null;
  activePromptStream = null;
  pendingInterrupt = false;
  constructor(options) {
    super(options);
    this.historyFile = options.historyFilePath ?? join9(homedir7(), ".replicas", "claude", "history.jsonl");
    this.initializeManager(this.processMessageInternal.bind(this));
  }
  async interruptActiveTurn() {
    this.pendingInterrupt = true;
    this.activePromptStream?.close();
    if (this.activeQuery) {
      await this.activeQuery.interrupt();
    }
  }
  /**
   * Internal method that actually processes the message.
   * On auth failure, refreshes credentials and retries once.
   */
  async processMessageInternal(request) {
    try {
      await this.executeQuery(request);
    } catch (error) {
      if (_ClaudeManager.isAuthError(error)) {
        console.warn("[ClaudeManager] Auth failure detected, refreshing credentials and retrying...", error);
        const refreshed = await claudeTokenManager.fetchFreshCredentials();
        if (refreshed) {
          await this.executeQuery(request);
          return;
        }
      }
      throw error;
    }
  }
  /**
   * Executes a single query attempt against the Claude Agent SDK.
   */
  async executeQuery(request) {
    const {
      message,
      model,
      customInstructions,
      images,
      permissionMode
    } = request;
    const linearSessionId = ENGINE_ENV.LINEAR_SESSION_ID;
    if (!message || !message.trim()) {
      throw new Error("Message cannot be empty");
    }
    await this.initialized;
    try {
      const content = [
        {
          type: "text",
          text: message
        }
      ];
      if (images && images.length > 0) {
        const normalizedImages = await normalizeImages(images);
        for (const image of normalizedImages) {
          content.push({
            type: "image",
            source: {
              type: "base64",
              media_type: image.source.media_type,
              data: image.source.data
            }
          });
        }
      }
      const userMessage = {
        type: "user",
        message: {
          role: "user",
          content
        },
        parent_tool_use_id: null,
        session_id: this.sessionId ?? ""
      };
      await this.recordEvent(userMessage);
      const promptStream = new PromptStream();
      promptStream.push(userMessage);
      this.activePromptStream = promptStream;
      const combinedInstructions = this.buildCombinedInstructions(customInstructions);
      const response = query({
        prompt: promptStream,
        options: {
          resume: this.sessionId || void 0,
          cwd: this.workingDirectory,
          permissionMode: permissionMode === "read" ? "plan" : "bypassPermissions",
          allowDangerouslySkipPermissions: permissionMode !== "read",
          // Disable tools that require user input - this is a background agent
          disallowedTools: ["ExitPlanMode", "AskUserQuestion"],
          settingSources: ["user", "project", "local"],
          systemPrompt: {
            type: "preset",
            preset: "claude_code",
            append: combinedInstructions
          },
          env: process.env,
          model: model || "opus"
        }
      });
      this.activeQuery = response;
      if (this.pendingInterrupt) {
        this.pendingInterrupt = false;
        this.activePromptStream?.close();
        await this.activeQuery.interrupt();
      }
      let latestThoughtEvent = null;
      for await (const msg of response) {
        await this.handleMessage(msg);
        if (linearSessionId) {
          const plan = extractPlanFromClaudeEvent(msg);
          if (plan) {
            monolithService.sendEvent({
              type: "agent_plan_update",
              payload: { linearSessionId, plan }
            }).catch(() => {
            });
          }
          const linearEvent = convertClaudeEvent(msg, linearSessionId);
          if (linearEvent) {
            if (latestThoughtEvent) {
              monolithService.sendEvent({ type: "agent_update", payload: latestThoughtEvent }).catch(() => {
              });
            }
            if (isLinearThoughtEvent(linearEvent)) {
              latestThoughtEvent = linearEvent;
            } else {
              latestThoughtEvent = null;
              monolithService.sendEvent({ type: "agent_update", payload: linearEvent }).catch(() => {
              });
            }
          }
        }
        if (msg.type === "result") {
          this.activePromptStream?.close();
        }
      }
      if (linearSessionId && latestThoughtEvent) {
        const responseEvent = linearThoughtToResponse(latestThoughtEvent);
        monolithService.sendEvent({ type: "agent_update", payload: responseEvent }).catch(() => {
        });
      }
    } finally {
      this.activeQuery = null;
      this.activePromptStream?.close();
      this.activePromptStream = null;
      this.pendingInterrupt = false;
      try {
        await this.onTurnComplete();
      } catch (error) {
        console.error("[ClaudeManager] onTurnComplete failed:", error);
      }
    }
  }
  /**
   * Determines if an error is an OAuth authentication failure from the Claude SDK.
   * Known patterns:
   *  - "Not logged in · Please run /login"
   *  - "authentication_failed"
   *  - "unauthorized"
   */
  static isAuthError(error) {
    const msg = error instanceof Error ? error.message : String(error);
    const lower = msg.toLowerCase();
    return lower.includes("not logged in") || lower.includes("please run /login") || lower.includes("authentication_failed") || lower.includes("authentication failed");
  }
  async getHistory() {
    await this.initialized;
    const events = await readJSONL(this.historyFile);
    return {
      thread_id: this.sessionId,
      events
    };
  }
  async initialize() {
    const historyDir = join9(homedir7(), ".replicas", "claude");
    await mkdir8(historyDir, { recursive: true });
    if (this.initialSessionId) {
      this.sessionId = this.initialSessionId;
      console.log(`[ClaudeManager] Restored session ID from persisted state: ${this.sessionId}`);
    }
  }
  /**
   * Checks if an SDK message indicates an OAuth authentication failure.
   * When detected, triggers a force-refresh of credentials from the monolith.
   */
  async checkForAuthFailure(message) {
    if (message.type === "assistant" && "error" in message && message.error === "authentication_failed") {
      console.warn("[ClaudeManager] Detected authentication_failed in assistant message, force-refreshing credentials...");
      await claudeTokenManager.fetchFreshCredentials();
      return;
    }
    if (message.type === "result" && "is_error" in message && message.is_error && "errors" in message) {
      const errors = message.errors ?? [];
      const hasAuthError = errors.some(
        (err) => err.toLowerCase().includes("authentication") || err.toLowerCase().includes("unauthorized") || err.toLowerCase().includes("not logged in") || err.toLowerCase().includes("login")
      );
      if (hasAuthError) {
        console.warn("[ClaudeManager] Detected auth-related error in result, force-refreshing credentials...");
        await claudeTokenManager.fetchFreshCredentials();
      }
    }
  }
  async handleMessage(message) {
    if ("session_id" in message && message.session_id && !this.sessionId) {
      this.sessionId = message.session_id;
      await this.onSaveSessionId(this.sessionId);
      console.log(`[ClaudeManager] Captured and persisted session ID: ${this.sessionId}`);
    }
    await this.checkForAuthFailure(message);
    await this.recordEvent(message);
  }
  async recordEvent(event) {
    const timestamp = (/* @__PURE__ */ new Date()).toISOString();
    const jsonEvent = {
      timestamp,
      type: `claude-${event.type}`,
      payload: event
    };
    await appendFile4(this.historyFile, JSON.stringify(jsonEvent) + "\n", "utf-8");
    this.onEvent(jsonEvent);
  }
};

// src/managers/codex-manager.ts
import { Codex } from "@openai/codex-sdk";
import { randomUUID as randomUUID3 } from "crypto";
import { readdir as readdir3, stat as stat2, writeFile as writeFile7, mkdir as mkdir9, readFile as readFile7 } from "fs/promises";
import { existsSync as existsSync6 } from "fs";
import { join as join10 } from "path";
import { homedir as homedir8 } from "os";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
var DEFAULT_MODEL = "gpt-5.4";
var CODEX_CONFIG_PATH = join10(homedir8(), ".codex", "config.toml");
function isLinearThoughtEvent2(event) {
  return event.content.type === "thought";
}
function isJsonlEvent2(value) {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.timestamp === "string" && typeof value.type === "string" && isRecord(value.payload);
}
function sleep(ms) {
  return new Promise((resolve2) => setTimeout(resolve2, ms));
}
var CodexManager = class extends CodingAgentManager {
  codex;
  currentThreadId = null;
  currentThread = null;
  tempImageDir;
  activeAbortController = null;
  constructor(options) {
    super(options);
    this.codex = new Codex();
    this.tempImageDir = join10(homedir8(), ".replicas", "codex", "temp-images");
    this.initializeManager(this.processMessageInternal.bind(this));
  }
  async initialize() {
    if (this.initialSessionId) {
      this.currentThreadId = this.initialSessionId;
      console.log(`[CodexManager] Restored thread ID from persisted state: ${this.currentThreadId}`);
    }
  }
  async interruptActiveTurn() {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }
  }
  /**
   * Update the developer_instructions in ~/.codex/config.toml
   * This sets the system prompt that Codex will use for this turn
   */
  async updateCodexConfig(developerInstructions) {
    try {
      const codexDir = join10(homedir8(), ".codex");
      await mkdir9(codexDir, { recursive: true });
      let config = {};
      if (existsSync6(CODEX_CONFIG_PATH)) {
        try {
          const existingContent = await readFile7(CODEX_CONFIG_PATH, "utf-8");
          const parsed = parseToml(existingContent);
          if (isRecord(parsed)) {
            config = parsed;
          }
        } catch (parseError) {
          console.warn("[CodexManager] Failed to parse existing config.toml, starting fresh:", parseError);
        }
      }
      if (developerInstructions) {
        config.developer_instructions = developerInstructions;
      } else {
        delete config.developer_instructions;
      }
      const tomlContent = stringifyToml(config);
      await writeFile7(CODEX_CONFIG_PATH, tomlContent, "utf-8");
      console.log("[CodexManager] Updated config.toml with developer_instructions");
    } catch (error) {
      console.error("[CodexManager] Failed to update config.toml:", error);
    }
  }
  /**
   * Helper method to save normalized images to temp files for Codex SDK
   * @returns Array of temp file paths
   */
  async saveImagesToTempFiles(images) {
    await mkdir9(this.tempImageDir, { recursive: true });
    const tempPaths = [];
    for (const image of images) {
      const ext = image.source.media_type.split("/")[1] || "png";
      const filename = `img_${randomUUID3()}.${ext}`;
      const filepath = join10(this.tempImageDir, filename);
      const buffer = Buffer.from(image.source.data, "base64");
      await writeFile7(filepath, buffer);
      tempPaths.push(filepath);
    }
    return tempPaths;
  }
  /**
   * Internal method that actually processes the message
   */
  async processMessageInternal(request) {
    const {
      message,
      model,
      customInstructions,
      images,
      permissionMode
    } = request;
    const linearSessionId = ENGINE_ENV.LINEAR_SESSION_ID;
    let tempImagePaths = [];
    let stopTail = null;
    let abortController = null;
    try {
      if (images && images.length > 0) {
        const normalizedImages = await normalizeImages(images);
        tempImagePaths = await this.saveImagesToTempFiles(normalizedImages);
      }
      const developerInstructions = this.buildCombinedInstructions(customInstructions);
      await this.updateCodexConfig(developerInstructions);
      const sandboxMode = "danger-full-access";
      const webSearchMode = "live";
      const threadOptions = {
        workingDirectory: this.workingDirectory,
        skipGitRepoCheck: true,
        sandboxMode,
        model: model || DEFAULT_MODEL,
        webSearchMode
      };
      abortController = new AbortController();
      this.activeAbortController = abortController;
      if (this.currentThreadId) {
        this.currentThread = this.codex.resumeThread(this.currentThreadId, threadOptions);
      } else {
        this.currentThread = this.codex.startThread(threadOptions);
        const { events: events2 } = await this.currentThread.runStreamed("Hello", { signal: abortController.signal });
        for await (const event of events2) {
          if (event.type === "thread.started") {
            this.currentThreadId = event.thread_id;
            await this.onSaveSessionId(this.currentThreadId);
            console.log(`[CodexManager] Captured and persisted thread ID: ${this.currentThreadId}`);
          }
        }
        if (!this.currentThreadId && this.currentThread.id) {
          this.currentThreadId = this.currentThread.id;
          await this.onSaveSessionId(this.currentThreadId);
          console.log(`[CodexManager] Captured and persisted thread ID from thread.id: ${this.currentThreadId}`);
        }
      }
      stopTail = this.currentThreadId ? await this.startSessionTail(this.currentThreadId) : null;
      let input;
      if (tempImagePaths.length > 0) {
        const inputItems = [
          { type: "text", text: message },
          ...tempImagePaths.map((path4) => ({ type: "local_image", path: path4 }))
        ];
        input = inputItems;
      } else {
        input = message;
      }
      const { events } = await this.currentThread.runStreamed(input, { signal: abortController.signal });
      let latestThoughtEvent = null;
      for await (const event of events) {
        if (linearSessionId) {
          const plan = extractPlanFromCodexEvent(event);
          if (plan) {
            monolithService.sendEvent({
              type: "agent_plan_update",
              payload: { linearSessionId, plan }
            }).catch(() => {
            });
          }
          const linearEvent = convertCodexEvent(event, linearSessionId);
          if (linearEvent) {
            if (latestThoughtEvent) {
              monolithService.sendEvent({ type: "agent_update", payload: latestThoughtEvent }).catch(() => {
              });
            }
            if (isLinearThoughtEvent2(linearEvent)) {
              latestThoughtEvent = linearEvent;
            } else {
              latestThoughtEvent = null;
              monolithService.sendEvent({ type: "agent_update", payload: linearEvent }).catch(() => {
              });
            }
          }
        }
      }
      if (linearSessionId && latestThoughtEvent) {
        const responseEvent = linearThoughtToResponse(latestThoughtEvent);
        monolithService.sendEvent({ type: "agent_update", payload: responseEvent }).catch(() => {
        });
      }
    } finally {
      if (stopTail) {
        await stopTail();
      }
      try {
        await this.onTurnComplete();
      } catch (error) {
        console.error("[CodexManager] onTurnComplete failed:", error);
      }
      this.activeAbortController = null;
    }
  }
  async getHistory() {
    if (!this.currentThreadId) {
      return {
        thread_id: null,
        events: []
      };
    }
    const sessionFile = await this.findSessionFile(this.currentThreadId);
    if (!sessionFile) {
      return {
        thread_id: this.currentThreadId,
        events: []
      };
    }
    const events = await readJSONL(sessionFile);
    return {
      thread_id: this.currentThreadId,
      events
    };
  }
  // Helper methods for finding session files
  async findSessionFile(threadId) {
    const sessionsDir = join10(homedir8(), ".codex", "sessions");
    try {
      const now = /* @__PURE__ */ new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, "0");
      const day = String(now.getDate()).padStart(2, "0");
      const todayDir = join10(sessionsDir, String(year), month, day);
      const file = await this.findFileInDirectory(todayDir, threadId);
      if (file) return file;
      for (let daysAgo = 1; daysAgo <= 7; daysAgo++) {
        const date = new Date(now);
        date.setDate(date.getDate() - daysAgo);
        const searchYear = date.getFullYear();
        const searchMonth = String(date.getMonth() + 1).padStart(2, "0");
        const searchDay = String(date.getDate()).padStart(2, "0");
        const searchDir = join10(sessionsDir, String(searchYear), searchMonth, searchDay);
        const file2 = await this.findFileInDirectory(searchDir, threadId);
        if (file2) return file2;
      }
      return null;
    } catch (error) {
      return null;
    }
  }
  async findFileInDirectory(directory, threadId) {
    try {
      const files = await readdir3(directory);
      for (const file of files) {
        if (file.endsWith(".jsonl") && file.includes(threadId)) {
          const fullPath = join10(directory, file);
          const stats = await stat2(fullPath);
          if (stats.isFile()) {
            return fullPath;
          }
        }
      }
      return null;
    } catch (error) {
      return null;
    }
  }
  async waitForSessionFile(threadId, timeoutMs = 5e3) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const sessionFile = await this.findSessionFile(threadId);
      if (sessionFile) {
        return sessionFile;
      }
      await sleep(100);
    }
    return null;
  }
  async startSessionTail(threadId) {
    const sessionFile = await this.waitForSessionFile(threadId);
    if (!sessionFile) {
      return async () => {
      };
    }
    let active = true;
    const seenLines = /* @__PURE__ */ new Set();
    const seedSeenLines = async () => {
      try {
        const content = await readFile7(sessionFile, "utf-8");
        const lines = content.split("\n").map((line) => line.trim()).filter(Boolean);
        for (const line of lines) {
          seenLines.add(line);
        }
      } catch {
      }
    };
    await seedSeenLines();
    const pump = async () => {
      let emitted = 0;
      try {
        const content = await readFile7(sessionFile, "utf-8");
        const lines = content.split("\n");
        const completeLines = content.endsWith("\n") ? lines : lines.slice(0, -1);
        for (const line of completeLines) {
          const trimmed = line.trim();
          if (!trimmed || seenLines.has(trimmed)) {
            continue;
          }
          seenLines.add(trimmed);
          try {
            const parsed = JSON.parse(trimmed);
            if (isJsonlEvent2(parsed)) {
              this.onEvent(parsed);
              emitted += 1;
            }
          } catch {
          }
        }
      } catch {
      }
      return emitted;
    };
    const loop = (async () => {
      while (active) {
        await pump();
        await sleep(100);
      }
      await pump();
    })();
    return async () => {
      active = false;
      await loop;
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline) {
        const emitted = await pump();
        if (emitted > 0) {
          continue;
        }
        await sleep(100);
      }
    };
  }
};

// src/services/chat/errors.ts
var ChatNotFoundError = class extends Error {
  constructor(chatId) {
    super(`Chat not found: ${chatId}`);
    this.name = "ChatNotFoundError";
  }
};
var DefaultChatDeletionError = class extends Error {
  constructor() {
    super("Default chats cannot be deleted");
    this.name = "DefaultChatDeletionError";
  }
};
var ChatProcessingDeletionError = class extends Error {
  constructor() {
    super("Cannot delete a chat while it is processing");
    this.name = "ChatProcessingDeletionError";
  }
};
var DuplicateDefaultChatError = class extends Error {
  constructor(provider) {
    super(`Default chat already exists for provider: ${provider}`);
    this.name = "DuplicateDefaultChatError";
  }
};

// src/services/chat/chat-service.ts
var ENGINE_DIR2 = join11(homedir9(), ".replicas", "engine");
var CHATS_FILE = join11(ENGINE_DIR2, "chats.json");
var CLAUDE_HISTORY_DIR = join11(ENGINE_DIR2, "claude-histories");
function isPersistedChat(value) {
  if (!isRecord(value)) {
    return false;
  }
  const candidate = value;
  return typeof candidate.id === "string" && (candidate.provider === "claude" || candidate.provider === "codex") && typeof candidate.title === "string" && typeof candidate.createdAt === "string" && typeof candidate.updatedAt === "string" && (candidate.providerSessionId === null || typeof candidate.providerSessionId === "string");
}
var ChatService = class {
  constructor(workingDirectory) {
    this.workingDirectory = workingDirectory;
  }
  workingDirectory;
  chats = /* @__PURE__ */ new Map();
  writeChain = Promise.resolve();
  async initialize() {
    await mkdir10(ENGINE_DIR2, { recursive: true });
    await mkdir10(CLAUDE_HISTORY_DIR, { recursive: true });
    const persisted = await this.loadChats();
    for (const chat of persisted) {
      const runtime = this.createRuntimeChat(chat);
      this.chats.set(chat.id, runtime);
    }
    const hasClaudeDefault = [...this.chats.values()].some(
      (c) => c.persisted.provider === "claude" && c.persisted.title === "Claude Code"
    );
    const hasCodexDefault = [...this.chats.values()].some(
      (c) => c.persisted.provider === "codex" && c.persisted.title === "Codex"
    );
    if (!hasClaudeDefault) {
      await this.createChat({ provider: "claude", title: "Claude Code" });
    }
    if (!hasCodexDefault) {
      await this.createChat({ provider: "codex", title: "Codex" });
    }
  }
  listChats() {
    return Array.from(this.chats.values()).map((chat) => this.toSummary(chat)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  getChat(chatId) {
    const chat = this.chats.get(chatId);
    return chat ? this.toSummary(chat) : null;
  }
  async createChat(request) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const title = request.title?.trim() || `${request.provider} chat`;
    if (title === DEFAULT_CHAT_TITLES[request.provider] && Array.from(this.chats.values()).some((chat) => chat.persisted.provider === request.provider && chat.persisted.title === DEFAULT_CHAT_TITLES[request.provider])) {
      throw new DuplicateDefaultChatError(request.provider);
    }
    const persisted = {
      id: randomUUID4(),
      provider: request.provider,
      title,
      createdAt: now,
      updatedAt: now,
      providerSessionId: null
    };
    const runtime = this.createRuntimeChat(persisted);
    this.chats.set(persisted.id, runtime);
    await this.persistAllChats();
    await this.publish({
      type: "chat.created",
      payload: { chat: this.toSummary(runtime) }
    });
    return this.toSummary(runtime);
  }
  async sendMessage(chatId, request) {
    const chat = this.requireChat(chatId);
    const result = await chat.provider.enqueueMessage(request);
    chat.pendingMessageIds.push(result.messageId);
    this.touch(chat);
    await this.publish({
      type: "chat.turn.accepted",
      payload: {
        chatId,
        messageId: result.messageId,
        queued: result.queued,
        position: result.position
      }
    });
    return {
      messageId: result.messageId,
      queued: result.queued,
      position: result.position
    };
  }
  async interrupt(chatId) {
    const chat = this.requireChat(chatId);
    const result = await chat.provider.interrupt();
    chat.hasActiveTurn = false;
    chat.pendingMessageIds = [];
    this.touch(chat);
    await this.publish({
      type: "chat.interrupted",
      payload: {
        chatId,
        interrupted: result.interrupted,
        queue: result.queue
      }
    });
    return result;
  }
  async deleteChat(chatId) {
    const chat = this.requireChat(chatId);
    if (chat.persisted.title === DEFAULT_CHAT_TITLES[chat.persisted.provider]) {
      throw new DefaultChatDeletionError();
    }
    if (chat.provider.isProcessing()) {
      throw new ChatProcessingDeletionError();
    }
    this.chats.delete(chatId);
    await this.persistAllChats();
    if (chat.persisted.provider === "claude") {
      const historyFilePath = join11(CLAUDE_HISTORY_DIR, `${chatId}.jsonl`);
      await rm(historyFilePath, { force: true });
    }
    await this.publish({
      type: "chat.deleted",
      payload: { chatId }
    });
  }
  async getChatHistory(chatId) {
    const chat = this.requireChat(chatId);
    const history = await chat.provider.getHistory();
    return {
      thread_id: history.thread_id,
      events: history.events
    };
  }
  getProcessingCount() {
    let count = 0;
    for (const chat of this.chats.values()) {
      if (chat.provider.isProcessing()) {
        count += 1;
      }
    }
    return count;
  }
  createRuntimeChat(persisted) {
    const saveSession = async (sessionId) => {
      persisted.providerSessionId = sessionId;
      persisted.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      await this.persistAllChats();
      await this.publish({
        type: "chat.updated",
        payload: { chat: this.toSummary(this.requireChat(persisted.id)) }
      });
    };
    const onProviderTurnComplete = async () => {
      await this.handleTurnFinished(persisted.id);
    };
    const onProviderEvent = (event) => {
      this.handleTurnEvent(persisted.id, event);
    };
    const provider = persisted.provider === "claude" ? new ClaudeManager({
      workingDirectory: this.workingDirectory,
      historyFilePath: join11(CLAUDE_HISTORY_DIR, `${persisted.id}.jsonl`),
      initialSessionId: persisted.providerSessionId,
      onSaveSessionId: saveSession,
      onTurnComplete: onProviderTurnComplete,
      onEvent: onProviderEvent
    }) : new CodexManager({
      workingDirectory: this.workingDirectory,
      initialSessionId: persisted.providerSessionId,
      onSaveSessionId: saveSession,
      onTurnComplete: onProviderTurnComplete,
      onEvent: onProviderEvent
    });
    return {
      persisted,
      provider,
      pendingMessageIds: [],
      hasActiveTurn: false
    };
  }
  touch(chat) {
    chat.persisted.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    this.persistAllChats().catch(() => {
    });
  }
  toSummary(chat) {
    return {
      id: chat.persisted.id,
      provider: chat.persisted.provider,
      title: chat.persisted.title,
      createdAt: chat.persisted.createdAt,
      updatedAt: chat.persisted.updatedAt,
      processing: chat.provider.isProcessing()
    };
  }
  requireChat(chatId) {
    const chat = this.chats.get(chatId);
    if (!chat) {
      throw new ChatNotFoundError(chatId);
    }
    return chat;
  }
  handleTurnEvent(chatId, event) {
    const chat = this.getRuntimeChat(chatId);
    if (!chat) {
      return;
    }
    if (!chat.hasActiveTurn && chat.pendingMessageIds.length > 0) {
      const messageId = chat.pendingMessageIds.shift();
      if (!messageId) {
        return;
      }
      chat.hasActiveTurn = true;
      this.publish({
        type: "chat.turn.started",
        payload: {
          chatId: chat.persisted.id,
          messageId
        }
      }).catch(() => {
      });
    }
    this.touch(chat);
    this.publish({
      type: "chat.turn.delta",
      payload: {
        chatId,
        event
      }
    }).catch(() => {
    });
  }
  async handleTurnFinished(chatId) {
    const chat = this.getRuntimeChat(chatId);
    if (!chat) {
      return;
    }
    if (!chat.hasActiveTurn) {
      await this.publishAgentTurnCompleteWebhook();
      return;
    }
    chat.hasActiveTurn = false;
    this.publish({
      type: "chat.turn.completed",
      payload: {
        chatId,
        isComplete: true
      }
    }).catch(() => {
    });
    await this.publishAgentTurnCompleteWebhook();
  }
  getRuntimeChat(chatId) {
    return this.chats.get(chatId) ?? null;
  }
  async loadChats() {
    try {
      const content = await readFile8(CHATS_FILE, "utf-8");
      const parsed = JSON.parse(content);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed.filter((entry) => isPersistedChat(entry));
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }
  async persistAllChats() {
    this.writeChain = this.writeChain.catch(() => {
    }).then(async () => {
      const payload = Array.from(this.chats.values()).map((chat) => chat.persisted);
      await writeFile8(CHATS_FILE, JSON.stringify(payload, null, 2), "utf-8");
    });
    await this.writeChain;
  }
  async publish(input) {
    const event = {
      id: randomUUID4(),
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      ...input
    };
    await eventService.publish(event);
  }
  async publishAgentTurnCompleteWebhook() {
    try {
      await githubTokenManager.refreshOnce();
    } catch {
    }
    const linearSessionId = ENGINE_ENV.LINEAR_SESSION_ID;
    let repoStatuses;
    try {
      repoStatuses = await gitService.refreshRepos();
      console.log(`Repository Statuses Refreshed: `, repoStatuses);
    } catch (error) {
      console.error("[ChatService] Failed to refresh repo statuses:", error);
    }
    try {
      const payload = linearSessionId ? { linearSessionId, repoStatuses: repoStatuses ?? [] } : { repoStatuses: repoStatuses ?? [] };
      await monolithService.sendEvent({ type: "agent_turn_complete", payload });
    } catch (error) {
      console.error("[ChatService] Failed to send agent_turn_complete event:", error);
    }
  }
};

// src/v1-routes.ts
import { Hono } from "hono";
import { z } from "zod";
import { readdir as readdir6, stat as stat3, readFile as readFile12 } from "fs/promises";
import { join as join15, resolve } from "path";

// src/services/plan-service.ts
import { readdir as readdir4, readFile as readFile9 } from "fs/promises";
import { homedir as homedir10 } from "os";
import { basename, join as join12 } from "path";
var PLAN_DIRECTORIES = [
  join12(homedir10(), ".claude", "plans"),
  join12(homedir10(), ".replicas", "plans")
];
function isMarkdownFile(filename) {
  return filename.toLowerCase().endsWith(".md");
}
function sanitizePlanFilename(filename) {
  return basename(filename);
}
var PlanService = class {
  async listPlans() {
    const planNames = /* @__PURE__ */ new Set();
    for (const directory of PLAN_DIRECTORIES) {
      try {
        const entries = await readdir4(directory, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) {
            continue;
          }
          if (!isMarkdownFile(entry.name)) {
            continue;
          }
          planNames.add(entry.name);
        }
      } catch {
      }
    }
    return Array.from(planNames).sort((a, b) => a.localeCompare(b));
  }
  async getPlan(filename) {
    const safeFilename = sanitizePlanFilename(filename);
    if (!safeFilename || safeFilename !== filename || !isMarkdownFile(safeFilename)) {
      return null;
    }
    for (const directory of PLAN_DIRECTORIES) {
      const filePath = join12(directory, safeFilename);
      try {
        const content = await readFile9(filePath, "utf-8");
        return { filename: safeFilename, content };
      } catch {
      }
    }
    return null;
  }
};
var planService = new PlanService();

// src/services/warm-hooks-service.ts
import { execFile as execFile2 } from "child_process";
import { promisify as promisify3 } from "util";
import { readFile as readFile11 } from "fs/promises";
import { existsSync as existsSync7 } from "fs";
import { join as join14 } from "path";

// src/services/warm-hook-logs-service.ts
import { createHash as createHash2 } from "crypto";
import { mkdir as mkdir11, readFile as readFile10, writeFile as writeFile9, readdir as readdir5 } from "fs/promises";
import { join as join13 } from "path";
var LOGS_DIR2 = join13(SANDBOX_PATHS.REPLICAS_DIR, "warm-hook-logs");
function sanitizeFilename2(name) {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const hash = createHash2("sha256").update(name).digest("hex").slice(0, 8);
  return `${safe}-${hash}`;
}
var WarmHookLogsService = class {
  async ensureDir() {
    await mkdir11(LOGS_DIR2, { recursive: true });
  }
  async saveGlobalHookLog(entry) {
    await this.ensureDir();
    const log = {
      hookType: "global",
      hookName: "organization",
      ...entry
    };
    await writeFile9(join13(LOGS_DIR2, "global.json"), `${JSON.stringify(log, null, 2)}
`, "utf-8");
  }
  async saveRepoHookLog(repoName, entry) {
    await this.ensureDir();
    const log = {
      hookType: "repository",
      hookName: repoName,
      ...entry
    };
    const filename = `repo-${sanitizeFilename2(repoName)}.json`;
    await writeFile9(join13(LOGS_DIR2, filename), `${JSON.stringify(log, null, 2)}
`, "utf-8");
  }
  async getAllLogs() {
    let files;
    try {
      files = await readdir5(LOGS_DIR2);
    } catch (err) {
      if (err.code === "ENOENT") {
        return [];
      }
      throw err;
    }
    const logs = [];
    for (const file of files) {
      if (!file.endsWith(".json")) {
        continue;
      }
      try {
        const raw = await readFile10(join13(LOGS_DIR2, file), "utf-8");
        logs.push(JSON.parse(raw));
      } catch {
      }
    }
    logs.sort((a, b) => {
      if (a.hookType !== b.hookType) {
        return a.hookType === "global" ? -1 : 1;
      }
      return a.hookName.localeCompare(b.hookName);
    });
    return logs;
  }
};
var warmHookLogsService = new WarmHookLogsService();

// src/services/warm-hooks-service.ts
var execFileAsync2 = promisify3(execFile2);
async function executeHookScript(params) {
  const timeout = clampWarmHookTimeoutMs(params.timeoutMs);
  try {
    const { stdout, stderr } = await execFileAsync2("bash", ["-lc", params.content], {
      cwd: params.cwd,
      timeout,
      maxBuffer: 1024 * 1024,
      env: process.env
    });
    const combined = [`$ ${params.label}`, stdout ?? "", stderr ?? ""].filter(Boolean).join("\n");
    return {
      exitCode: 0,
      output: truncateWarmHookOutput(combined),
      timedOut: false
    };
  } catch (error) {
    const execError = error;
    const timedOut = execError.signal === "SIGTERM" || execError.killed === true;
    const exitCode = typeof execError.code === "number" ? execError.code : 1;
    const combined = [`$ ${params.label}`, execError.stdout ?? "", execError.stderr ?? "", execError.message].filter(Boolean).join("\n");
    return {
      exitCode,
      output: truncateWarmHookOutput(combined),
      timedOut
    };
  }
}
async function readRepoWarmHook(repoPath) {
  for (const filename of REPLICAS_CONFIG_FILENAMES) {
    const configPath = join14(repoPath, filename);
    if (!existsSync7(configPath)) {
      continue;
    }
    try {
      const raw = await readFile11(configPath, "utf-8");
      const config = parseReplicasConfigString(raw, filename);
      if (!config.warmHook) {
        return null;
      }
      return resolveWarmHookConfig(config.warmHook);
    } catch (error) {
      const nodeError = error;
      if (nodeError?.code === "ENOENT") {
        continue;
      }
      throw error;
    }
  }
  return null;
}
async function collectRepoWarmHooks() {
  const repos = await gitService.listRepositories();
  const collected = [];
  for (const repo of repos) {
    const warmHook = await readRepoWarmHook(repo.path);
    if (!warmHook) {
      continue;
    }
    collected.push({
      repoName: repo.name,
      repoPath: repo.path,
      commands: warmHook.commands,
      timeoutMs: warmHook.timeoutMs
    });
  }
  collected.sort((a, b) => a.repoName.localeCompare(b.repoName));
  return collected;
}
async function runWarmHooks(params) {
  const outputBlocks = [];
  const orgHook = params.organizationWarmHook?.trim();
  if (orgHook) {
    const orgResult = await executeHookScript({
      label: "org-warm-hook",
      cwd: gitService.getWorkspaceRoot(),
      content: orgHook,
      timeoutMs: params.timeoutMs
    });
    outputBlocks.push(orgResult.output);
    await environmentDetailsService.setGlobalWarmHook(orgResult.exitCode === 0 ? "yes" : "no", orgResult.output);
    await warmHookLogsService.saveGlobalHookLog({
      hookScript: orgHook,
      output: orgResult.output,
      exitCode: orgResult.exitCode,
      timedOut: orgResult.timedOut,
      executedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (orgResult.exitCode !== 0) {
      return {
        exitCode: orgResult.exitCode,
        output: outputBlocks.join("\n\n"),
        timedOut: orgResult.timedOut
      };
    }
  } else {
    await environmentDetailsService.setGlobalWarmHook("n/a");
  }
  if (params.includeRepoHooks !== false) {
    const repoHooks = await collectRepoWarmHooks();
    const repoHookNames = new Set(repoHooks.map((repoHook) => repoHook.repoName));
    const discoveredRepos = await gitService.listRepositories();
    for (const repo of discoveredRepos) {
      if (!repoHookNames.has(repo.name)) {
        await environmentDetailsService.setRepositoryWarmHook(repo.name, "n/a");
      }
    }
    for (const repoHook of repoHooks) {
      const combinedScript = repoHook.commands.join("\n");
      const repoOutputBlocks = [];
      let repoFailed = false;
      let repoTimedOut = false;
      let repoExitCode = 0;
      for (const command of repoHook.commands) {
        const repoResult = await executeHookScript({
          label: `repo-warm-hook:${repoHook.repoName}`,
          cwd: repoHook.repoPath,
          content: command,
          timeoutMs: repoHook.timeoutMs
        });
        outputBlocks.push(repoResult.output);
        repoOutputBlocks.push(repoResult.output);
        await environmentDetailsService.setRepositoryWarmHook(
          repoHook.repoName,
          repoResult.exitCode === 0 ? "yes" : "no"
        );
        if (repoResult.exitCode !== 0) {
          repoFailed = true;
          repoTimedOut = repoResult.timedOut;
          repoExitCode = repoResult.exitCode;
          break;
        }
      }
      await warmHookLogsService.saveRepoHookLog(repoHook.repoName, {
        hookScript: combinedScript,
        output: repoOutputBlocks.join("\n\n"),
        exitCode: repoFailed ? repoExitCode : 0,
        timedOut: repoTimedOut,
        executedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (repoFailed) {
        return {
          exitCode: repoExitCode,
          output: outputBlocks.join("\n\n"),
          timedOut: repoTimedOut
        };
      }
    }
  } else {
    const repos = await gitService.listRepositories();
    for (const repo of repos) {
      await environmentDetailsService.setRepositoryWarmHook(repo.name, "n/a");
    }
  }
  if (outputBlocks.length === 0) {
    return {
      exitCode: 0,
      output: "No warm hooks configured.",
      timedOut: false
    };
  }
  return {
    exitCode: 0,
    output: outputBlocks.join("\n\n"),
    timedOut: false
  };
}

// src/v1-routes.ts
var setWorkspaceNameSchema = z.object({
  name: z.string().min(1).max(48)
});
var createChatSchema = z.object({
  provider: z.enum(["claude", "codex"]),
  title: z.string().min(1).optional()
});
var imageMediaTypeSchema = z.enum(IMAGE_MEDIA_TYPES);
var createPreviewSchema = z.object({
  port: z.number().int().min(1).max(65535),
  publicUrl: z.string().min(1)
});
var sendMessageSchema = z.object({
  message: z.string().min(1),
  model: z.string().optional(),
  customInstructions: z.string().optional(),
  permissionMode: z.enum(["read", "all"]).optional(),
  images: z.array(z.object({
    type: z.literal("image"),
    source: z.union([
      z.object({
        type: z.literal("base64"),
        media_type: imageMediaTypeSchema,
        data: z.string().min(1)
      }),
      z.object({
        type: z.literal("url"),
        url: z.string().url()
      })
    ])
  })).optional()
});
function jsonError(message, details) {
  return { error: message, details };
}
function createV1Routes(deps) {
  const app2 = new Hono();
  app2.get("/events", async () => {
    const encoder = new TextEncoder();
    let unsubscribe = null;
    let heartbeat = null;
    const cleanup = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };
    const stream = new ReadableStream({
      start: (controller) => {
        const safeEnqueue = (chunk) => {
          try {
            controller.enqueue(encoder.encode(chunk));
            return true;
          } catch {
            cleanup();
            return false;
          }
        };
        const writeEvent = (event) => {
          if (!safeEnqueue(`id: ${event.id}
`)) return;
          if (!safeEnqueue(`event: ${event.type}
`)) return;
          safeEnqueue(`data: ${JSON.stringify(event)}

`);
        };
        unsubscribe = eventService.subscribe(writeEvent);
        heartbeat = setInterval(() => {
          safeEnqueue(": ping\n\n");
        }, 15e3);
        safeEnqueue(": connected\n\n");
      },
      cancel: () => {
        cleanup();
      }
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      }
    });
  });
  app2.get("/chats", (c) => {
    const response = {
      chats: deps.chatService.listChats()
    };
    return c.json(response);
  });
  app2.post("/chats", async (c) => {
    try {
      const body = createChatSchema.parse(await c.req.json());
      const chat = await deps.chatService.createChat(body);
      const response = { chat };
      return c.json(response, 201);
    } catch (error) {
      const details = error instanceof Error ? error.message : "Unknown error";
      if (error instanceof DuplicateDefaultChatError) {
        return c.json(jsonError("Invalid chat request", "Default chat already exists for this provider"), 400);
      }
      return c.json(jsonError("Invalid chat request", details), 400);
    }
  });
  app2.get("/chats/:chatId", (c) => {
    const chat = deps.chatService.getChat(c.req.param("chatId"));
    if (!chat) {
      return c.json(jsonError("Chat not found"), 404);
    }
    const response = { chat };
    return c.json(response);
  });
  app2.delete("/chats/:chatId", async (c) => {
    const chatId = c.req.param("chatId");
    try {
      await deps.chatService.deleteChat(chatId);
      return c.json({ success: true, chatId });
    } catch (error) {
      const details = error instanceof Error ? error.message : "Unknown error";
      if (error instanceof DefaultChatDeletionError) {
        return c.json(jsonError("Failed to delete chat", "Default chats cannot be deleted"), 400);
      }
      if (error instanceof ChatProcessingDeletionError) {
        return c.json(jsonError("Failed to delete chat", "Cannot delete a chat while it is processing"), 400);
      }
      if (error instanceof ChatNotFoundError) {
        return c.json(jsonError("Failed to delete chat", details), 404);
      }
      if (details.includes("Default chats cannot be deleted") || details.includes("while it is processing")) {
        return c.json(jsonError("Failed to delete chat", details), 400);
      }
      if (details.includes("Chat not found")) {
        return c.json(jsonError("Failed to delete chat", details), 404);
      }
      return c.json(jsonError("Failed to delete chat", details), 500);
    }
  });
  app2.get("/chats/:chatId/history", async (c) => {
    try {
      const history = await deps.chatService.getChatHistory(c.req.param("chatId"));
      return c.json(history);
    } catch (error) {
      if (error instanceof ChatNotFoundError) {
        return c.json(jsonError("Failed to load chat history", error.message), 404);
      }
      return c.json(jsonError("Failed to load chat history", error instanceof Error ? error.message : "Unknown error"), 404);
    }
  });
  app2.post("/chats/:chatId/messages", async (c) => {
    try {
      const body = sendMessageSchema.parse(await c.req.json());
      const result = await deps.chatService.sendMessage(c.req.param("chatId"), body);
      return c.json(result);
    } catch (error) {
      const details = error instanceof Error ? error.message : "Unknown error";
      if (error instanceof ChatNotFoundError) {
        return c.json(jsonError("Failed to send message", details), 404);
      }
      if (details.includes("Chat not found")) {
        return c.json(jsonError("Failed to send message", details), 404);
      }
      return c.json(jsonError("Failed to send message", details), 400);
    }
  });
  app2.post("/chats/:chatId/interrupt", async (c) => {
    try {
      const result = await deps.chatService.interrupt(c.req.param("chatId"));
      const response = result;
      return c.json(response);
    } catch (error) {
      if (error instanceof ChatNotFoundError) {
        return c.json(jsonError("Failed to interrupt chat", error.message), 404);
      }
      return c.json(jsonError("Failed to interrupt chat", error instanceof Error ? error.message : "Unknown error"), 404);
    }
  });
  app2.get("/repos", async (c) => {
    const includeDiffs = c.req.query("includeDiffs") === "true";
    const repos = await gitService.listRepos({ includeDiffs });
    const response = {
      repos,
      workspaceRoot: gitService.getWorkspaceRoot()
    };
    return c.json(response);
  });
  app2.get("/plans", async (c) => {
    try {
      const plans = await planService.listPlans();
      return c.json({ plans });
    } catch (error) {
      return c.json(
        jsonError("Failed to list plans", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.get("/plans/:filename", async (c) => {
    try {
      const filename = c.req.param("filename");
      if (!filename) {
        return c.json(jsonError("Filename required"), 400);
      }
      const plan = await planService.getPlan(filename);
      if (!plan) {
        return c.json(jsonError("Plan not found"), 404);
      }
      return c.json(plan);
    } catch (error) {
      return c.json(
        jsonError("Failed to read plan", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.get("/hooks/status", (c) => {
    const response = {
      running: replicasConfigService.areHooksRunning(),
      completed: replicasConfigService.areHooksCompleted()
    };
    return c.json(response);
  });
  app2.get("/version", (c) => {
    const response = {
      version: DAYTONA_SNAPSHOT_ID
    };
    return c.json(response);
  });
  app2.get("/environment", async (c) => {
    try {
      const details = await environmentDetailsService.getDetails();
      return c.json(details);
    } catch (error) {
      return c.json(
        jsonError("Failed to load environment details", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.post("/environment/track", async (c) => {
    try {
      const body = await c.req.json();
      await environmentDetailsService.trackEnvironment(body);
      return c.json({ success: true });
    } catch (error) {
      return c.json(
        jsonError("Failed to track environment", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.post("/warm-hooks/run", async (c) => {
    try {
      const body = await c.req.json();
      const result = await runWarmHooks({
        organizationWarmHook: body.organizationWarmHook,
        includeRepoHooks: body.includeRepoHooks,
        timeoutMs: body.timeoutMs
      });
      return c.json({
        exit_code: result.exitCode,
        output: result.output,
        timed_out: result.timedOut
      });
    } catch (error) {
      return c.json(
        jsonError("Failed to run warm hooks", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.get("/warm-hooks/logs", async (c) => {
    try {
      const logs = await warmHookLogsService.getAllLogs();
      return c.json({ logs });
    } catch (error) {
      return c.json(
        jsonError("Failed to read warm hook logs", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.get("/start-hooks/logs", async (c) => {
    try {
      const logs = await startHookLogsService.getAllLogs();
      return c.json({ logs });
    } catch (error) {
      return c.json(
        jsonError("Failed to read start hook logs", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.post("/workspace-name", async (c) => {
    try {
      const body = setWorkspaceNameSchema.parse(await c.req.json());
      const result = await gitService.setBranchNameAndCheckout(body.name);
      return c.json({
        success: result.success,
        repos: result.repos.map((r) => ({ name: r.name, branch: r.currentBranch, resumed: r.resumed ?? false }))
      });
    } catch (error) {
      const details = error instanceof Error ? error.message : "Unknown error";
      return c.json(jsonError("Failed to set workspace name", details), 400);
    }
  });
  app2.get("/previews", async (c) => {
    try {
      const previews = await previewService.listPreviews();
      return c.json({ previews });
    } catch (error) {
      return c.json(
        jsonError("Failed to list previews", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.post("/previews", async (c) => {
    try {
      const body = createPreviewSchema.parse(await c.req.json());
      const preview = await previewService.addPreview(body.port, body.publicUrl);
      return c.json({ preview }, 201);
    } catch (error) {
      const details = error instanceof Error ? error.message : "Unknown error";
      if (details.includes("already exists")) {
        return c.json(jsonError("Preview already exists", details), 409);
      }
      return c.json(jsonError("Failed to create preview", details), 400);
    }
  });
  app2.get("/logs", async (c) => {
    try {
      const files = await readdir6(LOG_DIR).catch(() => []);
      const logFiles = files.filter((f) => f.endsWith(".log"));
      const sessions = await Promise.all(
        logFiles.map(async (filename) => {
          const filePath = join15(LOG_DIR, filename);
          const fileStat = await stat3(filePath);
          const sessionId = filename.replace(/\.log$/, "");
          return {
            sessionId,
            filename,
            sizeBytes: fileStat.size,
            updatedAt: fileStat.mtime.toISOString()
          };
        })
      );
      sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return c.json({
        currentSessionId: engineLogger.sessionId,
        sessions
      });
    } catch (error) {
      return c.json(
        jsonError("Failed to list logs", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  app2.get("/logs/:sessionId", async (c) => {
    try {
      const sessionId = c.req.param("sessionId");
      if (!sessionId || /[/\\]/.test(sessionId) || sessionId.includes("..")) {
        return c.json(jsonError("Invalid session ID"), 400);
      }
      const filePath = resolve(LOG_DIR, `${sessionId}.log`);
      if (!filePath.startsWith(resolve(LOG_DIR))) {
        return c.json(jsonError("Invalid session ID"), 400);
      }
      const offset = parseInt(c.req.query("offset") || "0", 10);
      const limit = Math.min(parseInt(c.req.query("limit") || "500", 10), 5e3);
      let content;
      try {
        content = await readFile12(filePath, "utf-8");
      } catch {
        return c.json(jsonError("Log session not found"), 404);
      }
      const allLines = content.split("\n");
      if (allLines.length > 0 && allLines[allLines.length - 1] === "") {
        allLines.pop();
      }
      const totalLines = allLines.length;
      const slicedLines = allLines.slice(offset, offset + limit);
      const hasMore = offset + limit < totalLines;
      return c.json({
        sessionId,
        totalLines,
        offset,
        limit,
        hasMore,
        lines: slicedLines
      });
    } catch (error) {
      return c.json(
        jsonError("Failed to read log", error instanceof Error ? error.message : "Unknown error"),
        500
      );
    }
  });
  return app2;
}

// src/index.ts
await engineLogger.initialize();
process.on("uncaughtException", (error) => {
  console.error("[FATAL] Uncaught exception:", error);
  engineLogger.flush().finally(() => process.exit(1));
});
process.on("unhandledRejection", (reason) => {
  console.error("[FATAL] Unhandled rejection:", reason);
  engineLogger.flush().finally(() => process.exit(1));
});
await eventService.initialize();
var READY_MESSAGE = "========= REPLICAS WORKSPACE READY ==========";
var COMPLETION_MESSAGE = "========= REPLICAS WORKSPACE INITIALIZATION COMPLETE ==========";
function checkActiveSSHSessions() {
  try {
    const output = execSync('who | grep -v "^$" | wc -l', { encoding: "utf-8" });
    const sessionCount = parseInt(output.trim(), 10);
    return sessionCount > 0;
  } catch {
    return false;
  }
}
var app = new Hono2();
var bootTimeMs = Date.now();
var engineReady = false;
var authMiddleware = async (c, next) => {
  const secret = c.req.header("X-Replicas-Engine-Secret");
  const expectedSecret = ENGINE_ENV.REPLICAS_ENGINE_SECRET;
  if (!secret) {
    return c.json({ error: "Unauthorized: X-Replicas-Engine-Secret header required" }, 401);
  }
  if (secret !== expectedSecret) {
    return c.json({ error: "Unauthorized: Invalid secret" }, 401);
  }
  if (!engineReady) {
    return c.json({ error: "Engine is initializing" }, 503);
  }
  await next();
};
var chatService = new ChatService(gitService.getWorkspaceRoot());
app.get("/health", async (c) => {
  if (!engineReady) {
    return c.json({ status: "initializing", timestamp: (/* @__PURE__ */ new Date()).toISOString() }, 503);
  }
  try {
    const logContent = await readFile13("/var/log/cloud-init-output.log", "utf-8");
    let status;
    if (logContent.includes(COMPLETION_MESSAGE)) {
      status = "active";
    } else if (logContent.includes(READY_MESSAGE)) {
      status = "ready";
    } else {
      status = "initializing";
    }
    return c.json({ status, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
  } catch {
    return c.json({ status: "initializing", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
  }
});
app.use("*", authMiddleware);
app.get("/status", async (c) => {
  try {
    const repos = await gitService.listRepos();
    const status = {
      uptimeSeconds: Math.floor((Date.now() - bootTimeMs) / 1e3),
      hasActiveSSHSessions: checkActiveSSHSessions(),
      activeSseClients: eventService.getSubscriberCount(),
      chatsTotal: chatService.listChats().length,
      chatsProcessing: chatService.getProcessingCount(),
      reposTotal: repos.length,
      hooksRunning: replicasConfigService.areHooksRunning()
    };
    return c.json(status);
  } catch (error) {
    return c.json({
      error: "Failed to get engine status",
      details: error instanceof Error ? error.message : "Unknown error"
    }, 500);
  }
});
app.get("/token-refresh/health", async (c) => {
  return c.json({
    github: githubTokenManager.getHealthStatus(),
    claude: claudeTokenManager.getHealthStatus(),
    codex: codexTokenManager.getHealthStatus()
  });
});
app.route("/", createV1Routes({ chatService }));
var port = ENGINE_ENV.REPLICAS_ENGINE_PORT;
function startStatusBroadcaster() {
  let previousRepoStatus = "";
  let previousHookStatus = "";
  let previousEngineStatus = "";
  let lastHooksRunning = replicasConfigService.areHooksRunning();
  setInterval(() => {
    gitService.listRepos().then((repos) => {
      const serialized = JSON.stringify(repos);
      if (serialized !== previousRepoStatus) {
        previousRepoStatus = serialized;
        eventService.publish({
          id: randomUUID5(),
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          type: "repo.status.changed",
          payload: { repos }
        }).catch(() => {
        });
      }
      const engineStatus = {
        uptimeSeconds: Math.floor((Date.now() - bootTimeMs) / 1e3),
        hasActiveSSHSessions: checkActiveSSHSessions(),
        activeSseClients: eventService.getSubscriberCount(),
        chatsTotal: chatService.listChats().length,
        chatsProcessing: chatService.getProcessingCount(),
        reposTotal: repos.length,
        hooksRunning: replicasConfigService.areHooksRunning()
      };
      const engineStatusJson = JSON.stringify(engineStatus);
      if (engineStatusJson !== previousEngineStatus) {
        previousEngineStatus = engineStatusJson;
        eventService.publish({
          id: randomUUID5(),
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          type: "engine.status.changed",
          payload: { status: engineStatus }
        }).catch(() => {
        });
      }
    }).catch(() => {
    });
    const hooksRunning = replicasConfigService.areHooksRunning();
    const hooksCompleted = replicasConfigService.areHooksCompleted();
    const hooksFailed = replicasConfigService.didHooksFail();
    const hookSnapshot = JSON.stringify({
      running: hooksRunning,
      completed: hooksCompleted,
      failed: hooksFailed
    });
    if (hookSnapshot !== previousHookStatus) {
      previousHookStatus = hookSnapshot;
      if (!lastHooksRunning && hooksRunning) {
        eventService.publish({
          id: randomUUID5(),
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          type: "hooks.started",
          payload: { running: true, completed: false }
        }).catch(() => {
        });
      }
      if (hooksRunning) {
        eventService.publish({
          id: randomUUID5(),
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          type: "hooks.progress",
          payload: { running: true, completed: false }
        }).catch(() => {
        });
      }
      if (lastHooksRunning && !hooksRunning && hooksCompleted && !hooksFailed) {
        eventService.publish({
          id: randomUUID5(),
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          type: "hooks.completed",
          payload: { running: false, completed: true }
        }).catch(() => {
        });
      }
      if (lastHooksRunning && !hooksRunning && hooksFailed) {
        eventService.publish({
          id: randomUUID5(),
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          type: "hooks.failed",
          payload: { running: false, completed: hooksCompleted }
        }).catch(() => {
        });
      }
      eventService.publish({
        id: randomUUID5(),
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        type: "hooks.status",
        payload: {
          running: hooksRunning,
          completed: hooksCompleted
        }
      }).catch(() => {
      });
      lastHooksRunning = hooksRunning;
    }
  }, 2e3);
}
serve(
  {
    fetch: app.fetch,
    port
  },
  async (info) => {
    if (IS_WARMING_MODE) {
      console.log(`Replicas Engine running on port ${info.port} (warming mode)`);
    } else {
      console.log(`Replicas Engine running on port ${info.port}`);
    }
    const gitResult = await gitService.initializeGitRepository();
    if (!gitResult.success && gitResult.error) {
      console.warn(`Git initialization warning: ${gitResult.error}`);
    }
    await replicasConfigService.initialize();
    await chatService.initialize();
    await previewService.initialize();
    engineReady = true;
    if (!IS_WARMING_MODE) {
      await githubTokenManager.start();
      await claudeTokenManager.start();
      await codexTokenManager.start();
    }
    const repos = await gitService.listRepos();
    await eventService.publish({
      id: randomUUID5(),
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      type: "repo.discovered",
      payload: { repos }
    });
    const repoStatuses = await gitService.listRepos();
    await eventService.publish({
      id: randomUUID5(),
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      type: "repo.status.changed",
      payload: { repos: repoStatuses }
    });
    await eventService.publish({
      id: randomUUID5(),
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      type: "engine.ready",
      payload: { version: "v1" }
    });
    startStatusBroadcaster();
  }
);
