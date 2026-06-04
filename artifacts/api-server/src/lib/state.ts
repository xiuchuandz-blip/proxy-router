import { randomBytes, randomUUID } from "crypto";
import { logger } from "./logger";
import { loadSnapshot, saveSnapshot, type Snapshot } from "./persistence";

export type CacheMode = "none" | "system-only" | "system+rolling";
export type CacheTTL = "5m" | "1h";
export type AccountAuthMode = "auto" | "bearer" | "x-api-key";
export type AccountModelsMode = "upstream" | "static";

/** Per-key routing mode. "inherit" = use the global routingStrategy setting. */
export type RoutingMode = "inherit" | "round-robin" | "failover";
/** Per-key cache override; "inherit" = use the global cache setting. */
export type CacheModeOrInherit = CacheMode | "inherit";
export type CacheTTLOrInherit = CacheTTL | "inherit";

/** An account group — a UI-only label for organizing accounts. Does NOT affect routing. */
export interface Group {
  id: string;
  name: string;
}

export interface Account {
  id: string;
  url: string;
  key: string;
  label: string;
  authMode?: AccountAuthMode;
  userAgent?: string;
  modelsMode?: AccountModelsMode;
  staticModels?: string[];
  /** Group this account belongs to (UI-only). null/undefined = ungrouped. */
  groupId?: string | null;
}

/** Global default routing strategy. Per-key routingMode can override per request. */
export type RoutingStrategy = "round-robin" | "failover";

export interface Settings {
  cacheMode: CacheMode;
  cacheTTL: CacheTTL;
  routingStrategy: RoutingStrategy;
}

export interface AccountStats {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheHitTokens: number;
}

/** A caller-side API key. allowedUpstreams=null means "all accounts". */
export interface AccessKey {
  id: string;
  name: string;
  key: string;
  /** List of account ids this key may use. Legacy URL entries are still accepted. null = all accounts. */
  allowedUpstreams: string[] | null;
  createdAt: number;
  /** Per-key routing mode. Defaults to "inherit" (use global routingStrategy). */
  routingMode?: RoutingMode;
  /** Per-key cache mode override. Defaults to "inherit" (use global cacheMode). */
  cacheMode?: CacheModeOrInherit;
  /** Per-key cache TTL override. Defaults to "inherit" (use global cacheTTL). */
  cacheTTL?: CacheTTLOrInherit;
}

/** Resolved cache settings actually applied to a request. */
export interface ResolvedCache {
  cacheMode: CacheMode;
  cacheTTL: CacheTTL;
}

function normalizeAccount(a: Partial<Account>): Account {
  const validAuthModes: AccountAuthMode[] = ["auto", "bearer", "x-api-key"];
  const validModelsModes: AccountModelsMode[] = ["upstream", "static"];
  const authMode = validAuthModes.includes(a.authMode as AccountAuthMode) ? a.authMode as AccountAuthMode : undefined;
  const modelsMode = validModelsModes.includes(a.modelsMode as AccountModelsMode)
    ? a.modelsMode as AccountModelsMode
    : undefined;
  const userAgent = typeof a.userAgent === "string" && a.userAgent.trim() ? a.userAgent.trim() : undefined;
  const staticModels = Array.isArray(a.staticModels)
    ? Array.from(new Set(a.staticModels.map(String).map((m) => m.trim()).filter(Boolean)))
    : undefined;
  const groupId = typeof a.groupId === "string" && a.groupId.trim() ? a.groupId.trim() : null;
  return {
    id: String(a.id ?? randomUUID()),
    url: String(a.url ?? "").replace(/\/$/, ""),
    key: String(a.key ?? ""),
    label: String(a.label ?? a.url ?? ""),
    groupId,
    ...(authMode ? { authMode } : {}),
    ...(userAgent ? { userAgent } : {}),
    ...(modelsMode ? { modelsMode } : {}),
    ...(staticModels && staticModels.length > 0 ? { staticModels } : {}),
  };
}

