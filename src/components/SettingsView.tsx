import React, { useEffect, useState } from 'react';
import { Check, FolderOpen, Settings } from 'lucide-react';
import type {
  RoleConfig, StudioPreferences, StudioSkin, TelegramBridgeStatus, TelegramSaveConfigPayload,
} from '../../shared/types';
import { WorkbenchLogo } from './WorkbenchLogo';

const SKIN_OPTIONS: { id: StudioSkin; label: string }[] = [
  { id: 'standard', label: '标准版（开源正常版）' },
  { id: 'edgy', label: '恶俗版（彩蛋）' },
];

interface SettingsViewProps {
  stageTheme: 'bg-a' | 'dots';
  onToggleStageTheme: () => void;
  preferences: StudioPreferences;
  roles: RoleConfig[];
  sharedSkillCount: number;
  onPickDir: () => Promise<string | null>;
  onUpdatePreferences: (patch: Partial<StudioPreferences>) => Promise<void>;
  onOpenDataDir: () => Promise<boolean>;
  onSetSkin: (skin: StudioSkin, unlockCode?: string) => Promise<boolean>;
  activeSceneId: string | null;
  getTelegramStatus: () => Promise<TelegramBridgeStatus>;
  saveTelegramConfig: (payload: TelegramSaveConfigPayload) => Promise<TelegramBridgeStatus>;
}

