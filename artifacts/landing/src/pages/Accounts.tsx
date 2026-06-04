import { useState } from "react";
import {
  Plus, Trash2, Server, Key, Tag, X, Pencil, FolderPlus, Folder,
  ChevronDown, ChevronRight, Snowflake, RotateCw, Activity, Check, AlertCircle,
} from "lucide-react";
import {
  useAccounts, useAddAccount, useUpdateAccount, useRemoveAccount,
  useGroups, useAddGroup, useUpdateGroup, useRemoveGroup,
  useCooldowns, useClearCooldown, useTestAccount,
  type AccountRow, type AccountInput, type Group, type AccountTestResult,
} from "@/hooks/useAdmin";

function parseModels(raw: string): string[] {
  return raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

const UNGROUPED = "__ungrouped__";

function formatCooldown(ms: number): string {
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${h}h${remMin}m` : `${h}h`;
}

/** Shared add/edit form. When `editing` is provided, it pre-fills and updates instead of adding. */
function AccountForm({
  groups,
  editing,
  onClose,
}: {
  groups: Group[];
  editing?: AccountRow;
  onClose: () => void;
}) {
  const isEdit = !!editing;
  const [url, setUrl] = useState(editing?.url ?? "");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState(editing?.label ?? "");
  const [authMode, setAuthMode] = useState<AccountRow["authMode"]>(editing?.authMode ?? "auto");
  const [userAgent, setUserAgent] = useState(editing?.userAgent ?? "");
  const [modelsMode, setModelsMode] = useState<AccountRow["modelsMode"]>(editing?.modelsMode ?? "upstream");
  const [staticModels, setStaticModels] = useState(editing?.staticModels.join(", ") ?? "");
  const [groupId, setGroupId] = useState<string>(editing?.groupId ?? "");
  const add = useAddAccount();
  const update = useUpdateAccount();
  const mut = isEdit ? update : add;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // On edit, an empty key field means "keep the existing key" — omit it from the patch.
    const base: Partial<AccountInput> = {
      url: url.trim(),
      label: label.trim() || url.trim(),
      authMode,
      userAgent: userAgent.trim(),
      modelsMode,
      staticModels: parseModels(staticModels),
      groupId: groupId || null,
    };
    if (isEdit) {
      const patch: Partial<AccountInput> = { ...base };
      if (key.trim()) patch.key = key.trim();
      update.mutate({ index: editing!.index, ...patch }, { onSuccess: onClose });
    } else {
      add.mutate(
        { ...base, url: url.trim(), key: key.trim(), label: label.trim() || url.trim() } as AccountInput,
        { onSuccess: onClose },
      );
    }
  }

  const canSubmit = url.trim() && (isEdit || key.trim());

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-gradient-to-b from-indigo-50/50 to-white border-2 border-indigo-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-900">{isEdit ? "编辑账号" : "添加新账号"}</h3>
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
          <Folder className="w-3.5 h-3.5" /> 分组（可选）
        </label>
        <select
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">未分组</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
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
          placeholder={isEdit ? "留空则保持原 Key 不变" : "sk-..."}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          required={!isEdit}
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
            placeholder="claude-sonnet-4-20250514"
            rows={3}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
          />
        </div>
      )}

      {mut.isError && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
          {(mut.error as Error).message}
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <button
          type="submit"
          disabled={mut.isPending || !canSubmit}
          className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {mut.isPending ? "保存中…" : isEdit ? "保存修改" : "确认添加"}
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

function TestResultBadge({ result }: { result: AccountTestResult }) {
  if (result.ok) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-0.5">
        <Check className="w-3 h-3" />
        正常 · {result.elapsedMs}ms
        {typeof result.modelCount === "number" && ` · ${result.modelCount} 模型`}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-2 py-0.5 max-w-full"
      title={result.error}
    >
      <AlertCircle className="w-3 h-3 shrink-0" />
      <span className="truncate">
        失败{result.status ? ` · HTTP ${result.status}` : ""}{result.error ? ` · ${result.error}` : ""}
      </span>
    </span>
  );
}

function AccountCard({ account, groups, cooldownMs }: { account: AccountRow; groups: Group[]; cooldownMs?: number }) {
  const remove = useRemoveAccount();
  const clearCd = useClearCooldown();
  const test = useTestAccount();
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);

  const cooling = typeof cooldownMs === "number" && cooldownMs > 0;

  if (editing) {
    return <AccountForm groups={groups} editing={account} onClose={() => setEditing(false)} />;
  }

  return (
    <div
      className={`group relative bg-white border rounded-xl p-4 transition-all hover:shadow-md ${
        cooling ? "border-sky-300 ring-1 ring-sky-200" : "border-slate-200"
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
            cooling ? "bg-sky-100 text-sky-600" : "bg-slate-100 text-slate-500"
          }`}
        >
          <Server className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-slate-900 truncate">{account.label}</span>
            {cooling && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-100 text-sky-700 text-xs font-medium rounded-md">
                <Snowflake className="w-3 h-3" /> 冷却中 · 剩 {formatCooldown(cooldownMs!)}
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 truncate mt-1 font-mono">
            {account.url}
          </div>
          <div className="text-xs text-slate-400 mt-0.5 font-mono">
            Key: {account.keyHint}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">
            Auth: {account.authMode} · Models: {account.modelsMode}
            {account.modelsMode === "static" && account.staticModels.length > 0 && (
              <span className="ml-1 text-slate-500">({account.staticModels.join(", ")})</span>
            )}
          </div>
          {(test.isPending || test.data) && (
            <div className="mt-2">
              {test.isPending
                ? <span className="text-xs text-slate-400">测试中…</span>
                : test.data && <TestResultBadge result={test.data} />}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {cooling && (
            <button
              onClick={() => clearCd.mutate(account.index)}
              title="立即恢复（清除冷却）"
              className="p-2 rounded-lg text-sky-600 hover:bg-sky-50 transition-colors"
            >
              <RotateCw className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={() => test.mutate(account.index)}
            disabled={test.isPending}
            title="测试连通性（发起一次 /v1/models 请求）"
            className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors disabled:opacity-50"
          >
            <Activity className="w-4 h-4" />
          </button>
          <button
            onClick={() => setEditing(true)}
            title="编辑此账号"
            className="p-2 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
          >
            <Pencil className="w-4 h-4" />
          </button>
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
    </div>
  );
}

function GroupManager({ groups, onClose }: { groups: Group[]; onClose: () => void }) {
  const [newName, setNewName] = useState("");
  const add = useAddGroup();
  const update = useUpdateGroup();
  const remove = useRemoveGroup();
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    add.mutate(newName.trim(), { onSuccess: () => setNewName("") });
  }

  function saveEdit(id: string) {
    if (!editName.trim()) { setEditId(null); return; }
    update.mutate({ id, name: editName.trim() }, { onSuccess: () => setEditId(null) });
  }

  return (
    <div className="bg-gradient-to-b from-violet-50/50 to-white border-2 border-violet-200 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-900">管理分组</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={handleAdd} className="flex gap-2">
        <input
          type="text"
          placeholder="新分组名称，例如：Anthropic 官转、第三方中转"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500"
        />
        <button
          type="submit"
          disabled={add.isPending || !newName.trim()}
          className="px-3.5 py-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-medium rounded-lg disabled:opacity-50"
        >
          添加
        </button>
      </form>

      {groups.length === 0 ? (
        <p className="text-xs text-slate-400 text-center py-2">还没有分组</p>
      ) : (
        <div className="space-y-1.5">
          {groups.map((g) => (
            <div key={g.id} className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2">
              <Folder className="w-4 h-4 text-violet-500 shrink-0" />
              {editId === g.id ? (
                <>
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveEdit(g.id);
                      else if (e.key === "Escape") setEditId(null);
                    }}
                    autoFocus
                    className="flex-1 px-2 py-0.5 text-sm border border-violet-300 rounded focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                  <button onClick={() => saveEdit(g.id)} className="px-2 py-0.5 text-xs bg-violet-600 text-white rounded">保存</button>
                  <button onClick={() => setEditId(null)} className="px-2 py-0.5 text-xs bg-white border border-slate-300 text-slate-600 rounded">取消</button>
                </>
              ) : (
                <>
                  <span className="flex-1 text-sm font-medium text-slate-700 truncate">{g.name}</span>
                  <button
                    onClick={() => { setEditId(g.id); setEditName(g.name); }}
                    className="p-1.5 rounded-md text-slate-400 hover:text-violet-600 hover:bg-violet-50"
                    title="改名"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => remove.mutate(g.id)}
                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50"
                    title="删除分组（组内账号会变为未分组）"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500">ⓘ 分组仅用于管理界面归类，不影响调用路由。删除分组不会删除账号，组内账号会变为「未分组」。</p>
    </div>
  );
}

function GroupSection({
  section, groups, cooldowns,
}: {
  section: { id: string; name: string; rows: AccountRow[] };
  groups: Group[];
  cooldowns: Record<string, number>;
}) {
  const [open, setOpen] = useState(true);
  const coolingCount = section.rows.filter((a) => (cooldowns[a.id] ?? 0) > 0).length;

  return (
    <div className="space-y-2.5">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-1 py-1 group/header text-left"
      >
        {open ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
        <Folder className={`w-4 h-4 ${section.id === UNGROUPED ? "text-slate-400" : "text-violet-500"}`} />
        <h3 className="text-sm font-semibold text-slate-700 group-hover/header:text-slate-900">{section.name}</h3>
        <span className="text-xs text-slate-400">{section.rows.length}</span>
        {coolingCount > 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-sky-100 text-sky-700 text-xs rounded">
            <Snowflake className="w-3 h-3" /> {coolingCount}
          </span>
        )}
      </button>
      {open && (
        section.rows.length === 0 ? (
          <p className="text-xs text-slate-400 px-1 pb-1 pl-7">该分组下暂无账号</p>
        ) : (
          <div className="space-y-2.5 pl-1">
            {section.rows.map((acc) => (
              <AccountCard key={acc.id} account={acc} groups={groups} cooldownMs={cooldowns[acc.id]} />
            ))}
          </div>
        )
      )}
    </div>
  );
}

export default function Accounts() {
  const { data: accounts = [], isLoading } = useAccounts();
  const { data: groups = [] } = useGroups();
  const { data: cooldowns = {} } = useCooldowns();
  const [showForm, setShowForm] = useState(false);
  const [showGroups, setShowGroups] = useState(false);

  // Group accounts by groupId for sectioned display. Ungrouped accounts go last.
  const sections: { id: string; name: string; rows: AccountRow[] }[] = [];
  for (const g of groups) {
    const rows = accounts.filter((a) => a.groupId === g.id);
    sections.push({ id: g.id, name: g.name, rows });
  }
  const ungrouped = accounts.filter((a) => !a.groupId || !groups.some((g) => g.id === a.groupId));
  if (ungrouped.length > 0) {
    sections.push({ id: UNGROUPED, name: "未分组", rows: ungrouped });
  }

  const hasGroups = groups.length > 0;
  const coolingTotal = accounts.filter((a) => (cooldowns[a.id] ?? 0) > 0).length;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">上游账号</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              共 {accounts.length} 个账号
              {groups.length > 0 && ` · ${groups.length} 个分组`}
              {coolingTotal > 0 && (
                <span className="text-sky-600"> · {coolingTotal} 个冷却中</span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowGroups((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg transition-colors"
            >
              <FolderPlus className="w-4 h-4" /> 管理分组
            </button>
            {!showForm && (
              <button
                onClick={() => setShowForm(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" /> 添加账号
              </button>
            )}
          </div>
        </div>
      </div>

      {showGroups && <GroupManager groups={groups} onClose={() => setShowGroups(false)} />}

      {showForm && <AccountForm groups={groups} onClose={() => setShowForm(false)} />}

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

      {/* When there are no groups at all, render a flat list (original behavior). */}
      {!hasGroups ? (
        <div className="space-y-2.5">
          {accounts.map((acc) => (
            <AccountCard key={acc.id} account={acc} groups={groups} cooldownMs={cooldowns[acc.id]} />
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          {sections.map((sec) => (
            <GroupSection key={sec.id} section={sec} groups={groups} cooldowns={cooldowns} />
          ))}
        </div>
      )}
    </div>
  );
}