const VALID_ROUTING_MODES: RoutingMode[] = ["inherit", "round-robin", "failover"];
const VALID_CACHE_MODES_INHERIT: CacheModeOrInherit[] = ["inherit", "none", "system-only", "system+rolling"];
const VALID_CACHE_TTLS_INHERIT: CacheTTLOrInherit[] = ["inherit", "5m", "1h"];

/** Normalize a stored/incoming access key, defaulting the per-key overrides to "inherit". */
function normalizeAccessKey(k: Partial<AccessKey>): AccessKey {
  const routingMode = VALID_ROUTING_MODES.includes(k.routingMode as RoutingMode)
    ? (k.routingMode as RoutingMode) : "inherit";
  const cacheMode = VALID_CACHE_MODES_INHERIT.includes(k.cacheMode as CacheModeOrInherit)
    ? (k.cacheMode as CacheModeOrInherit) : "inherit";
  const cacheTTL = VALID_CACHE_TTLS_INHERIT.includes(k.cacheTTL as CacheTTLOrInherit)
    ? (k.cacheTTL as CacheTTLOrInherit) : "inherit";
  return {
    id: String(k.id ?? randomUUID()),
    name: String(k.name ?? "未命名"),
    key: String(k.key ?? generateKey()),
    allowedUpstreams: Array.isArray(k.allowedUpstreams) ? k.allowedUpstreams.map(String) : null,
    createdAt: Number(k.createdAt ?? Date.now()),
    routingMode,
    cacheMode,
    cacheTTL,
  };
}

function loadAccountsFromEnv(): Account[] {
  const urls = process.env["UPSTREAM_URLS"];
  const keys = process.env["UPSTREAM_KEYS"];
  if (urls) {
    const urlList = urls.split(",").map((s) => s.trim()).filter(Boolean);
    const keyList = keys ? keys.split(",").map((s) => s.trim()) : [];
    return urlList.map((url, i) => ({
      id: randomUUID(),
      url: url.replace(/\/$/, ""),
      key: keyList[i] ?? "",
      label: `Account ${i + 1}`,
    }));
  }
  const url = process.env["UPSTREAM_URL"]?.replace(/\/$/, "");
  const key = process.env["UPSTREAM_KEY"];
  if (url && key) return [{ id: randomUUID(), url, key, label: "Default" }];
  return [];
}

/**
 * Normalize the global routing strategy to one of the two supported modes.
 * Legacy values (a pinned account id/url from the old "fixed account" feature)
 * collapse to "round-robin".
 */
function normalizeRoutingStrategy(v: unknown): RoutingStrategy {
  return v === "failover" ? "failover" : "round-robin";
}

function loadSettingsFromEnv(): Settings {
  const rawMode = process.env["CACHE_MODE"] ?? "none";
  const rawTTL = process.env["CACHE_TTL"] ?? "5m";
  const validModes: CacheMode[] = ["none", "system-only", "system+rolling"];
  const validTTLs: CacheTTL[] = ["5m", "1h"];
  return {
    cacheMode: validModes.includes(rawMode as CacheMode) ? (rawMode as CacheMode) : "none",
    cacheTTL: validTTLs.includes(rawTTL as CacheTTL) ? (rawTTL as CacheTTL) : "5m",
    routingStrategy: normalizeRoutingStrategy(process.env["ROUTING_STRATEGY"]),
  };
}

let accounts: Account[] = [];
let groups: Group[] = [];
let settings: Settings = loadSettingsFromEnv();
let accessKeys: AccessKey[] = [];
let statsMap = new Map<string, AccountStats>();

// ---- Failover routing state (in-memory, reset on restart) ----
// Default 1h: a failed/exhausted account usually stays bad for a while, and a short
// cooldown would route back to it too soon and fail again. Override via env if needed.
const FAILOVER_COOLDOWN_MS = Number(process.env["FAILOVER_COOLDOWN_MS"] ?? 3_600_000);
/** accountId -> epoch ms until which the account is skipped (set on failure). */
const cooldownUntil = new Map<string, number>();
/** keyId -> per-key routing cursor: round-robin index + failover sticky account. */
const keyRouting = new Map<string, { rrIndex: number; stickyId?: string }>();

