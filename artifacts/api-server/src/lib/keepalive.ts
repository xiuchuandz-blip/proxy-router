import { logger } from "./logger";
import { getAccounts, type Account } from "./state";

const INTERVAL_MS = 3 * 60 * 1000;
let timer: ReturnType<typeof setInterval> | null = null;

async function pingAccount(account: Account): Promise<void> {
  if (account.modelsMode === "static") {
    logger.info({ url: account.url }, "Keepalive skipped for static-models account");
    return;
  }
  const target = `${account.url}/v1/models`;
  const headers: Record<string, string> = {};
  if (account.authMode === "x-api-key") {
    headers["x-api-key"] = account.key;
  } else {
    headers["authorization"] = `Bearer ${account.key}`;
  }
  if (account.userAgent) headers["user-agent"] = account.userAgent;
  try {
    const res = await fetch(target, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    logger.info({ url: account.url, status: res.status }, "Keepalive ping OK");
  } catch (err) {
    logger.warn({ url: account.url, err }, "Keepalive ping failed");
  }
}

export function startKeepalive(): void {
  if (process.env["KEEPALIVE_ENABLED"] !== "true") {
    logger.info("Keepalive disabled (set KEEPALIVE_ENABLED=true to enable)");
    return;
  }

  const accounts = getAccounts();
  if (accounts.length === 0) {
    logger.warn("Keepalive enabled but no accounts configured");
    return;
  }

  logger.info({ count: accounts.length, intervalMs: INTERVAL_MS }, "Keepalive started");

  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    for (const account of getAccounts()) {
      void pingAccount(account);
    }
  }, INTERVAL_MS);
}

export function stopKeepalive(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
    logger.info("Keepalive stopped");
  }
}
