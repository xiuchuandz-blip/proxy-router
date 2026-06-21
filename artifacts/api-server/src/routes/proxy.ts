import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { Readable } from "stream";
import { logger } from "../lib/logger";
import {
  pickAccountForKey, reportAccountFailure, resolveCacheForKey, getEffectiveRoutingMode,
  accountPoolSize, findAccessKey,
  type Account, type AccessKey, type ResolvedCache,
} from "../lib/state";
import { injectCacheControl, buildCacheHeaders } from "../lib/cache";
import { createStatsInterceptor, extractFromJson } from "../lib/stats-interceptor";

const router: IRouter = Router();

/**
 * Aggregate OpenAI-format SSE stream into a single ChatCompletion JSON response.
 * Used when we force stream:true upstream to avoid upstream nginx 504 on long
 * non-streaming requests, then reassemble the result for the non-streaming client.
 */
async function aggregateSSEResponse(
  body: ReadableStream<Uint8Array>,
): Promise<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  let id = "";
  let model = "";
  const contentParts: string[] = [];
  const reasoningParts: string[] = [];
  const toolCalls = new Map<number, { id?: string; type: string; function: { name: string; arguments: string } }>();
  let finishReason = "stop";
  let usage: Record<string, number> | null = null;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === "[DONE]") continue;

      try {
        const data = JSON.parse(dataStr) as Record<string, unknown>;
        if (data["id"]) id = data["id"] as string;
        if (data["model"]) model = data["model"] as string;

        // Capture top-level usage whenever it appears (latest non-empty wins).
        // OpenAI w/ include_usage sends it in a dedicated trailing chunk with
        // empty choices, but many OpenAI-compatible upstreams (DeepSeek, Qwen,
        // various relays) attach it to the final content chunk that still has a
        // non-empty choices array — keying off empty-choices alone dropped it.
        const u = data["usage"] as Record<string, number> | undefined;
        if (u && Object.keys(u).length > 0) usage = u;
        if (u && (!data["choices"] || (data["choices"] as unknown[]).length === 0)) {
          continue;
        }

        const choices = data["choices"] as Array<Record<string, unknown>> | undefined;
        if (!choices?.length) continue;
        const choice = choices[0];
        const delta = (choice["delta"] ?? {}) as Record<string, unknown>;

        if (choice["finish_reason"]) finishReason = choice["finish_reason"] as string;
        if (choice["usage"]) usage = choice["usage"] as Record<string, number>;

        if (delta["content"]) contentParts.push(delta["content"] as string);
        if (delta["reasoning_content"]) reasoningParts.push(delta["reasoning_content"] as string);

        if (delta["tool_calls"]) {
          for (const tc of delta["tool_calls"] as Array<Record<string, unknown>>) {
            const idx = tc["index"] as number;
            if (!toolCalls.has(idx)) {
              toolCalls.set(idx, { type: "function", function: { name: "", arguments: "" } });
            }
            const existing = toolCalls.get(idx)!;
            if (tc["id"]) existing.id = tc["id"] as string;
            const fn = tc["function"] as Record<string, string> | undefined;
            if (fn?.["name"]) existing.function.name = fn["name"];
            if (fn?.["arguments"]) existing.function.arguments += fn["arguments"];
          }
        }
      } catch { /* skip unparseable */ }
    }
  }

  const message: Record<string, unknown> = { role: "assistant" };
  const content = contentParts.join("") || null;
  if (content !== null) message["content"] = content;
  else message["content"] = null;
  const reasoning = reasoningParts.join("") || null;
  if (reasoning !== null) message["reasoning_content"] = reasoning;

  if (toolCalls.size > 0) {
    message["tool_calls"] = [...toolCalls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => {
        if (!v.id) v.id = `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
        return v;
      });
    finishReason = "tool_calls";
  }

  const response: Record<string, unknown> = {
    id: id || `chatcmpl-${crypto.randomUUID().replace(/-/g, "")}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: finishReason }],
  };
  if (usage) response["usage"] = usage;

  return response;
}

function checkAccessKey(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers["authorization"] ?? "";
  const token = (Array.isArray(auth) ? auth[0] ?? "" : auth);
  const value = token.startsWith("Bearer ") ? token.slice(7).trim() : token.trim();
  const apiKey = req.headers["x-api-key"];
  const apiKeyValue = (Array.isArray(apiKey) ? apiKey[0] ?? "" : apiKey ?? "").trim();

  const matched = findAccessKey(value) ?? findAccessKey(apiKeyValue);
  if (!matched) {
    res.status(401).json({ error: "Unauthorized: invalid or missing API key" });
    return;
  }
  res.locals["accessKey"] = matched;
  next();
}