function getKeyRouting(keyId: string): { rrIndex: number; stickyId?: string } {
  let r = keyRouting.get(keyId);
  if (!r) { r = { rrIndex: 0 }; keyRouting.set(keyId, r); }
  return r;
}

function isCoolingDown(accountId: string): boolean {
  const until = cooldownUntil.get(accountId);
  if (until === undefined) return false;
  if (Date.now() >= until) { cooldownUntil.delete(accountId); return false; }
  return true;
}

// ---- Boot: load disk snapshot if present, else fall back to env ----

function normalizeGroup(g: Partial<Group>): Group {
  return {
    id: String(g.id ?? randomUUID()),
    name: String(g.name ?? "未命名分组").trim() || "未命名分组",
  };
}

function applySnapshot(snap: Snapshot): void {
  accounts = (snap.accounts as Account[]).map(normalizeAccount);
  groups = Array.isArray(snap.groups) ? (snap.groups as Group[]).map(normalizeGroup) : [];
  accessKeys = (snap.accessKeys as AccessKey[]).map(normalizeAccessKey);
  if (snap.settings && typeof snap.settings === "object") {
    settings = { ...settings, ...(snap.settings as Partial<Settings>) };
    settings.routingStrategy = normalizeRoutingStrategy(settings.routingStrategy);
  }
  statsMap = new Map(Object.entries((snap.stats ?? {}) as Record<string, AccountStats>));
}

const initial = loadSnapshot();
if (initial) {
  applySnapshot(initial);
} else {
  accounts = loadAccountsFromEnv();
  if (accounts.length > 0) logger.info({ count: accounts.length }, "Accounts seeded from env (no state.json yet)");
}

if (accounts.length === 0) {
  logger.warn("No accounts configured — proxy will return 503");
} else {
  logger.info({ count: accounts.length }, "Accounts ready");
}
logger.info({ count: accessKeys.length }, "Access keys ready (managed via admin panel)");

function persist(): void {
  saveSnapshot({
    version: 1,
    accounts,
    accessKeys,
    settings,
    stats: Object.fromEntries(statsMap),
    groups,
  });
}

// Save once at boot to materialize the file when first run.
persist();

// ---------- Accounts ----------

export function getAccounts(): Account[] {
  return accounts.map((a) => ({ ...a, staticModels: a.staticModels ? [...a.staticModels] : undefined }));
}

export function addAccount(a: Partial<Account> & Pick<Account, "url" | "key">): void {
  accounts.push(normalizeAccount(a));
  persist();
}

export function removeAccount(idx: number): boolean {
  if (idx < 0 || idx >= accounts.length) return false;
  const removed = accounts[idx]!;
  accounts.splice(idx, 1);
  for (const k of accessKeys) {
    if (k.allowedUpstreams) {
      k.allowedUpstreams = k.allowedUpstreams.filter((u) => u !== removed.id && u !== removed.url);
    }
  }
  persist();
  return true;
}

export function updateAccount(idx: number, patch: Partial<Account>): boolean {
  const acc = accounts[idx];
  if (!acc) return false;
  const newUrl = (patch.url ?? acc.url).replace(/\/$/, "");
  if (newUrl !== acc.url) {
    for (const k of accessKeys) {
      if (k.allowedUpstreams) {
        k.allowedUpstreams = k.allowedUpstreams.map((u) => (u === acc.url ? newUrl : u));
      }
    }
  }
  accounts[idx] = normalizeAccount({ ...acc, ...patch, url: newUrl });
  persist();
  return true;
}