function TelegramSettings({
  activeSceneId,
  getTelegramStatus,
  saveTelegramConfig,
}: Pick<SettingsViewProps, 'activeSceneId' | 'getTelegramStatus' | 'saveTelegramConfig'>) {
  const [status, setStatus] = useState<TelegramBridgeStatus>();
  const [enabledDraft, setEnabledDraft] = useState<boolean>();
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const enabled = enabledDraft ?? status?.enabled ?? false;
  const pairingCommand = status?.pairingCode ? `/pair ${status.pairingCode}` : undefined;

  useEffect(() => {
    if (saving) return;
    let active = true;
    const refresh = async () => {
      try {
        const next = await getTelegramStatus();
        if (active) setStatus(next);
      } catch {
        if (active) setStatus(undefined);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [getTelegramStatus, saving]);

  const save = async (payload: TelegramSaveConfigPayload) => {
    setSaving(true);
    setFeedback('');
    try {
      const next = await saveTelegramConfig(payload);
      setStatus(next);
      if (payload.enabled !== undefined) {
        setEnabledDraft(undefined);
        setToken('');
        setShowToken(false);
      }
    } catch {
      setFeedback(payload.generatePairingCode ? '生成配对码失败，请确认 Bot 已连接后重试。' : '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  const buttonClass = 'px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold disabled:opacity-40';
  return (
    <section className="comic-card rounded-2xl p-5 space-y-3" aria-labelledby="telegram-settings-title">
      <h3 id="telegram-settings-title" className="text-sm font-extrabold text-white">
        纸飞机（Telegram）远程传话筒
      </h3>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        void save({ enabled, botToken: token.trim() || undefined });
      }}>
        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
          <input type="checkbox" role="switch" checked={enabled} disabled={saving}
            onChange={(event) => setEnabledDraft(event.target.checked)} />
          启用远程传话筒
        </label>
        <label htmlFor="telegram-bot-token" className="block text-xs font-semibold text-zinc-300">
          Bot 密钥（Token）
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="telegram-bot-token"
            type={showToken ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            value={token}
            disabled={saving}
            onChange={(event) => setToken(event.target.value)}
            placeholder="从 @BotFather 获取，留空沿用已保存的密钥"
            className="min-w-[16rem] flex-1 rounded-xl border border-[#3F3F46] bg-[#0A0A0B] px-3 py-2 text-xs text-white"
          />
          <button type="button" className={buttonClass} onClick={() => setShowToken(!showToken)}>
            {showToken ? '隐藏密钥' : '显示密钥'}
          </button>
          <button type="submit" className={buttonClass} disabled={saving}>{saving ? '处理中…' : '保存并连接'}</button>
        </div>
      </form>
      <div role="status" className="space-y-1 text-xs text-zinc-200">
        <p>{status?.connected ? `已连接 @${status.botUsername}` : status
          ? status.enabled ? status.lastError || '正在连接…' : '未开启'
          : '连接状态暂不可用'}</p>
        {status?.connected && status.lastError && <p>{status.lastError}</p>}
        {feedback && <p>{feedback}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
        {status?.allowedChatId ? (
          <>
            <span>已绑定 {status.boundUserLabel || status.allowedChatId}</span>
            <button type="button" className={buttonClass} disabled={saving}
              onClick={() => void save({ clearBinding: true })}>解除绑定</button>
          </>
        ) : (
          <>
            <span>尚未配对</span>
            <button type="button" className={buttonClass} disabled={saving || !status?.connected}
              onClick={() => void save({ generatePairingCode: true })}>
              {pairingCommand ? '重新生成配对码' : '生成配对码'}
            </button>
          </>
        )}
      </div>
      {pairingCommand && (
        <div className="space-y-2 text-xs text-zinc-200">
          <p>在 Telegram 私聊 @{status?.botUsername} 发送这条命令。配对码生成后 5 分钟内有效，只能使用一次。</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="select-all">{pairingCommand}</code>
            <button type="button" className={buttonClass} disabled={saving}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(pairingCommand);
                  setFeedback('已复制配对命令。');
                } catch {
                  setFeedback('复制失败，请手动选中并复制配对命令。');
                }
              }}>
              复制配对命令
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
        <span>远程场次 {status?.activeSceneTitle || '尚未选择'}</span>
        {activeSceneId && activeSceneId !== status?.activeSceneId && (
          <button type="button" className={buttonClass} disabled={saving}
            onClick={() => void save({ activeSceneId })}>使用桌面当前场次</button>
        )}
      </div>
      <p className="text-xs text-zinc-300">/new 新建对话　/projects 查看项目　/use 切换项目　/status 查看进度　/stop 停止任务</p>
    </section>
  );
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  stageTheme,
  onToggleStageTheme,
  preferences,
  roles,
  sharedSkillCount,
  onPickDir,
  onUpdatePreferences,
  onOpenDataDir,
  onSetSkin,
  activeSceneId,
  getTelegramStatus,
  saveTelegramConfig,
}) => {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [unlockCode, setUnlockCode] = useState('');
  const [skinFeedback, setSkinFeedback] = useState('');
  const skin = preferences.skin ?? 'standard';
  const canUseEdgySkin = preferences.edgySkinUnlocked === true;
  const unlockedRoles = roles.filter((role) => !role.locked);
  const hasPreferredRole = unlockedRoles.some((role) => role.id === preferences.defaultRoleId);

  const savePreferences = async (patch: Partial<StudioPreferences>) => {
    setSaving(true);
    setFeedback('');
    try {
      await onUpdatePreferences(patch);
      setFeedback('已保存');
    } catch {
      setFeedback('保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  const handlePickDirectory = async (key: 'defaultWorkspacePath' | 'sharedSkillsDir') => {
    setSaving(true);
    setFeedback('');
    try {
      const picked = await onPickDir();
      if (picked && picked !== preferences[key]) {
        await savePreferences({ [key]: picked });
      }
    } catch {
      setFeedback('无法打开目录选择器，请重试。');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenDataDir = async () => {
    setFeedback('');
    try {
      if (await onOpenDataDir()) return;
    } catch (error) {
      console.error('[SettingsView] 打开数据目录失败', error);
    }
    setFeedback('无法打开数据目录，请重试。');
  };

  const handleSetSkin = async (nextSkin: StudioSkin, code?: string) => {
    setSaving(true);
    setFeedback('');
    setSkinFeedback('');
    try {
      if (await onSetSkin(nextSkin, code)) {
        setUnlockCode('');
        setSkinFeedback(code ? '已解锁并切换皮肤。' : '已切换皮肤。');
      } else {
        setSkinFeedback('代码不匹配，再试一次吧。');
      }
    } catch {
      setSkinFeedback('暂时无法切换皮肤，请重试。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="flex-1 min-w-0 h-full overflow-y-auto comic-dot-bg p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
            <Settings className="w-5 h-5" />
            设置
          </h2>
          <span role="status" className="text-xs font-semibold text-zinc-200">
            {saving ? '处理中…' : feedback}
          </span>
        </div>

        <section className="comic-card rounded-2xl p-5 space-y-3" aria-labelledby="studio-skin-label">
          <h3 id="studio-skin-label" className="text-sm font-extrabold text-white">皮肤（Skin）</h3>
          <div className={`grid gap-2 ${canUseEdgySkin ? 'grid-cols-2' : 'grid-cols-1 max-w-sm'}`}>
            {SKIN_OPTIONS.filter(({ id }) => id === 'standard' || canUseEdgySkin).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                disabled={saving}
                aria-pressed={skin === id}
                onClick={() => {
                  if (skin !== id) void handleSetSkin(id);
                }}
                className={`flex items-center gap-3 rounded-xl p-3 text-left text-xs font-bold ${skin === id
                  ? 'comic-card-active text-white'
                  : 'comic-btn-outline text-zinc-300'}`}
              >
                <WorkbenchLogo skin={id} className="h-10 w-10 rounded-md" />
                <span className="min-w-0 flex-1">{label}</span>
                {skin === id && <Check aria-hidden="true" className="h-4 w-4 shrink-0" />}
              </button>
            ))}
          </div>
          {!canUseEdgySkin && (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!saving && unlockCode) void handleSetSkin('edgy', unlockCode);
              }}
            >
              <label htmlFor="studio-skin-code" className="text-xs font-semibold text-zinc-300">神秘代码</label>
              <input
                id="studio-skin-code"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={unlockCode}
                onChange={(event) => {
                  setUnlockCode(event.target.value);
                  setSkinFeedback('');
                }}
                disabled={saving}
                className="w-28 rounded-xl border border-[#3F3F46] bg-[#0A0A0B] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
              />
              <button type="submit" disabled={saving || !unlockCode}
                className="comic-btn-outline rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-40">
                解锁
              </button>
            </form>
          )}
          <p role="status" className="text-xs text-zinc-300">{skinFeedback}</p>
        </section>

        <section className="comic-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <h3 id="stage-theme-label" className="text-sm font-extrabold text-white">背景风格</h3>
          <div role="group" aria-labelledby="stage-theme-label" className="flex flex-wrap items-center gap-1">
            {([
              { id: 'bg-a', label: '片场黑板报 BG-A' },
              { id: 'dots', label: '经典点阵' },
            ] as const).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={stageTheme === id}
                onClick={() => {
                  if (stageTheme !== id) onToggleStageTheme();
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${stageTheme === id
                  ? 'bg-white text-[#0A0A0B]'
                  : 'comic-btn-outline text-zinc-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section className="comic-card rounded-2xl p-5 space-y-3.5">
          <h3 className="text-sm font-extrabold text-white">全局默认偏好</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="min-w-0">
              <div className="mb-1.5 text-xs font-semibold text-zinc-300">默认输出工作区</div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 break-all rounded-xl bg-[#0A0A0B] border border-[#3F3F46] px-3 py-2 font-mono text-xs text-white">
                  {preferences.defaultWorkspacePath}
                </p>
                <button
                  type="button"
                  onClick={() => handlePickDirectory('defaultWorkspacePath')}
                  disabled={saving}
                  className="shrink-0 px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  更换目录
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="studio-preference-role" className="block mb-1.5 text-xs font-semibold text-zinc-300">
                新建场次默认干活角色
              </label>
              <select
                id="studio-preference-role"
                value={hasPreferredRole ? preferences.defaultRoleId : ''}
                onChange={(event) => savePreferences({ defaultRoleId: event.target.value })}
                disabled={saving || unlockedRoles.length === 0}
                className="w-full px-3 py-2 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#3F3F46] focus:border-white focus:outline-none text-xs text-white"
              >
                {!hasPreferredRole && (
                  <option value="" disabled>
                    {unlockedRoles.length > 0 ? '请选择默认干活角色' : '暂无可自动接单的角色'}
                  </option>
                )}
                {unlockedRoles.map((role) => (
                  <option key={role.id} value={role.id}>@{role.handle} · {role.engine}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <TelegramSettings
          activeSceneId={activeSceneId}
          getTelegramStatus={getTelegramStatus}
          saveTelegramConfig={saveTelegramConfig}
        />

        <section className="comic-card rounded-2xl p-5 space-y-2">
          <h3 className="text-sm font-extrabold text-white">共享技能目录</h3>
          <p className="text-xs text-zinc-300">已发现 {sharedSkillCount} 个技能</p>
          {preferences.sharedSkillsDir ? (
            <p className="font-mono text-xs text-zinc-300 break-all">{preferences.sharedSkillsDir}</p>
          ) : (
            <ul className="font-mono text-xs text-zinc-300 break-all" aria-label="默认共享技能目录">
              <li>~/.gemini/config/skills</li>
              <li>~/.agents/skills</li>
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => handlePickDirectory('sharedSkillsDir')} disabled={saving}
              className="px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold disabled:opacity-40">
              更换目录
            </button>
            <button type="button" onClick={() => savePreferences({ sharedSkillsDir: '' })}
              disabled={saving || !preferences.sharedSkillsDir}
              className="px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold disabled:opacity-40">
              恢复默认
            </button>
          </div>
        </section>

        <section className="comic-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-extrabold text-white">本地数据</h3>
          <button
            type="button"
            onClick={handleOpenDataDir}
            className="px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold inline-flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            打开数据目录
          </button>
        </section>
      </div>
    </main>
  );
};
