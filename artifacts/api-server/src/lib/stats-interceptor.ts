import { Transform } from "stream";
import { recordStats } from "./state";

export function extractFromJson(text: string, url: string): void {
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;
    const u = obj["usage"] as Record<string, number> | undefined;
    if (!u) {
      // No usage field — e.g. an aggregated non-stream response whose upstream
      // ignored stream_options.include_usage. Still count the request so the
      // stats panel reflects traffic; mirrors extractFromSSE, which always
      // records requests:1. Token counts stay 0 until the upstream returns usage.
      recordStats(url, { requests: 1 });
      return;
    }
    recordStats(url, {
      requests: 1,
      inputTokens: u["input_tokens"] ?? u["prompt_tokens"] ?? 0,
      outputTokens: u["output_tokens"] ?? u["completion_tokens"] ?? 0,
      cacheWriteTokens: u["cache_creation_input_tokens"] ?? 0,
      cacheHitTokens: u["cache_read_input_tokens"] ?? 0,
    });
  } catch {
    recordStats(url, { requests: 1 });
  }
}

function extractFromSSE(text: string, url: string): void {
  let inputTokens = 0, outputTokens = 0, cacheWriteTokens = 0, cacheHitTokens = 0;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const data = line.slice(6).trim();
    if (data === "[DONE]") continue;
    try {
      const obj = JSON.parse(data) as Record<string, unknown>;
      if (obj["type"] === "message_start") {
        const msg = obj["message"] as Record<string, unknown> | undefined;
        const u = msg?.["usage"] as Record<string, number> | undefined;
        if (u) {
          inputTokens += u["input_tokens"] ?? 0;
          cacheWriteTokens += u["cache_creation_input_tokens"] ?? 0;
          cacheHitTokens += u["cache_read_input_tokens"] ?? 0;
        }
      }
      if (obj["type"] === "message_delta") {
        const u = obj["usage"] as Record<string, number> | undefined;
        if (u) outputTokens += u["output_tokens"] ?? 0;
      }
      const u = obj["usage"] as Record<string, number> | null | undefined;
      if (u && typeof u === "object" && "prompt_tokens" in u) {
        inputTokens = Math.max(inputTokens, u["prompt_tokens"] ?? 0);
        outputTokens = Math.max(outputTokens, u["completion_tokens"] ?? 0);
        cacheWriteTokens = Math.max(cacheWriteTokens, u["cache_creation_input_tokens"] ?? 0);
        cacheHitTokens = Math.max(cacheHitTokens, u["cache_read_input_tokens"] ?? 0);
      }
    } catch { /* skip malformed chunks */ }
  }
  recordStats(url, { requests: 1, inputTokens, outputTokens, cacheWriteTokens, cacheHitTokens });
}

export function createStatsInterceptor(upstreamUrl: string, isStreaming: boolean): Transform {
  const chunks: Buffer[] = [];
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      this.push(chunk);
      chunks.push(chunk);
      cb();
    },
    flush(cb) {
      const text = Buffer.concat(chunks).toString("utf8");
      if (isStreaming) {
        extractFromSSE(text, upstreamUrl);
      } else {
        extractFromJson(text, upstreamUrl);
      }
      cb();
    },
  });
}