/** Resolve the candidate pool for a key's allowedUpstreams (id or legacy url match). */
function resolvePool(allowedUpstreams: string[] | null | undefined): Account[] {
  if (!Array.isArray(allowedUpstreams)) return accounts;
  return accounts.filter((a) => allowedUpstreams.includes(a.id) || allowedUpstreams.includes(a.url));
}

/** Number of accounts a key may route to — bounds failover retry attempts. */
export function accountPoolSize(key: AccessKey | null): number {
  return resolvePool(key?.allowedUpstreams ?? null).length;
}

export type EffectiveRoutingMode = "round-robin" | "failover";

/** Resolve a key's effective routing mode, folding "inherit" into the global strategy. */
export function getEffectiveRoutingMode(key: AccessKey | null): EffectiveRoutingMode {
  const mode = key?.routingMode ?? "inherit";
  if (mode === "round-robin") return "round-robin";
  if (mode === "failover") return "failover";
  // inherit → global strategy (round-robin | failover).
  return settings.routingStrategy;
}

/**
 * Pick the next upstream account for a given access key.
 * - round-robin: per-key rotating index, skipping cooling-down accounts.
 * - failover: reuse the sticky account while it's healthy; otherwise the first
 *   available (non-cooling) account, recorded as the new sticky.
 * Cooling-down accounts are skipped; if that empties the pool, cooldown is ignored
 * as a last resort rather than hard-failing.
 */
export function pickAccountForKey(key: AccessKey | null, exclude?: Set<string>): Account | null {
  let fullPool = resolvePool(key?.allowedUpstreams ?? null);
  if (exclude && exclude.size > 0) {
    fullPool = fullPool.filter((a) => !exclude.has(a.id));
  }
  if (fullPool.length === 0) return null;

  const mode = getEffectiveRoutingMode(key);

  const available = fullPool.filter((a) => !isCoolingDown(a.id));
  const pool = available.length > 0 ? available : fullPool;
  const keyId = key?.id ?? "__anon__";

  if (mode === "failover") {
    const routing = getKeyRouting(keyId);
    if (routing.stickyId) {
      const sticky = pool.find((a) => a.id === routing.stickyId);
      if (sticky) return sticky;
    }
    const next = pool[0]!;
    routing.stickyId = next.id;
    return next;
  }

  // round-robin
  const routing = getKeyRouting(keyId);
  const acc = pool[routing.rrIndex % pool.length]!;
  routing.rrIndex++;
  return acc;
}

/** Mark an account as temporarily unavailable (failover cooldown) and clear any sticky pointing to it. */
export function reportAccountFailure(accountId: string): void {
  cooldownUntil.set(accountId, Date.now() + FAILOVER_COOLDOWN_MS);
  for (const r of keyRouting.values()) {
    if (r.stickyId === accountId) delete r.stickyId;
  }
}

/** Active cooldowns: accountId -> remaining milliseconds. Expired entries are pruned. */
export function getCooldowns(): Record<string, number> {
  const now = Date.now();
  const out: Record<string, number> = {};
  for (const [id, until] of cooldownUntil.entries()) {
    if (until <= now) { cooldownUntil.delete(id); continue; }
    out[id] = until - now;
  }
  return out;
}

/** Manually clear an account's cooldown (admin "recover now"). Returns true if one was cleared. */
export function clearCooldown(accountId: string): boolean {
  return cooldownUntil.delete(accountId);
}

/** Resolve the cache settings for a request: per-key override wins, else global default. */
export function resolveCacheForKey(key: AccessKey | null): ResolvedCache {
  const mode = key?.cacheMode && key.cacheMode !== "inherit" ? key.cacheMode : settings.cacheMode;
  const ttl = key?.cacheTTL && key.cacheTTL !== "inherit" ? key.cacheTTL : settings.cacheTTL;
  return { cacheMode: mode, cacheTTL: ttl };
}

// ---------- Settings ----------

export function getSettings(): Settings {
  return { ...settings };
}

export function updateSettings(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch };
  if (patch.routingStrategy !== undefined) {
    settings.routingStrategy = normalizeRoutingStrategy(patch.routingStrategy);
  }
  persist();
}

