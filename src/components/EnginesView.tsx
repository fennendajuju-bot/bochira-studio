import React, { useState } from 'react';
import {
  Cpu,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Terminal,
  Shield,
  Lock,
  Layers,
} from 'lucide-react';
import { STUDIO_SKINS, type EgoBrowserStatus, type EngineStatus, type StudioSkin } from '../../shared/types';

interface EnginesViewProps {
  skin: StudioSkin;
  engines: EngineStatus[];
  egoBrowser: EgoBrowserStatus;
  onRefresh: () => Promise<void>;
}

export const EnginesView: React.FC<EnginesViewProps> = ({
  skin,
  engines,
  egoBrowser,
  onRefresh,
}) => {
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex-1 min-w-0 h-full overflow-y-auto comic-dot-bg p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
              <Cpu className="w-5 h-5" />
              双引擎状态诊断
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              实时探测本机 Antigravity CLI（agy）与 Codex CLI（codex）路径、版本与可用性
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="px-4 py-2 rounded-xl comic-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? '探测中...' : '重新探测'}
            </button>
          </div>
        </div>

        <section className="comic-card rounded-2xl p-5 space-y-2">
          <h3 className="text-sm font-extrabold text-white">Ego Lite 浏览器</h3>
          <p className="text-xs text-zinc-300">{egoBrowser.available ? '可用' : '不可用'}</p>
          <p className="font-mono text-xs text-zinc-300 break-all">{egoBrowser.path ?? '未找到 ego-browser 可执行文件'}</p>
          <p className="font-mono text-xs text-zinc-300 break-all">{egoBrowser.skillPath ?? '未找到 Ego Browser SKILL.md'}</p>
        </section>

        {/* Engine Status Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {engines.map((eng) => (
            <div
              key={eng.id}
              className={`rounded-2xl p-5 ${
                eng.available ? 'comic-card-active' : 'bg-[#121214] border-[1.5px] border-[#3F3F46]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-white text-[#0A0A0B] font-mono text-xs font-extrabold uppercase">
                      {eng.id}
                    </span>
                    <h3 className="text-sm font-extrabold text-white">{eng.name}</h3>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1.5">
                    {eng.id === 'agy'
                      ? `用于 ${STUDIO_SKINS[skin].director}、点子王、大文豪、资料调研与 Opus 独立只读审查`
                      : `用于 ${STUDIO_SKINS[skin].coder}（gpt-6.2-sol high）与生图策划（gpt-6.2-sol medium）`}
                  </p>
                </div>

                {eng.available ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-[#0A0A0B] text-[11px] font-extrabold shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    在线就绪
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#27272A] text-zinc-300 text-[11px] font-bold shrink-0">
                    <XCircle className="w-3.5 h-3.5" />
                    未检测到
                  </span>
                )}
              </div>

              <div className="mt-4 space-y-2.5">
                <div className="p-3 rounded-xl bg-[#0A0A0B] border border-[#26262A]">
                  <div className="text-[10px] font-bold text-zinc-500 uppercase mb-1">
                    可执行文件路径
                  </div>
                  <div className="font-mono text-xs text-zinc-200 break-all">
                    {eng.path || '未在默认路径或 PATH 中找到'}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#0A0A0B] border border-[#26262A] flex items-center justify-between">
                  <span className="text-[10px] font-bold text-zinc-500 uppercase">检测版本</span>
                  <span className="font-mono text-xs font-bold text-white">
                    {eng.version || '未知'}
                  </span>
                </div>

                {eng.error && (
                  <div className="p-3 rounded-xl bg-[#18181B] border border-dashed border-zinc-400 text-xs text-zinc-200">
                    <span className="font-bold">诊断信息：</span>
                    {eng.error}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Usage Tips */}
        <div className="rounded-2xl bg-[#121214] border-[1.5px] border-[#2E2E32] p-5">
          <h3 className="text-sm font-extrabold text-white mb-4 flex items-center gap-2">
            <Terminal className="w-4 h-4" />
            双引擎协同与省额度使用指南
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-[#0A0A0B] border border-[#26262A] space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                <Layers className="w-3.5 h-3.5" />
                按场次复用会话池
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                每个场次会为各角色独立保存底层 CLI Session ID，续聊自动接上上下文，无需重复粘贴背景说明。
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#0A0A0B] border border-[#26262A] space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                <Lock className="w-3.5 h-3.5" />
                锁定角色防误烧额度
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                例如 <code className="text-white">@严苛审查</code> 默认开启手动锁定，只有你显式输入{' '}
                <code className="text-white">@严苛审查</code> 才会唤醒，日常派单绝不会误调用。
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#0A0A0B] border border-[#26262A] space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                <Shield className="w-3.5 h-3.5" />
                只读安全模式隔离
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                审查与调研角色默认开启只读模式，保障工作区代码、论文和设计素材不被意外改写；随时可点「喊卡停止」立即中断进程树。
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