/** Upstream status codes that mark an account temporarily unavailable in failover mode. */
function isFailoverStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 401 || status === 403 || status === 402;
}

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailers", "transfer-encoding", "upgrade", "host", "expect",
]);

// undici (Node fetch) auto-decompresses the upstream body, so upstreamRes.body
// is already plaintext. Forwarding the upstream's content-encoding/content-length
// would tell the client to gunzip plaintext (Z_DATA_ERROR) or read a wrong length.
const STRIP_RESPONSE_HEADERS = new Set(["content-encoding", "content-length"]);

const CLIENT_AUTH_HEADERS = new Set(["authorization", "x-api-key"]);

const REVEALING_HEADERS = new Set([
  "openai-organization", "openai-processing-ms", "openai-version", "openai-model",
  "anthropic-ratelimit-input-tokens-limit", "anthropic-ratelimit-input-tokens-remaining",
  "anthropic-ratelimit-input-tokens-reset", "anthropic-ratelimit-output-tokens-limit",
  "anthropic-ratelimit-output-tokens-remaining", "anthropic-ratelimit-output-tokens-reset",
  "anthropic-ratelimit-requests-limit", "anthropic-ratelimit-requests-remaining",
  "anthropic-ratelimit-requests-reset", "x-ratelimit-limit-requests", "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-requests", "x-ratelimit-remaining-tokens",
  "x-ratelimit-reset-requests", "x-ratelimit-reset-tokens",
  "x-request-id", "x-envoy-upstream-service-time", "x-robots-tag", "replit-cluster",
]);

function staticModelsResponse(account: Account): { object: "list"; data: Array<Record<string, unknown>> } {
  const models = account.staticModels?.length ? account.staticModels : [];
  return {
    object: "list",
    data: models.map((id) => ({
      id,
      object: "model",
      created: Math.floor(Date.now() / 1000),
      owned_by: "custom",
    })),
  };
}

function useXApiKeyAuth(account: Account, req: Request): boolean {
  if (account.authMode === "x-api-key") return true;
  if (account.authMode === "bearer") return false;
  const path = req.path.replace(/\/+$/, "");
  return path === "/messages" || path === "/messages/count_tokens";
}

/** Build the upstream fetch headers + body for a given account. */
function buildUpstreamRequest(
  req: Request,
  account: Account,
  cache: ResolvedCache,
): { headers: Record<string, string>; body: string | undefined } {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    // content-encoding/content-length are dropped: the body is always re-serialized
    // as plain JSON below, so the client's original values no longer apply.
    if (!HOP_BY_HOP.has(lower) && !CLIENT_AUTH_HEADERS.has(lower)
        && lower !== "content-encoding" && lower !== "content-length") {
      headers[k] = Array.isArray(v) ? v.join(", ") : (v ?? "");
    }
  }
  if (useXApiKeyAuth(account, req)) {
    headers["x-api-key"] = account.key;
    if (!headers["anthropic-version"]) headers["anthropic-version"] = "2023-06-01";
  } else {
    headers["authorization"] = `Bearer ${account.key}`;
  }
  if (account.userAgent) headers["user-agent"] = account.userAgent;
  Object.assign(headers, buildCacheHeaders(headers, cache));

  let body: string | undefined;
  if (req.method !== "GET" && req.method !== "HEAD" && req.body && Object.keys(req.body).length > 0) {
    const processedBody = injectCacheControl(req.body, cache);
    body = JSON.stringify(processedBody);
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(body));
  }
  return { headers, body };
}