// ---------- Access Keys ----------

export function getAccessKeys(): AccessKey[] {
  return accessKeys.map((k) => ({ ...k }));
}

export function findAccessKey(token: string): AccessKey | null {
  if (!token) return null;
  return accessKeys.find((k) => k.key === token) ?? null;
}

function generateKey(): string {
  return "sk-proxy-" + randomBytes(24).toString("base64url");
}

export interface CreateKeyInput {
  name: string;
  key?: string;
  allowedUpstreams?: string[] | null;
  routingMode?: RoutingMode;
  cacheMode?: CacheModeOrInherit;
  cacheTTL?: CacheTTLOrInherit;
}

export function addAccessKey(input: CreateKeyInput): AccessKey {
  const entry = normalizeAccessKey({
    id: randomUUID(),
    name: input.name.trim() || "未命名密钥",
    key: input.key?.trim() || generateKey(),
    allowedUpstreams: input.allowedUpstreams ?? null,
    createdAt: Date.now(),
    routingMode: input.routingMode,
    cacheMode: input.cacheMode,
    cacheTTL: input.cacheTTL,
  });
  accessKeys.push(entry);
  persist();
  return entry;
}

export function updateAccessKey(
  id: string,
  patch: Partial<Pick<AccessKey, "name" | "allowedUpstreams" | "routingMode" | "cacheMode" | "cacheTTL">>,
): boolean {
  const k = accessKeys.find((x) => x.id === id);
  if (!k) return false;
  if (patch.name !== undefined) k.name = patch.name.trim() || k.name;
  if (patch.allowedUpstreams !== undefined) k.allowedUpstreams = patch.allowedUpstreams;
  if (patch.routingMode !== undefined && VALID_ROUTING_MODES.includes(patch.routingMode)) {
    k.routingMode = patch.routingMode;
  }
  if (patch.cacheMode !== undefined && VALID_CACHE_MODES_INHERIT.includes(patch.cacheMode)) {
    k.cacheMode = patch.cacheMode;
  }
  if (patch.cacheTTL !== undefined && VALID_CACHE_TTLS_INHERIT.includes(patch.cacheTTL)) {
    k.cacheTTL = patch.cacheTTL;
  }
  persist();
  return true;
}

// ---------- Groups (UI-only labels, do not affect routing) ----------

export function getGroups(): Group[] {
  return groups.map((g) => ({ ...g }));
}

export function addGroup(name: string): Group {
  const entry = normalizeGroup({ name });
  groups.push(entry);
  persist();
  return entry;
}

export function updateGroup(id: string, name: string): boolean {
  const g = groups.find((x) => x.id === id);
  if (!g) return false;
  const trimmed = name.trim();
  if (trimmed) g.name = trimmed;
  persist();
  return true;
}

/** Remove a group; member accounts are kept but reset to ungrouped (groupId=null). */
export function removeGroup(id: string): boolean {
  const before = groups.length;
  groups = groups.filter((g) => g.id !== id);
  if (groups.length === before) return false;
  for (const a of accounts) {
    if (a.groupId === id) a.groupId = null;
  }
  persist();
  return true;
}

export function removeAccessKey(id: string): boolean {
  const before = accessKeys.length;
  accessKeys = accessKeys.filter((k) => k.id !== id);
  const changed = accessKeys.length < before;
  if (changed) persist();
  return changed;
}

// ---------- Stats ----------

function emptyStats(): AccountStats {
  return { requests: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheHitTokens: 0 };
}

export function recordStats(url: string, patch: Partial<AccountStats>): void {
  const existing = statsMap.get(url) ?? emptyStats();
  statsMap.set(url, {
    requests: existing.requests + (patch.requests ?? 0),
    inputTokens: existing.inputTokens + (patch.inputTokens ?? 0),
    outputTokens: existing.outputTokens + (patch.outputTokens ?? 0),
    cacheWriteTokens: existing.cacheWriteTokens + (patch.cacheWriteTokens ?? 0),
    cacheHitTokens: existing.cacheHitTokens + (patch.cacheHitTokens ?? 0),
  });
  // Stats persisted lazily — see persistStatsSoon below.
  persistStatsSoon();
}

