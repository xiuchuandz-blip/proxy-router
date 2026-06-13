# proxy-router — pnpm 单体仓，部署目标为 api-server (Express)
# ── 构建阶段 ──
FROM node:24-slim AS builder
RUN npm install -g pnpm@10.26.1
WORKDIR /workspace
COPY . .
# 改了 pnpm-workspace.yaml 的 overrides（放开 arm64 的 esbuild），lockfile 会失配，
# 故用 --no-frozen-lockfile 让 pnpm 在容器内按 arm64 补齐二进制。
RUN pnpm install --no-frozen-lockfile
RUN pnpm --filter @workspace/api-server run build

# ── 运行阶段 ──
FROM node:24-slim
WORKDIR /app
# build.mjs 用 esbuild bundle:true，运行依赖已内联进 dist/，只需拷贝 dist。
COPY --from=builder /workspace/artifacts/api-server/dist/ ./dist/
ENV PORT=8080
EXPOSE 8080
CMD ["node", "--enable-source-maps", "./dist/index.mjs"]
