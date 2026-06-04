import { useState } from "react";
import {
  RotateCcw, Activity, ArrowDownToLine, ArrowUpFromLine, Database, Zap,
  ChevronDown, ChevronRight, Folder,
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from "recharts";
import { useStats, useResetStats, useGroups, type AccountStats } from "@/hooks/useAdmin";

const UNGROUPED = "__ungrouped__";

function StatCard({
  label, value, sub, icon, color,
}: {
  label: string;
  value: number;
  sub?: string;
  icon: React.ReactNode;
  color: string;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 hover:shadow-md transition-shadow">
      <div className="flex items-start justify-between">
        <div className="flex-1 min-w-0">
          <p className="text-xs text-slate-500 font-medium">{label}</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {value.toLocaleString()}
          </p>
          {sub && <p className="text-xs text-slate-400 mt-0.5">{sub}</p>}
        </div>
        <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
          {icon}
        </div>
      </div>
    </div>
  );
}

interface Agg {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheHitTokens: number;
}

function emptyAgg(): Agg {
  return { requests: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheHitTokens: 0 };
}

function addInto(target: Agg, s: AccountStats | Agg) {
  target.requests += s.requests;
  target.inputTokens += s.inputTokens;
  target.outputTokens += s.outputTokens;
  target.cacheWriteTokens += s.cacheWriteTokens;
  target.cacheHitTokens += s.cacheHitTokens;
}

const CHART_COLORS = ["#6366f1", "#06b6d4", "#f59e0b", "#10b981"];

/** Compact numeric summary row used in group headers and account detail rows. */
function MiniStats({ s }: { s: Agg }) {
  return (
    <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums flex-wrap">
      <span>{s.requests.toLocaleString()} 请求</span>
      <span className="text-cyan-600">↓{s.inputTokens.toLocaleString()}</span>
      <span className="text-amber-600">↑{s.outputTokens.toLocaleString()}</span>
      <span className="text-violet-600">写{s.cacheWriteTokens.toLocaleString()}</span>
      <span className="text-emerald-600">命中{s.cacheHitTokens.toLocaleString()}</span>
    </div>
  );
}

function GroupStatsCard({
  name, isUngrouped, accounts,
}: {
  name: string;
  isUngrouped: boolean;
  accounts: (AccountStats & { id: string })[];
}) {
  const [open, setOpen] = useState(false);
  const agg = emptyAgg();
  for (const a of accounts) addInto(agg, a);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
      >
        {open ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
        <Folder className={`w-4 h-4 shrink-0 ${isUngrouped ? "text-slate-400" : "text-violet-500"}`} />
        <span className="font-semibold text-slate-800 shrink-0">{name}</span>
        <span className="text-xs text-slate-400 shrink-0">{accounts.length} 账号</span>
        <div className="ml-auto hidden sm:block">
          <MiniStats s={agg} />
        </div>
      </button>
      <div className="sm:hidden px-4 pb-2 -mt-1">
        <MiniStats s={agg} />
      </div>

      {open && (
        <div className="border-t border-slate-100 divide-y divide-slate-50">
          {accounts.length === 0 ? (
            <p className="text-xs text-slate-400 px-4 py-3">该分组下暂无账号</p>
          ) : (
            accounts.map((a) => (
              <div key={a.id} className="px-4 py-2.5 flex items-center gap-3 bg-slate-50/50">
                <span className="text-sm text-slate-600 truncate min-w-0 flex-1">{a.label}</span>
                <MiniStats s={a} />
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default function Stats() {
  const { data: stats = {}, isLoading } = useStats();
  const { data: groups = [] } = useGroups();
  const reset = useResetStats();

  const entries = Object.entries(stats).map(([id, s]) => ({ id, ...s }));

  const total = emptyAgg();
  for (const e of entries) addInto(total, e);

  // Build group sections: each group + an "ungrouped" bucket.
  const sections: { id: string; name: string; isUngrouped: boolean; rows: (AccountStats & { id: string })[] }[] = [];
  for (const g of groups) {
    sections.push({
      id: g.id,
      name: g.name,
      isUngrouped: false,
      rows: entries.filter((e) => e.groupId === g.id),
    });
  }
  const ungrouped = entries.filter((e) => !e.groupId || !groups.some((g) => g.id === e.groupId));
  if (ungrouped.length > 0) {
    sections.push({ id: UNGROUPED, name: "未分组", isUngrouped: true, rows: ungrouped });
  }

  // Chart: aggregate per group (falls back to per-account when there are no groups).
  const chartData = groups.length > 0
    ? sections.map((sec) => {
        const agg = emptyAgg();
        for (const r of sec.rows) addInto(agg, r);
        return {
          name: sec.name.length > 12 ? sec.name.slice(0, 12) + "…" : sec.name,
          输入: agg.inputTokens,
          输出: agg.outputTokens,
          缓存写入: agg.cacheWriteTokens,
          缓存命中: agg.cacheHitTokens,
        };
      })
    : entries.map((s) => ({
        name: s.label.length > 12 ? s.label.slice(0, 12) + "…" : s.label,
        输入: s.inputTokens,
        输出: s.outputTokens,
        缓存写入: s.cacheWriteTokens,
        缓存命中: s.cacheHitTokens,
      }));

  const cacheHitRate =
    total.cacheHitTokens + total.inputTokens > 0
      ? ((total.cacheHitTokens / (total.inputTokens + total.cacheHitTokens)) * 100).toFixed(1)
      : "0.0";

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">用量统计</h2>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            每 5 秒自动刷新
          </p>
        </div>
        <button
          onClick={() => reset.mutate()}
          disabled={reset.isPending}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
        >
          <RotateCcw className="w-3.5 h-3.5" /> 重置
        </button>
      </div>

      {isLoading ? (
        <div className="text-center py-8 text-sm text-slate-400">加载中…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <StatCard
              label="总请求数"
              value={total.requests}
              icon={<Activity className="w-4 h-4 text-indigo-600" />}
              color="bg-indigo-100"
            />
            <StatCard
              label="输入 Tokens"
              value={total.inputTokens}
              icon={<ArrowDownToLine className="w-4 h-4 text-cyan-600" />}
              color="bg-cyan-100"
            />
            <StatCard
              label="输出 Tokens"
              value={total.outputTokens}
              icon={<ArrowUpFromLine className="w-4 h-4 text-amber-600" />}
              color="bg-amber-100"
            />
            <StatCard
              label="缓存写入"
              value={total.cacheWriteTokens}
              icon={<Database className="w-4 h-4 text-violet-600" />}
              color="bg-violet-100"
            />
            <StatCard
              label="缓存命中"
              value={total.cacheHitTokens}
              sub={`命中率 ${cacheHitRate}%`}
              icon={<Zap className="w-4 h-4 text-emerald-600" />}
              color="bg-emerald-100"
            />
          </div>

          {/* Per-group breakdown (expandable to per-account detail) */}
          {entries.length > 0 && (
            <div className="space-y-2.5">
              {sections.map((sec) => (
                <GroupStatsCard
                  key={sec.id}
                  name={sec.name}
                  isUngrouped={sec.isUngrouped}
                  accounts={sec.rows}
                />
              ))}
            </div>
          )}

          {chartData.length > 0 && total.requests > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-4">
                {groups.length > 0 ? "各分组 Token 用量" : "各账号 Token 用量"}
              </h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={chartData} margin={{ top: 5, right: 5, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="name"
                    stroke="#94a3b8"
                    tick={{ fill: "#64748b", fontSize: 12 }}
                    axisLine={{ stroke: "#e2e8f0" }}
                  />
                  <YAxis
                    stroke="#94a3b8"
                    tick={{ fill: "#64748b", fontSize: 11 }}
                    axisLine={{ stroke: "#e2e8f0" }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#fff",
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
                    }}
                    labelStyle={{ color: "#0f172a", fontWeight: 600 }}
                    itemStyle={{ color: "#475569" }}
                  />
                  <Legend wrapperStyle={{ color: "#475569", fontSize: 12, paddingTop: 8 }} />
                  {["输入", "输出", "缓存写入", "缓存命中"].map((key, i) => (
                    <Bar key={key} dataKey={key} fill={CHART_COLORS[i]} radius={[4, 4, 0, 0]} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {(entries.length === 0 || total.requests === 0) && (
            <div className="bg-white border-2 border-dashed border-slate-200 rounded-xl py-12 text-center">
              <Activity className="w-10 h-10 mx-auto text-slate-300 mb-2" />
              <p className="text-sm text-slate-500">暂无统计数据</p>
              <p className="text-xs text-slate-400 mt-1">发起 API 调用后数据会显示在这里</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