let statsPersistTimer: NodeJS.Timeout | null = null;
function persistStatsSoon(): void {
  if (statsPersistTimer) return;
  statsPersistTimer = setTimeout(() => {
    statsPersistTimer = null;
    persist();
  }, 5_000);
}

export function getStats(): Record<string, AccountStats & { label: string; groupId: string | null }> {
  const result: Record<string, AccountStats & { label: string; groupId: string | null }> = {};
  for (const acc of accounts) {
    result[acc.id] = {
      ...(statsMap.get(acc.id) ?? statsMap.get(acc.url) ?? emptyStats()),
      label: acc.label,
      groupId: acc.groupId ?? null,
    };
  }
  return result;
}

export function resetStats(): void {
  statsMap.clear();
  persist();
}

// ---------- Export / Import ----------

export interface ExportPayload {
  version: 1;
  exportedAt: number;
  accounts: Account[];
  accessKeys: AccessKey[];
  settings: Settings;
  stats: Record<string, AccountStats>;
  groups: Group[];
}

export function exportAll(): ExportPayload {
  return {
    version: 1,
    exportedAt: Date.now(),
    accounts: getAccounts(),
    accessKeys: getAccessKeys(),
    settings: getSettings(),
    stats: Object.fromEntries(statsMap),
    groups: getGroups(),
  };
}

export interface ImportOptions {
  /** If true, merge into existing state. If false (default), replace everything. */
  merge?: boolean;
}

export interface ImportResult {
  ok: true;
  accountsAdded: number;
  keysAdded: number;
}

export function importAll(payload: unknown, opts: ImportOptions = {}): ImportResult {
  const data = payload as Partial<ExportPayload>;
  if (!data || typeof data !== "object") throw new Error("payload 必须是对象");
  if (data.version !== 1) throw new Error(`不支持的版本：${String(data.version)}`);

  const incomingAccounts: Account[] = Array.isArray(data.accounts)
    ? data.accounts.map(normalizeAccount).filter((a) => a.url && a.key)
    : [];

  const incomingKeys: AccessKey[] = Array.isArray(data.accessKeys)
    ? data.accessKeys.map(normalizeAccessKey)
    : [];

  const incomingGroups: Group[] = Array.isArray(data.groups)
    ? data.groups.map(normalizeGroup)
    : [];

  const incomingSettings = (data.settings && typeof data.settings === "object")
    ? data.settings as Partial<Settings>
    : null;

  let added = { accounts: 0, keys: 0 };

  if (opts.merge) {
    for (const a of incomingAccounts) {
      if (!accounts.some((x) => x.id === a.id || (x.url === a.url && x.key === a.key))) {
        accounts.push(a);
        added.accounts++;
      }
    }
    for (const k of incomingKeys) {
      if (!accessKeys.some((x) => x.key === k.key)) {
        accessKeys.push(k);
        added.keys++;
      }
    }
    for (const g of incomingGroups) {
      if (!groups.some((x) => x.id === g.id || x.name === g.name)) groups.push(g);
    }
    if (incomingSettings) settings = { ...settings, ...incomingSettings };
  } else {
    accounts = incomingAccounts;
    accessKeys = incomingKeys;
    groups = incomingGroups;
    if (incomingSettings) settings = { ...settings, ...incomingSettings };
    if (data.stats && typeof data.stats === "object") {
      statsMap = new Map(Object.entries(data.stats as Record<string, AccountStats>));
    }
    added = { accounts: incomingAccounts.length, keys: incomingKeys.length };
  }

  persist();
  return { ok: true, accountsAdded: added.accounts, keysAdded: added.keys };
}
