import { Router, type IRouter } from "express";
import {
  getAccessKeys, addAccessKey, updateAccessKey, removeAccessKey,
  type RoutingMode, type CacheModeOrInherit, type CacheTTLOrInherit,
} from "../lib/state";

const router: IRouter = Router();

const ROUTING_MODES: RoutingMode[] = ["inherit", "round-robin", "failover"];
const CACHE_MODES: CacheModeOrInherit[] = ["inherit", "none", "system-only", "system+rolling"];
const CACHE_TTLS: CacheTTLOrInherit[] = ["inherit", "5m", "1h"];

/** Validate allowedUpstreams: must be null or an array of unique strings. */
function normalizeAllowed(v: unknown): { ok: true; value: string[] | null } | { ok: false; error: string } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (!Array.isArray(v)) return { ok: false, error: "allowedUpstreams 必须是数组或 null" };
  for (const item of v) {
    if (typeof item !== "string") return { ok: false, error: "allowedUpstreams 数组元素必须是字符串" };
  }
  return { ok: true, value: Array.from(new Set(v as string[])) };
}

/** Validate an enum-style per-key field; undefined passes through (means "not provided"). */
function validateEnum<T extends string>(
  v: unknown, valid: T[], fieldName: string,
): { ok: true; value: T | undefined } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, value: undefined };
  if (typeof v === "string" && valid.includes(v as T)) return { ok: true, value: v as T };
  return { ok: false, error: `${fieldName} 必须是 ${valid.join(" / ")} 之一` };
}

router.get("/", (_req, res) => {
  res.json(getAccessKeys());
});

router.post("/", (req, res) => {
  const body = req.body as {
    name?: string;
    key?: string;
    allowedUpstreams?: string[] | null;
    routingMode?: unknown;
    cacheMode?: unknown;
    cacheTTL?: unknown;
  };
  if (!body.name?.trim()) {
    res.status(400).json({ error: "name 必填" });
    return;
  }
  const norm = normalizeAllowed(body.allowedUpstreams);
  if (!norm.ok) { res.status(400).json({ error: norm.error }); return; }
  const rm = validateEnum(body.routingMode, ROUTING_MODES, "routingMode");
  if (!rm.ok) { res.status(400).json({ error: rm.error }); return; }
  const cm = validateEnum(body.cacheMode, CACHE_MODES, "cacheMode");
  if (!cm.ok) { res.status(400).json({ error: cm.error }); return; }
  const ct = validateEnum(body.cacheTTL, CACHE_TTLS, "cacheTTL");
  if (!ct.ok) { res.status(400).json({ error: ct.error }); return; }
  const created = addAccessKey({
    name: body.name,
    key: body.key,
    allowedUpstreams: norm.value,
    routingMode: rm.value,
    cacheMode: cm.value,
    cacheTTL: ct.value,
  });
  res.json(created);
});

router.patch("/:id", (req, res) => {
  const id = req.params["id"]!;
  const body = req.body as {
    name?: string;
    allowedUpstreams?: string[] | null;
    routingMode?: unknown;
    cacheMode?: unknown;
    cacheTTL?: unknown;
  };
  const patch: {
    name?: string;
    allowedUpstreams?: string[] | null;
    routingMode?: RoutingMode;
    cacheMode?: CacheModeOrInherit;
    cacheTTL?: CacheTTLOrInherit;
  } = {};
  if (body.name !== undefined) patch.name = body.name;
  if (body.allowedUpstreams !== undefined) {
    const norm = normalizeAllowed(body.allowedUpstreams);
    if (!norm.ok) { res.status(400).json({ error: norm.error }); return; }
    patch.allowedUpstreams = norm.value;
  }
  if (body.routingMode !== undefined) {
    const rm = validateEnum(body.routingMode, ROUTING_MODES, "routingMode");
    if (!rm.ok) { res.status(400).json({ error: rm.error }); return; }
    patch.routingMode = rm.value;
  }
  if (body.cacheMode !== undefined) {
    const cm = validateEnum(body.cacheMode, CACHE_MODES, "cacheMode");
    if (!cm.ok) { res.status(400).json({ error: cm.error }); return; }
    patch.cacheMode = cm.value;
  }
  if (body.cacheTTL !== undefined) {
    const ct = validateEnum(body.cacheTTL, CACHE_TTLS, "cacheTTL");
    if (!ct.ok) { res.status(400).json({ error: ct.error }); return; }
    patch.cacheTTL = ct.value;
  }
  const ok = updateAccessKey(id, patch);
  if (!ok) { res.status(404).json({ error: "密钥不存在" }); return; }
  res.json({ ok: true });
});

router.delete("/:id", (req, res) => {
  const id = req.params["id"]!;
  const ok = removeAccessKey(id);
  if (!ok) { res.status(404).json({ error: "密钥不存在" }); return; }
  res.json({ ok: true });
});

export default router;
