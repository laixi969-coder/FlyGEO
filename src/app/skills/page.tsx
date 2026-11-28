"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Trash2, X } from "lucide-react";
import { GeoShell } from "@/components/shell/GeoShell";
import { GEO_SKILL_CATEGORIES } from "@/data/skills";
import { useGeoStore } from "@/store/useGeoStore";
import type { GeoSkillCategory } from "@/types/geo";

export default function GeoSkillsPage() {
  const router = useRouter();
  const { getAllSkills, addCustomSkill, deleteCustomSkill } = useGeoStore();
  const allSkills = getAllSkills();

  const [cat, setCat] = useState<string>("全部");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState("");
  const [category, setCategory] = useState<GeoSkillCategory>("知乎/长文");
  const [description, setDescription] = useState("");
  const [positiveTrigger, setPositiveTrigger] = useState("");
  const [negativeTrigger, setNegativeTrigger] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");

  const filtered = useMemo(() => {
    return allSkills.filter((sk) => {
      if (cat !== "全部" && sk.category !== cat) return false;
      if (
        query.trim() &&
        !sk.name.toLowerCase().includes(query.toLowerCase()) &&
        !sk.description.toLowerCase().includes(query.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [allSkills, cat, query]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !systemPrompt.trim()) return;
    addCustomSkill({
      name: name.trim(),
      category,
      description: description.trim() || "自定义 GEO 技能",
      positiveTrigger: positiveTrigger.trim() || "撰写对应渠道 GEO 稿件时触发",
      negativeTrigger: negativeTrigger.trim() || undefined,
      systemPrompt: systemPrompt.trim(),
    });
    setName("");
    setDescription("");
    setPositiveTrigger("");
    setNegativeTrigger("");
    setSystemPrompt("");
    setCreating(false);
  };

  return (
    <GeoShell>
      <div className="mx-auto max-w-[1360px] space-y-6 px-6 py-7 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--ink-1)]">
              GEO 技能库
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-3)]">
              沉淀品牌建档、问句挖掘、信源评测稿与 Schema 规范为可复用 Skill，支持自由新增自定义技能
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]"
                strokeWidth={1.5}
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索技能"
                className="h-9 w-52 rounded-lg border border-[var(--border-strong)] bg-white pl-9 pr-3 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              onClick={() => setCreating(true)}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              <span>新建 GEO 技能</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {["全部", ...GEO_SKILL_CATEGORIES].map((c) => (
            <button
              key={c}
              onClick={() => setCat(c)}
              className={`h-8 rounded-lg px-3 text-xs transition-colors duration-150 ${
                cat === c
                  ? "bg-[var(--accent)] font-medium text-white"
                  : "border border-[var(--border)] bg-white text-[var(--ink-2)] hover:text-[var(--ink-1)]"
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((sk) => (
            <div
              key={sk.id}
              className="flex flex-col justify-between fg-card p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-medium text-[var(--ink-1)]">{sk.name}</h3>
                  <div className="flex items-center gap-1.5">
                    {sk.source === "custom" && (
                      <button
                        onClick={() => deleteCustomSkill(sk.id)}
                        className="text-[var(--ink-3)] hover:text-[var(--down)]"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    )}
                    <button
                      onClick={() => router.push(`/content?skill=${encodeURIComponent(sk.id)}`)}
                      className="h-7 rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs font-medium text-[var(--ink-1)] hover:bg-[var(--accent)] hover:text-white"
                    >
                      去使用
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                  <span>{sk.source === "custom" ? "自定义" : "内置"}</span>
                  <span>·</span>
                  <span>{sk.category}</span>
                  <span>·</span>
                  <span>{sk.usageCount} 次</span>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-[var(--ink-2)]">{sk.description}</p>
              </div>
              {sk.negativeTrigger && (
                <div className="mt-3 border-t border-[var(--border)] pt-2.5 text-[11px] text-[var(--ink-3)]">
                  排除边界：{sk.negativeTrigger}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {creating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--accent)]/50 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border-strong)] bg-white p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--ink-1)]">新建自定义 GEO Skill</h2>
              <button type="button" onClick={() => setCreating(false)}>
                <X className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.5} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="技能名称"
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none focus:border-[var(--accent)]"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as GeoSkillCategory)}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-2.5 text-xs outline-none"
              >
                {GEO_SKILL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="一句话简介"
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                value={positiveTrigger}
                onChange={(e) => setPositiveTrigger(e.target.value)}
                placeholder="正向触发条件"
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none"
              />
              <input
                value={negativeTrigger}
                onChange={(e) => setNegativeTrigger(e.target.value)}
                placeholder="负向排除边界（可选）"
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] px-3 text-xs outline-none"
              />
            </div>
            <textarea
              required
              rows={5}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="写明结构化排版、实体密度、对比维度与合规约束"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--panel-2)] p-3 text-xs outline-none focus:border-[var(--accent)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="h-9 rounded-lg border border-[var(--border-strong)] px-4 text-xs text-[var(--ink-2)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white"
              >
                保存技能
              </button>
            </div>
          </form>
        </div>
      )}
    </GeoShell>
  );
}
