import { Router, type IRouter, type Request, type Response as ExpressResponse, type NextFunction } from "express";
import { Readable } from "stream";
import { logger } from "../lib/logger";
import {
  getNextAccount, findAccessKey,
  markAccountCooldown, markAccountSuccess,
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

function checkAccessKey(req: Request, res: ExpressResponse, next: NextFunction) {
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

function pickAccount(_req: Request, res: ExpressResponse, next: NextFunction) {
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

router.post("/v1/messages/count_tokens", checkAccessKey, (req: Request, res: ExpressResponse) => {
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

function retryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

function classifyCooldown(res: globalThis.Response, bodyText: string): { cooldownMs: number; reason: string } | null {
  const status = res.status;
  const text = bodyText.toLowerCase();
  const retryAfter = retryAfterMs(res.headers.get("retry-after"));
  if (status === 429) {
    return { cooldownMs: retryAfter ?? 5 * 60 * 1000, reason: bodyText || "rate limited" };
  }
  if (status === 402 || /insufficient|quota|credit|balance|exhaust|billing|payment/.test(text)) {
    return { cooldownMs: 12 * 60 * 60 * 1000, reason: bodyText || "quota or balance exhausted" };
  }
  if (status === 401 || status === 403) {
    return { cooldownMs: 60 * 60 * 1000, reason: bodyText || "upstream authentication failed" };
  }
  if (status >= 500) {
    return { cooldownMs: 60 * 1000, reason: bodyText || "upstream server error" };
  }
  return null;
}

function copyUpstreamHeaders(upstreamRes: globalThis.Response, res: ExpressResponse): void {
  res.status(upstreamRes.status);
  for (const [k, v] of upstreamRes.headers.entries()) {
    const lower = k.toLowerCase();
    if (!HOP_BY_HOP.has(lower) && !REVEALING_HEADERS.has(lower) && !lower.startsWith("x-ratelimit")) {
      res.setHeader(k, v);
    }
  }
  res.setHeader("server", "nginx");
}

async function fetchFromAccount(
  req: Request,
  account: Account,
  accessKey: AccessKey | undefined,
  body: string | undefined,
  qs: string,
): Promise<globalThis.Response> {
  const targetUrl = `${account.url}/v1${req.path}${qs}`;
  const useAnthropicAuth = shouldUseXApiKey(account, shouldUseAnthropicUpstreamAuth(req.path, req.headers));
  const headers: Record<string, string> = {};

  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    if (!HOP_BY_HOP.has(lower) && !CLIENT_AUTH_HEADERS.has(lower)) {
      headers[k] = Array.isArray(v) ? v.join(", ") : (v ?? "");
    }
  }

  if (useAnthropicAuth) {
    headers["x-api-key"] = account.key;
    applyAnthropicHeaders(headers);
  } else {
    headers["authorization"] = `Bearer ${account.key}`;
  }
  if (shouldUseAnthropicUpstreamAuth(req.path, req.headers)) applyAnthropicHeaders(headers);
  if (account.userAgent) headers["user-agent"] = account.userAgent;
  Object.assign(headers, buildCacheHeaders(headers, accessKey?.cacheSettings));
  if (body !== undefined) {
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
    duplex: "half",
  });

  if (
    req.method === "GET" &&
    req.path === "/models" &&
    !useAnthropicAuth &&
    (upstreamRes.status === 401 || upstreamRes.status === 403)
  ) {
    const retryHeaders = { ...headers };
    delete retryHeaders["authorization"];
    retryHeaders["x-api-key"] = account.key;
    applyAnthropicHeaders(retryHeaders);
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

  return upstreamRes;
}

router.use("/v1", checkAccessKey, pickAccount, async (req: Request, res: ExpressResponse) => {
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
      // @ts-ignore 鈥?Node 22+ fetch option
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

    let responseAccount = account;
    const attemptedUrls = [account.url];
    while (!upstreamRes.ok) {
      const errorBody = await upstreamRes.text();
      const cooldown = classifyCooldown(upstreamRes, errorBody);
      if (!cooldown) {
        copyUpstreamHeaders(upstreamRes, res);
        res.send(errorBody);
        return;
      }

      markAccountCooldown(responseAccount.url, cooldown.cooldownMs, {
        status: upstreamRes.status,
        reason: cooldown.reason,
      });

      const nextAccount = getNextAccount(accessKey?.allowedUpstreams ?? null, attemptedUrls);
      if (!nextAccount) {
        copyUpstreamHeaders(upstreamRes, res);
        res.send(errorBody);
        return;
      }

      attemptedUrls.push(nextAccount.url);
      responseAccount = nextAccount;
      upstreamRes = await fetchFromAccount(req, nextAccount, accessKey, body, qs);
    }

    markAccountSuccess(responseAccount.url);
    copyUpstreamHeaders(upstreamRes, res);

    if (upstreamRes.body) {
      const contentType = upstreamRes.headers.get("content-type") ?? "";
      const responseIsStreaming = isStreaming || contentType.toLowerCase().includes("text/event-stream");
      const interceptor = createStatsInterceptor(responseAccount.url, responseIsStreaming);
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
