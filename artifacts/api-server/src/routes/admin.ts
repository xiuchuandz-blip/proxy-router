import { Router } from "express";
import {
  getAccounts, addAccount, removeAccount, updateAccount,
  getGroups, addGroup, updateGroup, removeGroup,
  getSettings, updateSettings,
  getStats, resetStats,
  exportAll, importAll,
  type Account, type Settings,
} from "../lib/state";

const router = Router();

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
  updateSettings(req.body as Partial<Settings>);
  res.json(getSettings());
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

export default router;
