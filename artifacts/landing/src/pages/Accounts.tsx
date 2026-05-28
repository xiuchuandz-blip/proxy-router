import { useState } from "react";
import { Plus, Trash2, Pin, PinOff, Server, Key, Tag, X } from "lucide-react";
import {
  useAccounts, useAddAccount, useRemoveAccount, useSettings, useUpdateSettings, useUpdateAccount,
  useResetAccountHealth,
  type AccountRow,
} from "@/hooks/useAdmin";

function parseModels(value: string): string[] {
  return Array.from(new Set(value.split(/[\n,]/).map((m) => m.trim()).filter(Boolean)));
}

function cooldownText(until?: number): string | null {
  if (!until || until <= Date.now()) return null;
  const seconds = Math.ceil((until - Date.now()) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.ceil(minutes / 60)}h`;
}

function AddAccountForm({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [authMode, setAuthMode] = useState<AccountRow["authMode"]>("auto");
  const [userAgent, setUserAgent] = useState("");
  const [modelsMode, setModelsMode] = useState<AccountRow["modelsMode"]>("upstream");
  const [staticModels, setStaticModels] = useState("");
  const add = useAddAccount();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    add.mutate(
      {
        url: url.trim(),
        key: key.trim(),
        label: label.trim() || url.trim(),
        authMode,
        userAgent: userAgent.trim(),
        modelsMode,
        staticModels: parseModels(staticModels),
      },
      {
        onSuccess: () => {
          setUrl(""); setKey(""); setLabel(""); setUserAgent(""); setStaticModels("");
          setAuthMode("auto"); setModelsMode("upstream");
          onClose();
        },
      },
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-gradient-to-b from-indigo-50/50 to-white border-2 border-indigo-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-900">添加新账号</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5" /> 别名（可选）
        </label>
        <input
          type="text"
          placeholder="例如：主账号、备用号"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent placeholder:text-slate-400"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
          <Server className="w-3.5 h-3.5" /> 上游 URL
        </label>
        <input
          type="text"
          placeholder="https://xxx.replit.dev/api"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent placeholder:text-slate-400 font-mono"
        />
        <p className="text-xs text-slate-500">URL 末尾不要带斜杠</p>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
          <Key className="w-3.5 h-3.5" /> 上游 Key
        </label>
        <input
          type="password"
          placeholder="sk-..."
          value={key}
          onChange={(e) => setKey(e.target.value)}
          required
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent placeholder:text-slate-400 font-mono"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="text-xs font-medium text-slate-600">
          <span className="block mb-1">认证方式</span>
          <select
            value={authMode}
            onChange={(e) => setAuthMode(e.target.value as AccountRow["authMode"])}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="auto">自动</option>
            <option value="bearer">Authorization Bearer</option>
            <option value="x-api-key">x-api-key</option>
          </select>
        </label>
        <label className="text-xs font-medium text-slate-600">
          <span className="block mb-1">模型列表</span>
          <select
            value={modelsMode}
            onChange={(e) => setModelsMode(e.target.value as AccountRow["modelsMode"])}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="upstream">请求上游 /v1/models</option>
            <option value="static">使用手动模型列表</option>
          </select>
        </label>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-600">User-Agent 覆写</label>
        <input
          type="text"
          placeholder="留空则透传客户端 UA"
          value={userAgent}
          onChange={(e) => setUserAgent(e.target.value)}
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
        />
      </div>

      {modelsMode === "static" && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-600">手动模型 ID（逗号或换行分隔）</label>
          <textarea
            value={staticModels}
            onChange={(e) => setStaticModels(e.target.value)}
            placeholder="anthropic/claude-opus-4-6"
            rows={3}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
          />
        </div>
      )}

      {add.isError && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
          {(add.error as Error).message}
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <button
          type="submit"
          disabled={add.isPending || !url.trim() || !key.trim()}
          className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {add.isPending ? "添加中…" : "确认添加"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg transition-colors"
        >
          取消
        </button>
      </div>
    </form>
  );
}

function AccountCard({ account }: { account: AccountRow }) {
  const remove = useRemoveAccount();
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const updateAccount = useUpdateAccount();
  const resetHealth = useResetAccountHealth();
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [authMode, setAuthMode] = useState<AccountRow["authMode"]>(account.authMode ?? "auto");
  const [modelsMode, setModelsMode] = useState<AccountRow["modelsMode"]>(account.modelsMode ?? "upstream");
  const [userAgent, setUserAgent] = useState(account.userAgent ?? "");
  const [staticModels, setStaticModels] = useState((account.staticModels ?? []).join("\n"));

  const isPinned = settings?.routingStrategy === account.url;
  const coolingDown = cooldownText(account.health?.cooldownUntil);

  function togglePin() {
    update.mutate({
      routingStrategy: isPinned ? "round-robin" : account.url,
    });
  }

  function saveCompat() {
    updateAccount.mutate(
      {
        index: account.index,
        authMode,
        modelsMode,
        userAgent: userAgent.trim(),
        staticModels: parseModels(staticModels),
      },
      { onSuccess: () => setEditing(false) },
    );
  }

  return (
    <div
      className={`group relative bg-white border rounded-xl p-4 transition-all hover:shadow-md ${
        isPinned ? "border-indigo-300 ring-1 ring-indigo-200" : "border-slate-200"
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
            isPinned ? "bg-indigo-100 text-indigo-600" : "bg-slate-100 text-slate-500"
          }`}
        >
          <Server className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-slate-900 truncate">{account.label}</span>
            {isPinned && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 text-xs font-medium rounded-md">
                <Pin className="w-3 h-3" /> 已固定
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 truncate mt-1 font-mono">
            {account.url}
          </div>
          <div className="text-xs text-slate-400 mt-0.5 font-mono">
            Key: {account.keyHint}
          </div>
          {account.health && (coolingDown || account.health.lastError) && (
            <div className="text-xs mt-1 text-amber-600">
              {coolingDown ? `冷却中：${coolingDown}` : "最近失败"}
              {account.health.lastStatus ? ` · ${account.health.lastStatus}` : ""}
              {account.health.lastError ? ` · ${account.health.lastError.slice(0, 80)}` : ""}
            </div>
          )}
          <div className="text-xs text-slate-400 mt-0.5">
            Auth: {account.authMode ?? "auto"} · Models: {account.modelsMode ?? "upstream"}
            {account.userAgent ? " · UA override" : ""}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={togglePin}
            title={isPinned ? "取消固定，切回轮询" : "固定到此账号"}
            className={`p-2 rounded-lg transition-colors ${
              isPinned
                ? "text-indigo-600 hover:bg-indigo-50"
                : "text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
            }`}
          >
            {isPinned ? <Pin className="w-4 h-4" /> : <PinOff className="w-4 h-4" />}
          </button>
          {!confirming && (
            <button
              onClick={() => {
                setAuthMode(account.authMode ?? "auto");
                setModelsMode(account.modelsMode ?? "upstream");
                setUserAgent(account.userAgent ?? "");
                setStaticModels((account.staticModels ?? []).join("\n"));
                setEditing((v) => !v);
              }}
              className="px-2.5 py-1 text-xs text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 rounded-md"
            >
              兼容
            </button>
          )}
          {!confirming && coolingDown && (
            <button
              onClick={() => resetHealth.mutate(account.index)}
              className="px-2.5 py-1 text-xs text-amber-700 hover:text-amber-800 hover:bg-amber-50 rounded-md"
            >
              恢复
            </button>
          )}
          {!confirming ? (
            <button
              onClick={() => setConfirming(true)}
              title="删除此账号"
              className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex items-center gap-1">
              <button
                onClick={() => { remove.mutate(account.index); setConfirming(false); }}
                className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white text-xs font-medium rounded-md"
              >
                确认删除
              </button>
              <button
                onClick={() => setConfirming(false)}
                className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-600 text-xs font-medium rounded-md"
              >
                取消
              </button>
            </div>
          )}
        </div>
      </div>
      {editing && (
        <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-medium text-slate-600">
              <span className="block mb-1">认证方式</span>
              <select
                value={authMode}
                onChange={(e) => setAuthMode(e.target.value as AccountRow["authMode"])}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="auto">自动</option>
                <option value="bearer">Authorization Bearer</option>
                <option value="x-api-key">x-api-key</option>
              </select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              <span className="block mb-1">模型列表</span>
              <select
                value={modelsMode}
                onChange={(e) => setModelsMode(e.target.value as AccountRow["modelsMode"])}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="upstream">请求上游 /v1/models</option>
                <option value="static">使用手动模型列表</option>
              </select>
            </label>
          </div>
          <label className="block text-xs font-medium text-slate-600">
            <span className="block mb-1">User-Agent 覆写</span>
            <input
              type="text"
              value={userAgent}
              onChange={(e) => setUserAgent(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
            />
          </label>
          {modelsMode === "static" && (
            <label className="block text-xs font-medium text-slate-600">
              <span className="block mb-1">手动模型 ID（逗号或换行分隔）</span>
              <textarea
                value={staticModels}
                onChange={(e) => setStaticModels(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
              />
            </label>
          )}
          <div className="flex gap-2">
            <button
              onClick={saveCompat}
              disabled={updateAccount.isPending}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium rounded-md disabled:opacity-50"
            >
              保存兼容配置
            </button>
            <button
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-600 text-xs font-medium rounded-md"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Accounts() {
  const { data: accounts = [], isLoading } = useAccounts();
  const { data: settings } = useSettings();
  const [showForm, setShowForm] = useState(false);

  const strategy = settings?.routingStrategy ?? "round-robin";
  const isRoundRobin = strategy === "round-robin";
  const pinnedAcc = accounts.find((a) => a.url === strategy);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">上游账号</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              {isRoundRobin
                ? `当前策略：轮询 · 共 ${accounts.length} 个账号`
                : `当前策略：固定到 ${pinnedAcc?.label ?? "未知账号"}`}
            </p>
          </div>
          {!showForm && (
            <button
              onClick={() => setShowForm(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors shrink-0"
            >
              <Plus className="w-4 h-4" /> 添加账号
            </button>
          )}
        </div>
      </div>

      {showForm && <AddAccountForm onClose={() => setShowForm(false)} />}

      {isLoading && (
        <div className="text-center py-8 text-sm text-slate-400">加载中…</div>
      )}

      {!isLoading && accounts.length === 0 && !showForm && (
        <div className="bg-white border-2 border-dashed border-slate-200 rounded-xl py-12 text-center">
          <Server className="w-10 h-10 mx-auto text-slate-300 mb-2" />
          <p className="text-sm text-slate-500">暂无账号</p>
          <p className="text-xs text-slate-400 mt-1">点击上方「添加账号」开始</p>
        </div>
      )}

      <div className="space-y-2.5">
        {accounts.map((acc) => (
          <AccountCard key={`${acc.index}-${acc.url}`} account={acc} />
        ))}
      </div>
    </div>
  );
}
