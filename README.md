# proxy-router

Self-hosted OpenAI & Anthropic compatible API router with an admin dashboard, per-key upstream allowlists, round-robin/pinned routing, SSE aggregation, and usage statistics.

## Features

- **Unified `/v1/*` Proxy**: Exposes OpenAI/Anthropic-compatible endpoints while keeping upstream URLs and keys hidden.
- **Key Management**: Per-client Bearer keys with optional upstream allowlists, created and managed via the web UI.
- **Routing & Keepalive**: Supports round-robin or pinned upstream routing and optional periodic keepalive pings (`KEEPALIVE_ENABLED=true`).
- **Prompt Caching Injection**: Optional `CACHE_MODE` (`none` | `system-only` | `system+rolling`) and `CACHE_TTL` (`5m` | `1h`).
- **Persistent State**: Stores accounts, keys, settings, and stats atomically in `${DATA_DIR}/state.json`.

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | Yes | `8080` | HTTP listen port |
| `ADMIN_PASSWORD` | Yes | - | Admin dashboard login password |
| `DATA_DIR` | No | `./data` | Directory for `state.json` persistence |
| `KEEPALIVE_ENABLED` | No | `false` | Set `true` to ping upstream `/v1/models` every 3 minutes |
| `ROUTING_STRATEGY` | No | `round-robin` | `round-robin` or a specific upstream URL |
| `CACHE_MODE` | No | `none` | `none`, `system-only`, or `system+rolling` |
| `CACHE_TTL` | No | `5m` | `5m` or `1h` |

## Local Development

```bash
pnpm install
pnpm run typecheck
pnpm run build
PORT=8080 ADMIN_PASSWORD=change-me pnpm --filter @workspace/api-server run dev
```

## Docker Deployment

```bash
docker build -t proxy-router .
docker run -d \
  --name proxy-router \
  -p 8080:8080 \
  -e PORT=8080 \
  -e ADMIN_PASSWORD=change-me \
  -e DATA_DIR=/data \
  -v proxy-router-data:/data \
  proxy-router
```
