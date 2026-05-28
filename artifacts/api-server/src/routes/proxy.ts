import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { Readable } from "stream";
import { logger } from "../lib/logger";
import {
  getNextAccount, findAccessKey,
  type Account, type AccessKey,
} from "../lib/state";
import { injectCacheControl, buildCacheHeaders } from "../lib/cache";
import { createStatsInterceptor } from "../lib/stats-interceptor";
import {
  applyAnthropicHeaders,
  estimateAnthropicInputTokens,
  prepareAnthropicMessagesBody,
  shouldUseAnthropicUpstreamAuth,
} from "../lib/anthropic";

const router: IRouter = Router();

function getHeaderValue(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] ?? "" : value ?? "").trim();
}

function getBearerToken(header: string): string {
  return header.startsWith("Bearer ") ? header.slice(7).trim() : header.trim();
}

function checkAccessKey(req: Request, res: Response, next: NextFunction) {
  const bearerToken = getBearerToken(getHeaderValue(req.headers["authorization"]));
  const apiKeyToken = getHeaderValue(req.headers["x-api-key"]);

  const matched = findAccessKey(bearerToken) ?? findAccessKey(apiKeyToken);
  if (!matched) {
    res.status(401).json({ error: "Unauthorized: invalid or missing API key" });
    return;
  }
  res.locals["accessKey"] = matched;
  next();
}

function pickAccount(_req: Request, res: Response, next: NextFunction) {
  const matched = res.locals["accessKey"] as AccessKey | undefined;
  const account = getNextAccount(matched?.allowedUpstreams ?? null);
  if (!account) {
    res.status(503).json({
      error: Array.isArray(matched?.allowedUpstreams)
        ? "No upstream account available for this key"
        : "Proxy not configured: no accounts available",
    });
    return;
  }
  res.locals["account"] = account;
  next();
}

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailers", "transfer-encoding", "upgrade", "host", "expect",
]);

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

router.post("/v1/messages/count_tokens", checkAccessKey, (req: Request, res: Response) => {
  res.json({ input_tokens: estimateAnthropicInputTokens(req.body) });
});

function shouldUseXApiKey(account: Account, defaultValue: boolean): boolean {
  if (account.authMode === "x-api-key") return true;
  if (account.authMode === "bearer") return false;
  return defaultValue;
}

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

router.use("/v1", checkAccessKey, pickAccount, async (req: Request, res: Response) => {
  const account = res.locals["account"] as Account;
  const accessKey = res.locals["accessKey"] as AccessKey | undefined;

  try {
    const qs = req.url.includes("?") ? "?" + req.url.split("?").slice(1).join("?") : "";
    const targetUrl = `${account.url}/v1${req.path}${qs}`;
    const useAnthropicAuth = shouldUseXApiKey(account, shouldUseAnthropicUpstreamAuth(req.path, req.headers));

    if (req.method === "GET" && req.path === "/models" && account.modelsMode === "static") {
      res.json(staticModelsResponse(account));
      return;
    }

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (!HOP_BY_HOP.has(lower) && !CLIENT_AUTH_HEADERS.has(lower)) {
        headers[k] = Array.isArray(v) ? v.join(", ") : (v ?? "");
      }
    }
    function applyUpstreamAuth(targetHeaders: Record<string, string>, anthropicAuth: boolean): void {
      delete targetHeaders["authorization"];
      delete targetHeaders["x-api-key"];
      if (anthropicAuth) {
        targetHeaders["x-api-key"] = account.key;
        applyAnthropicHeaders(targetHeaders);
      } else {
        targetHeaders["authorization"] = `Bearer ${account.key}`;
      }
    }

    applyUpstreamAuth(headers, useAnthropicAuth);
    if (shouldUseAnthropicUpstreamAuth(req.path, req.headers)) {
      applyAnthropicHeaders(headers);
    }
    if (account.userAgent) {
      headers["user-agent"] = account.userAgent;
    }
    Object.assign(headers, buildCacheHeaders(headers, accessKey?.cacheSettings));

    let body: string | undefined;
    const isStreaming = !!req.body?.stream;
    if (req.method !== "GET" && req.method !== "HEAD" && req.body && Object.keys(req.body).length > 0) {
      const requestBody = req.path === "/messages"
        ? prepareAnthropicMessagesBody(req.body)
        : req.body;
      const processedBody = injectCacheControl(requestBody, accessKey?.cacheSettings);
      body = JSON.stringify(processedBody);
      headers["content-type"] = "application/json";
      headers["content-length"] = String(Buffer.byteLength(body));
    }

    logger.info({
      method: req.method,
      target: targetUrl,
      account: account.label,
      upstreamAuth: useAnthropicAuth ? "x-api-key" : "bearer",
    }, "Proxying request");

    let upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      // @ts-ignore — Node 22+ fetch option
      duplex: "half",
    });

    if (
      req.method === "GET" &&
      req.path === "/models" &&
      !useAnthropicAuth &&
      (upstreamRes.status === 401 || upstreamRes.status === 403)
    ) {
      const retryHeaders = { ...headers };
      applyUpstreamAuth(retryHeaders, true);
      logger.info({
        method: req.method,
        target: targetUrl,
        account: account.label,
        upstreamAuth: "x-api-key",
      }, "Retrying models request with Anthropic auth");
      upstreamRes = await fetch(targetUrl, {
        method: req.method,
        headers: retryHeaders,
        duplex: "half",
      });
    }

    res.status(upstreamRes.status);
    for (const [k, v] of upstreamRes.headers.entries()) {
      const lower = k.toLowerCase();
      if (!HOP_BY_HOP.has(lower) && !REVEALING_HEADERS.has(lower) && !lower.startsWith("x-ratelimit")) {
        res.setHeader(k, v);
      }
    }
    res.setHeader("server", "nginx");

    if (upstreamRes.body) {
      const contentType = upstreamRes.headers.get("content-type") ?? "";
      const responseIsStreaming = isStreaming || contentType.toLowerCase().includes("text/event-stream");
      const interceptor = createStatsInterceptor(account.url, responseIsStreaming);
      Readable.fromWeb(upstreamRes.body as import("stream/web").ReadableStream<Uint8Array>)
        .pipe(interceptor)
        .pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    logger.error({ err }, "Proxy fetch error");
    if (!res.headersSent) {
      res.status(502).json({ error: "Bad gateway" });
    }
  }
});

export default router;
