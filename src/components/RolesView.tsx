import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Lock,
  Shield,
  Check,
  Sparkles,
  Upload,
} from 'lucide-react';
import { AVATAR_SET_PREFIX, STUDIO_SKINS, type AvatarSet, type CodexModelEntry, type EngineId, type RoleConfig, type StudioSkin } from '../../shared/types';
import { Avatar } from './Avatar';
import { AVATAR_GROUPS, buildRoleModelGroups, formatEngineModel } from '../lib/presets';

interface RolesViewProps {
  skin: StudioSkin;
  stageTheme: 'bg-a' | 'dots';
  roles: RoleConfig[];
  codexModels: CodexModelEntry[];
  onSaveRole: (role: RoleConfig) => Promise<void>;
  onDeleteRole: (roleId: string) => Promise<void>;
  onResetRoles: () => Promise<void>;
  onSetAvatarSet: (set: AvatarSet) => Promise<void>;
  onPickSkillFile?: () => Promise<string | null>;
  onImportAvatar?: () => Promise<string | null>;
}

export const RolesView: React.FC<RolesViewProps> = ({
  skin,
  stageTheme,
  roles,
  codexModels,
  onSaveRole,
  onDeleteRole,
  onResetRoles,
  onSetAvatarSet,
  onPickSkillFile,
  onImportAvatar,
}) => {
  const [selectedId, setSelectedId] = useState<string>(roles[0]?.id || '');
  const [draft, setDraft] = useState<RoleConfig | null>(roles[0] ? { ...roles[0] } : null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [avatarAction, setAvatarAction] = useState<AvatarSet | 'upload' | null>(null);
  const [avatarError, setAvatarError] = useState('');
  const handleInputRef = useRef<HTMLInputElement>(null);
  const listEndRef = useRef<HTMLDivElement>(null);

  const showNotice = (text: string) => {
    setNoticeText(text);
    setTimeout(() => {
      setNoticeText((curr) => (curr === text ? null : curr));
    }, 2200);
  };

  useEffect(() => {
    const found = roles.find((r) => r.id === selectedId);
    if (found) {
      setDraft({ ...found });
    } else if (draft && draft.id === selectedId) {
      // Keep newly created draft selected while save is in flight
      return;
    } else if (roles[0]) {
      setSelectedId(roles[0].id);
      setDraft({ ...roles[0] });
    } else {
      setDraft(null);
    }
  }, [selectedId, roles]);

  const handleAddRole = async () => {
    if (adding) return;
    setAdding(true);
    try {
      const existingHandles = new Set(roles.map((r) => r.handle));
      let handleName = '新员工';
      let suffix = 2;
      while (existingHandles.has(handleName)) {
        handleName = `新员工${suffix}`;
        suffix += 1;
      }

      const newId = `role_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const created: RoleConfig = {
        id: newId,
        handle: handleName,
        title: `${handleName} · 自定义角色`,
        engine: 'agy',
        model: 'gemini-4-neon-high',
        avatarPath: AVATAR_SET_PREFIX[STUDIO_SKINS[skin].avatarSet] + 'director.png',
        systemPrompt: '你是 BochiraStudio 的自定义协作角色，请使用简体中文高效完成任务。',
        readOnly: false,
        locked: false,
        description: '自定义职能说明，可随时调整引擎、模型与提示词。',
      };

      setSelectedId(newId);
      setDraft(created);
      await onSaveRole(created);
      showNotice(`已新增 @${handleName}`);

      requestAnimationFrame(() => {
        listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        handleInputRef.current?.focus();
        handleInputRef.current?.select();
      });
    } finally {
      setAdding(false);
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    const cleaned: RoleConfig = {
      ...draft,
      handle: draft.handle.trim().replace(/^@+/, '') || '未命名员工',
      title: draft.title.trim() || draft.handle.trim() || '自定义员工',
    };
    await onSaveRole(cleaned);
    setSelectedId(cleaned.id);
    showNotice('已保存');
  };

  const handleDelete = async () => {
    if (!draft) return;
    if (roles.length <= 1) {
      window.alert('至少保留 1 位员工，无法全部删除。');
      return;
    }
    if (window.confirm(`确定删除员工「@${draft.handle}」吗？`)) {
      await onDeleteRole(draft.id);
    }
  };

  const handleReset = async () => {
    if (window.confirm('确定将员工职位库恢复为默认 7 位角色吗？自定义改动将被重置。')) {
      await onResetRoles();
    }
  };

  const updateDraft = <K extends keyof RoleConfig>(key: K, value: RoleConfig[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handlePickSkillFile = async () => {
    if (!draft || !onPickSkillFile) return;
    const { id } = draft;
    try {
      const skillPath = await onPickSkillFile();
      if (skillPath) setDraft((current) => current?.id === id ? { ...current, skillPath } : current);
    } catch {
      showNotice('无法打开技能文件选择器。');
    }
  };

  const isNewRole = draft ? !roles.some((r) => r.id === draft.id) : false;
  const savedRole = draft ? roles.find((r) => r.id === draft.id) : undefined;
  const isDirty = Boolean(
    draft &&
      savedRole &&
      (draft.handle !== savedRole.handle ||
        draft.title !== savedRole.title ||
        draft.description !== savedRole.description ||
        draft.engine !== savedRole.engine ||
        draft.model !== savedRole.model ||
        draft.avatarPath !== savedRole.avatarPath ||
        draft.readOnly !== savedRole.readOnly ||
        draft.locked !== savedRole.locked ||
        draft.systemPrompt !== savedRole.systemPrompt ||
        (draft.skillPath ?? '') !== (savedRole.skillPath ?? ''))
  );

  const handleSetAvatarSet = async (set: AvatarSet) => {
    if (avatarAction || adding) return;
    if (isDirty && !window.confirm('应用整套头像会丢弃当前未保存的员工配置。继续吗？')) return;
    setAvatarError('');
    setAvatarAction(set);
    try {
      await onSetAvatarSet(set);
      showNotice('已切换全员内置头像');
    } catch {
      setAvatarError('切换头像套系失败，请重试。');
    } finally {
      setAvatarAction(null);
    }
  };

  const handleImportAvatar = async () => {
    if (!draft || !onImportAvatar || avatarAction) return;
    const roleId = draft.id;
    setAvatarError('');
    setAvatarAction('upload');
    try {
      const avatarPath = await onImportAvatar();
      if (!avatarPath) return;
      setDraft((current) => current?.id === roleId ? { ...current, avatarPath } : current);
      showNotice('已选图，保存后生效');
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : '图片导入失败，请重试。');
    } finally {
      setAvatarAction(null);
    }
  };

  const handleSelectRole = (targetId: string) => {
    if (targetId === selectedId || avatarAction) return;
    if (isDirty) {
      const ok = window.confirm('当前员工配置有未保存的改动，切换将丢弃未保存内容，确定继续吗？');
      if (!ok) return;
    }
    setSelectedId(targetId);
  };

  const blackboard = stageTheme === 'bg-a';

  return (
    <div className="flex-1 min-w-0 h-full flex bg-[#0A0A0B]">
      {/* Left Role Cards Column */}
      <div className="w-[330px] shrink-0 h-full border-r-[1.5px] border-[#26262A] bg-[#0E0E10] flex flex-col">
        <div className="p-4 border-b border-[#222226] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-white">员工职位库</h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">配置呼号、引擎模型与安全权限</p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleReset}
              disabled={Boolean(avatarAction)}
              title="恢复默认 7 位员工"
              className="p-2 rounded-xl comic-btn-outline text-zinc-300"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleAddRole}
              disabled={adding || Boolean(avatarAction)}
              className="px-3 py-1.5 rounded-xl comic-btn-primary text-xs font-extrabold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              {adding ? '新增中...' : '新增员工'}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {roles.map((role) => {
            const active = draft?.id === role.id;
            return (
              <div
                key={role.id}
                onClick={() => handleSelectRole(role.id)}
                className={`rounded-2xl p-3 cursor-pointer transition-all ${
                  active
                    ? 'comic-card-active'
                    : 'bg-[#121214] border-[1.5px] border-[#26262A] hover:border-[#52525B]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <Avatar
                    src={role.avatarPath}
                    alt={role.handle}
                    size="md"
                    locked={role.locked}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-white whitespace-nowrap">
                        @{role.handle}
                      </span>
                    </div>
                    <div className="mt-1">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-[#0A0A0B] border border-[#323238] font-mono text-[10px] text-zinc-300">
                        {formatEngineModel(role.engine, role.model)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-400 line-clamp-2 leading-relaxed">
                      {role.description}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                      {role.readOnly && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1C1C20] border border-[#3F3F46] text-[10px] text-zinc-300">
                          <Shield className="w-2.5 h-2.5" />
                          只读安全
                        </span>
                      )}
                      {role.locked && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white text-[#0A0A0B] text-[10px] font-extrabold">
                          <Lock className="w-2.5 h-2.5" />
                          仅手动 @ 唤醒
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={listEndRef} />
        </div>
      </div>

      {/* Right Role Editor Column */}
      <div
        className={`flex-1 min-w-0 h-full overflow-y-auto p-6 ${blackboard ? 'stage-blackboard-bg' : 'comic-dot-bg'}`}
        style={blackboard ? { backgroundImage: `url("${import.meta.env.BASE_URL}backgrounds/bg-a-blackboard.png")` } : undefined}
      >
        {draft ? (
          <div className="max-w-3xl mx-auto rounded-2xl bg-[#121214] border-[1.5px] border-[#2E2E32] p-6 space-y-5">
            {/* Editor Header */}
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#26262A]">
              <div className="flex items-center gap-3.5">
                <Avatar
                  src={draft.avatarPath}
                  alt={draft.handle}
                  size="lg"
                  locked={draft.locked}
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-extrabold text-white">
                      @{draft.handle || '未命名员工'}
                    </h3>
                    {isNewRole && (
                      <span className="px-2 py-0.5 rounded-full bg-white text-[#0A0A0B] text-[10px] font-extrabold">
                        待保存新员工
                      </span>
                    )}
                    {isDirty && !isNewRole && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-300 text-[#0A0A0B] text-[10px] font-extrabold">
                        未保存改动
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">{draft.title}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {noticeText && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-[#0A0A0B] text-xs font-extrabold">
                    <Check className="w-3.5 h-3.5" />
                    {noticeText}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={Boolean(avatarAction)}
                  className="px-4 py-2 rounded-xl comic-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  保存配置
                </button>
              </div>
            </div>

            {/* Handle & Title */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                  职位呼号（对话中用 @呼号 点名）
                </label>
                <div className="flex items-center rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus-within:border-white px-3">
                  <span className="text-sm font-bold text-zinc-400 mr-1">@</span>
                  <input
                    ref={handleInputRef}
                    type="text"
                    value={draft.handle}
                    onChange={(e) => updateDraft('handle', e.target.value)}
                    placeholder={`例如：${STUDIO_SKINS[skin].director}`}
                    className="w-full py-2.5 bg-transparent text-sm text-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                  职位头衔
                </label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => updateDraft('title', e.target.value)}
                  placeholder={`例如：${STUDIO_SKINS[skin].director} · 统筹调度`}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-sm text-white"
                />
              </div>
            </div>

            {/* Description */}
            <div>
              <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                职能说明
              </label>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => updateDraft('description', e.target.value)}
                placeholder="一句话描述这位员工的职责边界"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-sm text-white"
              />
            </div>

            {/* Engine & Model */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                  绑定底层引擎 (agy / codex)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['agy', 'codex'] as EngineId[]).map((eng) => {
                    const selected = draft.engine === eng;
                    return (
                      <button
                        key={eng}
                        type="button"
                        onClick={() => {
                          updateDraft('engine', eng);
                          const defaultModel =
                            eng === 'agy' ? 'gemini-4-neon-high' : 'gpt-6.2-sol:medium';
                          updateDraft('model', defaultModel);
                        }}
                        className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all ${
                          selected
                            ? 'bg-white text-[#0A0A0B] border-2 border-white comic-shadow-muted'
                            : 'bg-[#0A0A0B] text-zinc-300 border-[1.5px] border-[#2E2E32] hover:border-zinc-400'
                        }`}
                      >
                        {eng === 'agy' ? 'Antigravity (agy)' : 'Codex (codex)'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                  默认模型{draft.engine === 'codex' ? '（支持 模型:档位，如 gpt-6.2-sol:high）' : ''}
                </label>
                {(() => {
                  const modelGroups = buildRoleModelGroups(draft.engine, codexModels, skin);
                  const knownValues = new Set(
                    modelGroups.flatMap((g) => g.options.map((o) => o.value)),
                  );
                  return (
                    <div className="space-y-1.5">
                      <select
                        value={knownValues.has(draft.model) ? draft.model : '__custom__'}
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') {
                            updateDraft('model', e.target.value);
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-xs font-mono text-white"
                      >
                        {modelGroups.map((group) => (
                          <optgroup key={group.label} label={group.label}>
                            {group.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                        <option value="__custom__">自定义模型名称...</option>
                      </select>
                      <input
                        type="text"
                        value={draft.model}
                        onChange={(e) => updateDraft('model', e.target.value)}
                        placeholder={
                          draft.engine === 'codex'
                            ? '留空用默认，或填 gpt-6.2-sol:high / gpt-6.2-astra:medium'
                            : '留空则使用引擎默认模型'
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#0A0A0B] border border-[#26262A] focus:border-white focus:outline-none text-xs font-mono text-zinc-300"
                      />
                    </div>
                  );
                })()}
              </div>
            </div>

            <section className="space-y-3" aria-labelledby="role-avatar-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="role-avatar-heading" className="text-xs font-bold text-zinc-300">员工头像</h3>
                {onImportAvatar && (
                  <button
                    type="button"
                    onClick={handleImportAvatar}
                    disabled={Boolean(avatarAction)}
                    title="支持 10 MB 以内的 PNG 或 JPEG"
                    className="comic-btn-outline rounded-lg px-2.5 py-1 text-xs inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {avatarAction === 'upload' ? '选择图片中…' : '上传本地图片'}
                  </button>
                )}
              </div>
              {avatarError && <p role="alert" className="text-xs text-red-300">{avatarError}</p>}
              {AVATAR_GROUPS.map((group) => (
                <div key={group.id} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-zinc-300">{group.label}</h4>
                    <button
                      type="button"
                      onClick={() => void handleSetAvatarSet(group.id)}
                      disabled={adding || Boolean(avatarAction)}
                      aria-label={'全员使用 ' + group.label}
                      title="切换所有内置头像，保留已上传的头像"
                      className="comic-btn-outline rounded-lg px-2.5 py-1 text-xs"
                    >
                      {avatarAction === group.id ? '切换中…' : '全员使用此套'}
                    </button>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(60px,1fr))] gap-2">
                    {group.options.map((item) => {
                      const selected = draft.avatarPath === item.path;
                      return (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => updateDraft('avatarPath', item.path)}
                          disabled={Boolean(avatarAction)}
                          aria-pressed={selected}
                          className={`flex flex-col items-center gap-1.5 p-2 rounded-xl border transition-colors ${
                            selected
                              ? 'bg-[#1C1C22] border-white'
                              : 'bg-[#0A0A0B] border-[#26262A] hover:border-zinc-500'
                          }`}
                        >
                          <Avatar src={item.path} alt="" size="md" />
                          <span className="text-[10px] font-semibold text-zinc-300 truncate w-full text-center">
                            {item.id === 'director' || item.id === 'coder' ? STUDIO_SKINS[skin][item.id] : item.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>

            {/* Safety Toggles */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#26262A] cursor-pointer hover:border-zinc-500 transition-colors">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                    <Shield className="w-3.5 h-3.5" />
                    只读安全模式（适合审查/调研，禁止改文件）
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                    Codex 附加只读沙箱，AGY 附加只读安全约束，避免误修改本地代码或论文。
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draft.readOnly}
                  onChange={(e) => updateDraft('readOnly', e.target.checked)}
                  className="mt-1 w-4 h-4 accent-white shrink-0"
                />
              </label>

              <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#26262A] cursor-pointer hover:border-zinc-500 transition-colors">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                    <Lock className="w-3.5 h-3.5" />
                    🔒 仅本人手动 @ 唤醒（防误烧额度）
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                    锁定后不会出现在默认主控列表中，必须显式输入 @{draft.handle || '呼号'} 才会调用。
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draft.locked}
                  onChange={(e) => updateDraft('locked', e.target.checked)}
                  className="mt-1 w-4 h-4 accent-white shrink-0"
                />
              </label>
            </div>

            <div>
              <label htmlFor="role-skill-path" className="block mb-1.5 text-xs font-bold text-zinc-300">
                常驻 Skill 路径（可选）
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="role-skill-path"
                  value={draft.skillPath ?? ''}
                  onChange={(event) => updateDraft('skillPath', event.target.value)}
                  placeholder="/path/to/SKILL.md"
                  className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-[#0A0A0B] border border-[#3F3F46] text-xs text-white"
                />
                <button type="button" onClick={handlePickSkillFile} disabled={!onPickSkillFile}
                  className="px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold disabled:opacity-40">
                  选择文件
                </button>
                <button type="button" onClick={() => updateDraft('skillPath', '')} disabled={!draft.skillPath}
                  className="px-3 py-2 rounded-xl comic-btn-outline text-xs font-bold disabled:opacity-40">
                  清除
                </button>
              </div>
            </div>

            {/* System Prompt */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  角色专属 System Prompt
                </label>
                <span className="text-[10px] font-mono text-zinc-500">
                  {draft.systemPrompt.length} 字
                </span>
              </div>
              <textarea
                rows={5}
                value={draft.systemPrompt}
                onChange={(e) => updateDraft('systemPrompt', e.target.value)}
                placeholder="定义该角色的思维方式、输出格式、语言风格与边界..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-xs text-zinc-100 leading-relaxed"
              />
            </div>

            {/* Footer Danger Action */}
            <div className="pt-3 border-t border-[#26262A] flex items-center justify-between">
              <button
                type="button"
                onClick={handleDelete}
                disabled={isNewRole || Boolean(avatarAction)}
                className="px-3.5 py-2 rounded-xl comic-btn-outline text-xs font-bold text-zinc-300 hover:text-white inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除员工
              </button>

              <button
                type="button"
                onClick={handleSave}
                disabled={Boolean(avatarAction)}
                className="px-5 py-2 rounded-xl comic-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                保存员工配置
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