router.use("/v1", checkAccessKey, async (req: Request, res: Response) => {
  const accessKey = res.locals["accessKey"] as AccessKey;
  const cache = resolveCacheForKey(accessKey);
  const failoverEnabled = getEffectiveRoutingMode(accessKey) === "failover";
  const qs = req.url.includes("?") ? "?" + req.url.split("?").slice(1).join("?") : "";
  const normalizedPath = req.path.replace(/\/+$/, "") || "/";
  const isChatCompletions = req.method === "POST" && normalizedPath === "/chat/completions";
  const originalStream = !!req.body?.stream;
  const forceStream = isChatCompletions && !originalStream;
  if (forceStream && req.body) {
    req.body.stream = true;
    req.body.stream_options = { include_usage: true };
  }
  const isStreaming = !!req.body?.stream;
  const isStaticModels = req.method === "GET" && normalizedPath === "/models";

  // In failover mode, retry the next candidate account on failure within this same
  // request. Other modes pick once. The pool size bounds the attempts either way.
  const maxAttempts = failoverEnabled ? Math.max(1, accountPoolSize(accessKey)) : 1;
  const tried = new Set<string>();
  let lastError: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // Exclude already-tried accounts so failover advances even when every
    // candidate is in cooldown (pickAccountForKey's last-resort fallback would
    // otherwise keep returning the same first account).
    const account = pickAccountForKey(accessKey, tried);
    if (!account) {
      // No (further) distinct candidate available.
      break;
    }
    tried.add(account.id);

    // Static models list is served locally, no upstream call (no failover needed).
    if (isStaticModels && account.modelsMode === "static") {
      res.json(staticModelsResponse(account));
      return;
    }

    const targetUrl = `${account.url}/v1${req.path}${qs}`;
    const { headers, body } = buildUpstreamRequest(req, account, cache);

    logger.info(
      { method: req.method, target: targetUrl, account: account.label, attempt: attempt + 1 },
      "Proxying request",
    );

    let upstreamRes: globalThis.Response;
    try {
      upstreamRes = await fetch(targetUrl, {
        method: req.method,
        headers,
        body,
        // @ts-ignore — Node 22+ fetch option
        duplex: "half",
      });
    } catch (err) {
      lastError = err;
      logger.error({ err, account: account.label }, "Proxy fetch error");
      if (failoverEnabled) {
        reportAccountFailure(account.id);
        continue; // try next account
      }
      break;
    }

    // In failover mode, a "bad" status means this account is unavailable — try the next.
    if (failoverEnabled && isFailoverStatus(upstreamRes.status) && attempt < maxAttempts - 1) {
      logger.warn(
        { status: upstreamRes.status, account: account.label },
        "Upstream returned failover status, trying next account",
      );
      // Drain/cancel the discarded response body so the underlying connection is
      // released instead of leaking until GC.
      try { await upstreamRes.body?.cancel(); } catch { /* already closed */ }
      reportAccountFailure(account.id);
      lastError = new Error(`Upstream ${account.label} returned ${upstreamRes.status}`);
      continue;
    }

    res.status(upstreamRes.status);
    for (const [k, v] of upstreamRes.headers.entries()) {
      const lower = k.toLowerCase();
      if (!HOP_BY_HOP.has(lower) && !REVEALING_HEADERS.has(lower)
          && !STRIP_RESPONSE_HEADERS.has(lower) && !lower.startsWith("x-ratelimit")) {
        res.setHeader(k, v);
      }
    }
    res.setHeader("server", "nginx");

    if (upstreamRes.body && forceStream) {
      try {
        const aggregated = await aggregateSSEResponse(upstreamRes.body);
        if (!aggregated["usage"]) {
          // The upstream returned a stream with no usage chunk despite our
          // stream_options.include_usage. Token stats will be 0 for this
          // request (only the request count is recorded). Logged so the
          // upstream's behaviour is visible without a test request.
          logger.warn(
            { account: account.label, finishReason: (aggregated["choices"] as Array<Record<string, unknown>>)?.[0]?.["finish_reason"] },
            "Aggregated non-stream response has no usage — upstream ignored include_usage",
          );
        }
        const jsonStr = JSON.stringify(aggregated);
        // Record stats directly: a Transform's flush() only fires when its
        // output is consumed, but here we send jsonStr straight to res, so the
        // interceptor stream would never flush. Call the extractor inline.
        extractFromJson(jsonStr, account.id);
        res.removeHeader("content-type");
        res.setHeader("content-type", "application/json");
        res.send(jsonStr);
      } catch (err) {
        logger.error({ err, account: account.label }, "SSE aggregation failed");
        if (!res.headersSent) {
          res.status(502).json({ error: "Failed to aggregate upstream streaming response" });
        }
      }
    } else if (upstreamRes.body) {
      const interceptor = createStatsInterceptor(account.id, isStreaming);
      Readable.fromWeb(upstreamRes.body as import("stream/web").ReadableStream<Uint8Array>)
        .pipe(interceptor)
        .pipe(res);
    } else {
      res.end();
    }
    return; // success — done
  }

  // Exhausted all candidates (or none available).
  if (!res.headersSent) {
    if (tried.size === 0) {
      res.status(503).json({
        error: Array.isArray(accessKey?.allowedUpstreams)
          ? "No upstream account available for this key"
          : "Proxy not configured: no accounts available",
      });
    } else {
      logger.error({ tried: tried.size, err: lastError }, "All upstream candidates failed");
      res.status(502).json({ error: "Bad gateway: all upstream accounts failed" });
    }
  }
});

export default router;
