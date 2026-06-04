import { Router } from "express";
import {
  getAccounts, addAccount, removeAccount, updateAccount,
  getGroups, addGroup, updateGroup, removeGroup,
  getCooldowns, clearCooldown,
  getSettings, updateSettings,
  getStats, resetStats,
  exportAll, importAll,
  type Account, type Settings, type RoutingStrategy,
} from "../lib/state";

const router = Router();

const ROUTING_STRATEGIES: RoutingStrategy[] = ["round-robin", "failover"];

router.get("/accounts", (_req, res) => {
  const accounts = getAccounts().map((a, i) => ({
    index: i,
    id: a.id,
    url: a.url,
    label: a.label,
    keyHint: a.key.length > 4 ? `****${a.key.slice(-4)}` : "****",
    authMode: a.authMode ?? "auto",
    userAgent: a.userAgent ?? "",
    modelsMode: a.modelsMode ?? "upstream",
    staticModels: a.staticModels ?? [],
    groupId: a.groupId ?? null,
  }));
  res.json(accounts);
});

router.post("/accounts", (req, res) => {
  const body = req.body as Partial<Account>;
  if (!body.url || !body.key) {
    res.status(400).json({ error: "url and key are required" });
    return;
  }
  addAccount({
    url: body.url,
    key: body.key,
    label: body.label || body.url,
    authMode: body.authMode,
    userAgent: body.userAgent,
    modelsMode: body.modelsMode,
    staticModels: body.staticModels,
    groupId: body.groupId ?? null,
  });
  res.json({ ok: true });
});

router.patch("/accounts/:index", (req, res) => {
  const idx = parseInt(req.params["index"] ?? "", 10);
  if (isNaN(idx)) { res.status(400).json({ error: "invalid index" }); return; }
  const ok = updateAccount(idx, req.body as Partial<Account>);
  if (!ok) { res.status(404).json({ error: "account not found" }); return; }
  res.json({ ok: true });
});

router.delete("/accounts/:index", (req, res) => {
  const idx = parseInt(req.params["index"] ?? "", 10);
  if (isNaN(idx)) { res.status(400).json({ error: "invalid index" }); return; }
  const ok = removeAccount(idx);
  if (!ok) { res.status(404).json({ error: "account not found" }); return; }
  res.json({ ok: true });
});

// ---------- Groups (UI-only labels) ----------

router.get("/groups", (_req, res) => {
  res.json(getGroups());
});

router.post("/groups", (req, res) => {
  const body = req.body as { name?: string };
  if (!body.name?.trim()) { res.status(400).json({ error: "name 必填" }); return; }
  res.json(addGroup(body.name));
});

router.patch("/groups/:id", (req, res) => {
  const id = req.params["id"]!;
  const body = req.body as { name?: string };
  if (!body.name?.trim()) { res.status(400).json({ error: "name 必填" }); return; }
  const ok = updateGroup(id, body.name);
  if (!ok) { res.status(404).json({ error: "分组不存在" }); return; }
  res.json({ ok: true });
});

router.delete("/groups/:id", (req, res) => {
  const id = req.params["id"]!;
  const ok = removeGroup(id);
  if (!ok) { res.status(404).json({ error: "分组不存在" }); return; }
  res.json({ ok: true });
});

router.get("/settings", (_req, res) => {
  res.json(getSettings());
});

router.put("/settings", (req, res) => {
  const body = req.body as Partial<Settings>;
  if (body.routingStrategy !== undefined && !ROUTING_STRATEGIES.includes(body.routingStrategy)) {
    res.status(400).json({ error: "routingStrategy 必须是 round-robin / failover 之一" });
    return;
  }
  updateSettings(body);
  res.json(getSettings());
});

// ---------- Failover cooldowns ----------

router.get("/cooldowns", (_req, res) => {
  res.json(getCooldowns());
});

router.post("/accounts/:index/clear-cooldown", (req, res) => {
  const idx = parseInt(req.params["index"] ?? "", 10);
  if (isNaN(idx)) { res.status(400).json({ error: "invalid index" }); return; }
  const acc = getAccounts()[idx];
  if (!acc) { res.status(404).json({ error: "account not found" }); return; }
  clearCooldown(acc.id);
  res.json({ ok: true });
});

// ---------- Account connectivity test ----------

router.post("/accounts/:index/test", async (req, res) => {
  const idx = parseInt(req.params["index"] ?? "", 10);
  if (isNaN(idx)) { res.status(400).json({ error: "invalid index" }); return; }
  const acc = getAccounts()[idx];
  if (!acc) { res.status(404).json({ error: "account not found" }); return; }

  const started = Date.now();
  try {
    const result = await testAccount(acc);
    res.json({ ...result, elapsedMs: Date.now() - started });
  } catch (err) {
    res.json({ ok: false, error: (err as Error).message, elapsedMs: Date.now() - started });
  }
});

router.get("/stats", (_req, res) => {
  res.json(getStats());
});

router.post("/stats/reset", (_req, res) => {
  resetStats();
  res.json({ ok: true });
});

router.get("/export", (_req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="proxy-backup-${new Date().toISOString().slice(0, 10)}.json"`,
  );
  res.send(JSON.stringify(exportAll(), null, 2));
});

router.post("/import", (req, res) => {
  try {
    const merge = req.query["merge"] === "true";
    const result = importAll(req.body, { merge });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- Account connectivity test helper ----------

interface TestResult {
  ok: boolean;
  status?: number;
  error?: string;
  modelCount?: number;
}

/**
 * Probe an account with a lightweight, token-free GET /v1/models request — the same
 * endpoint keepalive uses. Confirms the URL is reachable AND the upstream key is
 * accepted (401/403 ⇒ bad key) without spending any tokens or guessing the chat
 * endpoint shape. A 10s timeout guards against hung upstreams.
 */
async function testAccount(acc: Account): Promise<TestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    // Mirror proxy.ts auth selection: Anthropic-style accounts use x-api-key.
    const headers: Record<string, string> = {};
    if (acc.authMode === "x-api-key") {
      headers["x-api-key"] = acc.key;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers["authorization"] = `Bearer ${acc.key}`;
    }
    if (acc.userAgent) headers["user-agent"] = acc.userAgent;

    const resp = await fetch(`${acc.url}/v1/models`, { method: "GET", headers, signal: controller.signal });
    if (!resp.ok) {
      let detail = "";
      try { detail = (await resp.text()).slice(0, 200); } catch { /* ignore */ }
      return { ok: false, status: resp.status, error: detail || `HTTP ${resp.status}` };
    }
    let modelCount: number | undefined;
    try {
      const data = await resp.json() as { data?: unknown[] };
      if (Array.isArray(data.data)) modelCount = data.data.length;
    } catch { /* non-JSON 200 still counts as reachable */ }
    return { ok: true, status: resp.status, modelCount };
  } catch (err) {
    const e = err as Error;
    return { ok: false, error: e.name === "AbortError" ? "请求超时（10s）" : e.message };
  } finally {
    clearTimeout(timer);
  }
}

export default router;
