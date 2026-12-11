import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { buildSceneMonitorList } from '../shared/stageMonitor';
import type {
  MessageAttachment,
  ProjectGroup,
  Scene,
  SendMessagePayload,
  SendMessageResult,
  TelegramBridgeStatus,
  TelegramSaveConfigPayload,
} from '../shared/types';
import type { StudioStore } from './store';

type TelegramStore = Pick<StudioStore,
  'getTelegramConfig' | 'setTelegramConfig' | 'listProjects' | 'listScenes' |
  'getScene' | 'createScene' | 'listRoles' | 'getDataDir'>;

interface TelegramBridgeOptions {
  store: TelegramStore;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  sendChatMessage: (payload: SendMessagePayload) => SendMessageResult;
  onSceneCreated: (scene: Scene) => void;
  isSceneIdle: (sceneId: string) => boolean;
  stopScene: (sceneId: string) => boolean;
}

interface TelegramMessage {
  chat: { id: number; type: string; username?: string; first_name?: string; last_name?: string };
  from?: { username?: string; first_name: string; last_name?: string };
  text?: string;
  caption?: string;
  photo?: { file_id: string; width: number; height: number }[];
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface TelegramCallbackQuery {
  id: string;
  message?: Pick<TelegramMessage, 'chat'> & { message_id: number };
  data?: string;
}

interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

interface Connection {
  token: string;
  controller: AbortController;
}

interface PendingReport {
  sceneId: string;
  userMessageId: string;
  chatId: string;
  chunks?: string[];
  sent: number;
  sending: boolean;
}

const API_ORIGIN = 'https://api.telegram.org';
const PAGE_SIZE = 10;
const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
const PAIRING_INSTRUCTIONS = '请在 BochiraStudio 桌面设置里生成配对码，再在这里发送 /pair 配对码。';
const REPORT_ERROR = 'Telegram 汇报发送失败，稍后重试。';
const PHOTO_MIME_TYPES = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp'],
]);
const BINDING_REPLY = '✅ 已绑定为你的专属 BochiraStudio 远程通道！直接发文字或图片即可派活，发 /help 查看指令。';
const BOT_COMMANDS = [
  { command: 'new', description: '新建对话' },
  { command: 'scenes', description: '切换场次（分页列表）' },
  { command: 'projects', description: '查看项目组' },
  { command: 'status', description: '查看当前进度' },
  { command: 'stop', description: '全部喊卡' },
  { command: 'menu', description: '打开快捷导航按钮' },
  { command: 'help', description: '使用帮助' },
];
const NAVIGATION: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: '🆕 新对话', callback_data: 'nav:new' },
      { text: '🔀 切换场次', callback_data: 'nav:scenes' },
    ],
    [
      { text: '📁 项目组', callback_data: 'nav:projects' },
      { text: '📊 当前进度', callback_data: 'nav:status' },
      { text: '⏹ 全部喊卡', callback_data: 'nav:stop' },
    ],
  ],
};
const HELP = [
  '直接发文字或图片，默认交给 @总控导演。整轮结束后会在这里收到汇报。',
  '/new [项目名] 新建对话',
  '/scenes 分页查看和切换场次',
  '/projects 查看项目组和当前场次',
  '/use <项目名或编号> 切换项目',
  '/status 查看场次进度',
  '/stop 停止当前场次的全部任务',
  '/menu 打开快捷导航',
].join('\n');

class TelegramApiError extends Error {
  constructor(method: string, status: number) {
    super(status === 401 || status === 404
      ? 'Bot 密钥无效，请在 @BotFather 核对后重新保存。'
      : status === 409
        ? 'Bot 正被其他程序轮询或已配置 Webhook。'
        : `Telegram ${method} 请求失败（错误 ${status}）。`);
  }
}

function splitMessage(text: string): string[] {
  const chunks: string[] = [];
  let chunk = '';
  for (const character of text) {
    if (chunk.length + character.length > 3800) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += character;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function sceneLabel(text: string): string {
  const characters = Array.from(text.replace(/\s+/g, ' ').trim());
  return characters.length > 72 ? `${characters.slice(0, 71).join('')}…` : characters.join('');
}

function sceneKey(sceneId: string): string {
  // Keep buttons tied to the scene even if the list is reordered or an imported ID is long.
  return crypto.createHash('sha256').update(sceneId).digest('base64url');
}

function byRecentActivity(a: Scene, b: Scene): number {
  return b.updatedAt - a.updatedAt;
}

export class TelegramBridge {
  private readonly store: TelegramStore;
  private readonly fetchImpl: NonNullable<TelegramBridgeOptions['fetchImpl']>;
  private connection?: Connection;
  private connected = false;
  private botUsername?: string;
  private lastError?: string;
  private offset?: number;
  private pairing?: { code: string; expiresAt: number };
  private readonly reports = new Map<string, PendingReport>();

  constructor(private readonly options: TelegramBridgeOptions) {
    this.store = options.store;
    this.fetchImpl = options.fetchImpl ?? (async (input, init) => {
      const { net } = await import('electron');
      return net.fetch(input, init);
    });
  }

  getStatus(): TelegramBridgeStatus {
    const { enabled, pairedChatId, boundUserLabel, activeSceneId } = this.store.getTelegramConfig();
    const scene = this.findActiveScene(activeSceneId);
    return {
      enabled,
      connected: this.connected,
      botUsername: this.botUsername,
      allowedChatId: pairedChatId,
      boundUserLabel,
      pairingCode: this.getPairingCode(),
      activeSceneId: scene?.id,
      activeSceneTitle: scene?.title,
      lastError: this.lastError,
    };
  }

  async saveConfig(payload: TelegramSaveConfigPayload): Promise<TelegramBridgeStatus> {
    const config = this.store.getTelegramConfig();
    if (payload.generatePairingCode === true) {
      if (!config.enabled || !this.connected || config.pairedChatId) {
        throw new Error('请连接尚未配对的 Bot，再生成配对码。');
      }
      this.pairing = {
        code: crypto.randomBytes(8).toString('hex'),
        expiresAt: Date.now() + PAIRING_CODE_TTL_MS,
      };
      return this.getStatus();
    }

    const next = { ...config };
    if (typeof payload.enabled === 'boolean') next.enabled = payload.enabled;
    if (typeof payload.botToken === 'string') next.botToken = payload.botToken.trim() || undefined;
    if (typeof payload.activeSceneId === 'string' && this.store.getScene(payload.activeSceneId)) {
      next.activeSceneId = payload.activeSceneId;
    }
    const tokenChanged = config.botToken !== next.botToken;
    if (tokenChanged || payload.clearBinding === true) {
      delete next.pairedChatId;
      delete next.boundUserLabel;
    }
    this.store.setTelegramConfig(next);
    if (tokenChanged) this.offset = undefined;
    if (tokenChanged || payload.clearBinding === true) this.reports.clear();
    if (tokenChanged || config.enabled !== next.enabled || payload.clearBinding === true || !this.connected) {
      this.stop();
      await this.start();
    }
    return this.getStatus();
  }

  async start(): Promise<void> {
    if (this.connection) return;
    const { enabled, botToken } = this.store.getTelegramConfig();
    if (!enabled) return;
    if (!botToken) {
      this.lastError = '请填写从 @BotFather 获取的 Bot 密钥。';
      return;
    }
    if (typeof botToken !== 'string' || !/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(botToken)) {
      this.lastError = 'Bot 密钥格式无效，请在 @BotFather 核对。';
      return;
    }
    const connection = { token: botToken, controller: new AbortController() };
    this.connection = connection;
    try {
      await this.connect(connection);
    } catch (error) {
      this.setConnectionError(connection, error);
    }
    if (!connection.controller.signal.aborted) void this.poll(connection);
  }

  stop(): void {
    this.connection?.controller.abort();
    this.connection = undefined;
    this.connected = false;
    this.botUsername = undefined;
    this.lastError = undefined;
    this.pairing = undefined;
  }

  private getPairingCode(): string | undefined {
    if (this.pairing && this.pairing.expiresAt <= Date.now()) this.pairing = undefined;
    return this.pairing?.code;
  }

  private async connect(connection: Connection): Promise<void> {
    const bot = await this.request<{ username: string }>(connection, 'getMe');
    connection.controller.signal.throwIfAborted();
    this.botUsername = bot.username;
    this.connected = true;
    this.lastError = undefined;
    void this.request(connection, 'setMyCommands', { commands: BOT_COMMANDS }).catch(() => {});
  }

  private setConnectionError(connection: Connection, error: unknown): void {
    if (connection.controller.signal.aborted) return;
    this.connected = false;
    // Fetch errors may include the token-bearing URL.
    this.lastError = error instanceof TelegramApiError ? error.message : '无法连接 Telegram，正在重试。';
  }

  private async poll(connection: Connection): Promise<void> {
    const { signal } = connection.controller;
    let backoff = 1000;
    while (!signal.aborted) {
      try {
        if (!this.connected) {
          await wait(backoff, undefined, { signal });
          backoff = Math.min(backoff * 2, 30_000);
          await this.connect(connection);
        }
        for (const sceneId of new Set([...this.reports.values()].map((report) => report.sceneId))) {
          await this.notifySceneIdle(sceneId);
          signal.throwIfAborted();
        }
        const updates = await this.request<TelegramUpdate[]>(connection, 'getUpdates', {
          offset: this.offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        });
        signal.throwIfAborted();
        backoff = 1000;
        for (const update of updates) {
          this.offset = update.update_id + 1;
          try {
            if (update.callback_query) await this.handleCallback(connection, update.callback_query);
            else if (update.message) await this.handleMessage(connection, update.message);
          } catch {
            const { pairedChatId } = this.store.getTelegramConfig();
            if (!signal.aborted && update.message && pairedChatId === String(update.message.chat.id)) {
              await this.sendText(connection, pairedChatId, '处理这条消息失败，请稍后重试。').catch(() => {});
            }
          }
          signal.throwIfAborted();
        }
      } catch (error) {
        this.setConnectionError(connection, error);
      }
    }
  }

  private async request<T>(connection: Connection, method: string, body = {}): Promise<T> {
    const signal = AbortSignal.any([
      connection.controller.signal,
      AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 12_000),
    ]);
    signal.throwIfAborted();
    const response = await this.fetchImpl(`${API_ORIGIN}/bot${connection.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new TelegramApiError(method, response.status);
    const data = await response.json() as { ok: true; result: T } | { ok: false; error_code: number };
    signal.throwIfAborted();
    if (!data.ok) throw new TelegramApiError(method, Number(data.error_code) || 500);
    return data.result;
  }

  private async sendText(connection: Connection, chatId: string, text: string, replyMarkup?: InlineKeyboardMarkup): Promise<void> {
    const chunks = splitMessage(text);
    for (const [index, chunk] of chunks.entries()) {
      await this.request(connection, 'sendMessage', {
        chat_id: chatId,
        text: chunk,
        reply_markup: index === chunks.length - 1 ? replyMarkup : undefined,
      });
    }
  }

  private findActiveScene(activeSceneId?: string): Scene | undefined {
    const active = activeSceneId ? this.store.getScene(activeSceneId) : null;
    return active ?? this.latestScene();
  }

  private latestScene(projectId?: string): Scene | undefined {
    return this.store.listScenes()
      .filter((scene) => projectId === undefined || scene.projectId === projectId)
      .sort(byRecentActivity)[0];
  }

  private createScene(projectId?: string): Scene {
    const scene = this.store.createScene({ title: '新对话', projectId, defaultRoleId: 'director' });
    this.options.onSceneCreated(scene);
    return scene;
  }

  private setActiveScene(scene: Scene): void {
    const config = this.store.getTelegramConfig();
    if (config.activeSceneId !== scene.id) this.store.setTelegramConfig({ ...config, activeSceneId: scene.id });
  }

  private async handleMessage(connection: Connection, message: TelegramMessage): Promise<void> {
    if (message.chat.type !== 'private') return;
    connection.controller.signal.throwIfAborted();
    const chatId = String(message.chat.id);
    const config = this.store.getTelegramConfig();
    if (!config.enabled || (config.pairedChatId && config.pairedChatId !== chatId)) return;
    const reply = (text: string, markup?: InlineKeyboardMarkup) => this.sendText(connection, chatId, text, markup);
    const command = message.text?.trim().match(/^\/([a-z]+)(?:@([\w]+))?(?:\s+([\s\S]*))?$/i);
    if (command?.[2] && command[2].toLowerCase() !== this.botUsername?.toLowerCase()) return;
    const name = command?.[1].toLowerCase();
    const argument = command?.[3]?.trim() ?? '';
    if (name === 'pair') {
      if (config.pairedChatId) {
        await reply('此账号已绑定。');
        return;
      }
      const code = this.getPairingCode();
      if (!code || !/^[0-9a-f]{16}$/i.test(argument) ||
          !crypto.timingSafeEqual(Buffer.from(code, 'hex'), Buffer.from(argument, 'hex'))) {
        await reply(`配对码无效或已过期。${PAIRING_INSTRUCTIONS}`);
        return;
      }
      const user = message.from ?? message.chat;
      const label = user.username ? `@${user.username}` : [user.first_name, user.last_name].filter(Boolean).join(' ');
      this.store.setTelegramConfig({ ...config, pairedChatId: chatId, boundUserLabel: label || chatId });
      this.pairing = undefined;
      await reply(BINDING_REPLY, NAVIGATION);
      return;
    }
    if (!config.pairedChatId) {
      if (name === 'start' || name === 'help' || name === 'menu') await reply(PAIRING_INSTRUCTIONS, NAVIGATION);
      return;
    }
    if (name) {
      await this.runCommand(connection, chatId, name, argument);
      return;
    }

    const content = (message.text ?? message.caption ?? '').trim();
    const photo = message.photo?.slice().sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!content && !photo) {
      await reply('请发送文字或图片，发 /help 查看指令。');
      return;
    }
    const scene = this.findActiveScene(config.activeSceneId) ?? this.createScene();
    this.setActiveScene(scene);
    const attachments = photo ? [await this.downloadPhoto(connection, scene.id, photo.file_id)] : undefined;
    await reply(`🎬 已收到，正在「${scene.title}」处理中…`).catch(() => {});
    connection.controller.signal.throwIfAborted();
    const { userMessage } = this.options.sendChatMessage({ sceneId: scene.id, content, attachments });
    this.reports.set(userMessage.id, { sceneId: scene.id, userMessageId: userMessage.id, chatId, sent: 0, sending: false });
    void this.notifySceneIdle(scene.id);
  }

  private async runCommand(connection: Connection, chatId: string, command: string, argument = ''): Promise<void> {
    switch (command) {
      case 'start':
      case 'help':
        return this.sendText(connection, chatId, HELP, NAVIGATION);
      case 'menu':
        return this.sendText(connection, chatId, '请选择快捷操作。', NAVIGATION);
      case 'scenes': {
        const { text, reply_markup } = this.scenePage(1);
        return this.sendText(connection, chatId, text, reply_markup);
      }
      default:
        return this.sendText(connection, chatId, this.handleCommand(command, argument));
    }
  }

  private scenePage(requestedPage: number): { text: string; reply_markup: InlineKeyboardMarkup } {
    const scenes = this.store.listScenes().sort(byRecentActivity);
    const { activeSceneId } = this.store.getTelegramConfig();
    const current = scenes.find(({ id }) => id === activeSceneId) ?? scenes[0];
    const projects = new Map(this.store.listProjects().map(({ id, name }) => [id, name]));
    const pageCount = Math.max(1, Math.ceil(scenes.length / PAGE_SIZE));
    const page = Math.min(requestedPage, pageCount);
    const start = (page - 1) * PAGE_SIZE;
    const visibleScenes = scenes.slice(start, start + PAGE_SIZE);
    const currentLabel = current ? `「${sceneLabel(current.title)}」` : '无';
    const lines = visibleScenes.map((scene, index) => {
      const project = scene.projectId ? projects.get(scene.projectId) : undefined;
      const mark = scene.id === current?.id ? ' ⭐ 当前' : '';
      return `${index + 1}. ${sceneLabel(scene.title)} · ${sceneLabel(project ?? '未分类')}${mark}`;
    });
    const buttons = visibleScenes.map((scene, index) => ({
      text: String(index + 1),
      callback_data: `sc:sel:${page}:${sceneKey(scene.id)}`,
    }));
    const pagination: InlineKeyboardButton[] = [];
    if (page > 1) pagination.push({ text: '⬅️ 上一页', callback_data: `sc:page:${page - 1}` });
    pagination.push({ text: `第 ${page}/${pageCount} 页`, callback_data: 'sc:noop' });
    if (page < pageCount) pagination.push({ text: '下一页 ➡️', callback_data: `sc:page:${page + 1}` });
    return {
      text: [`当前场次：${currentLabel}`, `第 ${page}/${pageCount} 页`, '', ...(lines.length ? lines : ['暂无场次'])].join('\n'),
      reply_markup: { inline_keyboard: [buttons.slice(0, 5), buttons.slice(5), pagination].filter((row) => row.length) },
    };
  }

  private async handleCallback(connection: Connection, query: TelegramCallbackQuery): Promise<void> {
    const { message, data } = query;
    const { enabled, pairedChatId } = this.store.getTelegramConfig();
    if (!enabled || !pairedChatId || message?.chat.type !== 'private' || String(message.chat.id) !== pairedChatId) return;
    connection.controller.signal.throwIfAborted();
    const answer = (text?: string) => this.request(connection, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text,
    }).catch(() => {});
    const shortcut = NAVIGATION.inline_keyboard.flat().find(({ callback_data }) => callback_data === data);
    if (shortcut) {
      await answer();
      connection.controller.signal.throwIfAborted();
      await this.runCommand(connection, pairedChatId, shortcut.callback_data.slice('nav:'.length));
      return;
    }

    const page = data?.match(/^sc:page:([1-9]\d{0,8})$/);
    const selection = data?.match(/^sc:sel:([1-9]\d{0,8}):([\w-]{43})$/);
    const requestedPage = selection?.[1] ?? page?.[1];
    if (!requestedPage) {
      await answer();
      return;
    }
    if (selection) {
      const scene = this.store.listScenes().find(({ id }) => sceneKey(id) === selection[2]);
      if (!scene) {
        await answer('该场次已不存在。');
        return;
      }
      this.setActiveScene(scene);
      await answer(`已切换到：${sceneLabel(scene.title)}`);
    } else {
      await answer();
    }
    connection.controller.signal.throwIfAborted();
    await this.request(connection, 'editMessageText', {
      chat_id: pairedChatId,
      message_id: message.message_id,
      ...this.scenePage(Number(requestedPage)),
    });
  }

  private handleCommand(command: string, argument: string): string {
    const current = this.findActiveScene(this.store.getTelegramConfig().activeSceneId);
    switch (command) {
      case 'projects': {
        const projects = this.store.listProjects();
        const listing = projects.map((project, index) => `${index + 1}. ${project.name}`).join('\n');
        const currentProject = projects.find((project) => project.id === current?.projectId);
        return `${listing || '暂无项目组'}\n\n当前场次：${current ? `「${current.title}」` : '无'}${currentProject ? ` · ${currentProject.name}` : ''}`;
      }
      case 'new':
      case 'use': {
        if (command === 'use' && !argument) return '用法：/use <项目名或编号>。';
        const project = argument ? this.findProject(argument) : undefined;
        if (command === 'use' && !project) return '找不到该项目组，请用 /projects 查看。';
        const existing = command === 'use' && project ? this.latestScene(project.id) : undefined;
        const scene = existing ?? this.createScene(project?.id);
        this.setActiveScene(scene);
        const projectLabel = project ? ` · ${project.name}` : '';
        const missingProject = argument && !project ? '未找到指定项目组，已放在未分类场次。' : '';
        return `${existing ? '已切换到' : '已新建'}「${scene.title}」${projectLabel}。${missingProject}`;
      }
      case 'status': {
        if (!current) return '暂无场次，发 /new 新建对话。';
        const roles = buildSceneMonitorList(current, this.store.listRoles());
        const status = roles.map(({ role, progressStage, progress }) => `@${role.handle} · ${progressStage} ${progress}%`);
        return [`当前场次「${current.title}」`, ...status].join('\n');
      }
      case 'stop': {
        if (!current) return '暂无场次可停止。';
        for (const [id, report] of this.reports) {
          if (report.sceneId === current.id && !report.chunks) this.reports.delete(id);
        }
        return this.options.stopScene(current.id)
          ? `已停止「${current.title}」的运行与排队任务。`
          : `「${current.title}」没有运行中或排队的任务。`;
      }
      default:
        return '未知指令，发 /help 查看用法。';
    }
  }

  private findProject(argument: string): ProjectGroup | undefined {
    const projects = this.store.listProjects();
    return projects.find(({ name }) => name.toLowerCase() === argument.toLowerCase())
      ?? (/^\d+$/.test(argument) ? projects[Number(argument) - 1] : undefined);
  }

  private async downloadPhoto(connection: Connection, sceneId: string, fileId: string): Promise<MessageAttachment> {
    const file = await this.request<{ file_path: string }>(connection, 'getFile', { file_id: fileId });
    const relativePath = file.file_path?.split('/');
    if (!relativePath?.every((part) => /^[a-zA-Z0-9_.-]+$/.test(part) && part !== '.' && part !== '..')) {
      throw new Error('图片路径无效');
    }
    const signal = AbortSignal.any([connection.controller.signal, AbortSignal.timeout(30_000)]);
    const url = `${API_ORIGIN}/file/bot${connection.token}/${relativePath.join('/')}`;
    const response = await this.fetchImpl(url, { redirect: 'error', signal });
    if (!response.ok) throw new TelegramApiError('getFile', response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    signal.throwIfAborted();
    const directory = path.join(this.store.getDataDir(), 'attachments', sceneId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    const id = crypto.randomUUID();
    const reportedExtension = path.extname(relativePath.at(-1) ?? '').toLowerCase();
    const extension = PHOTO_MIME_TYPES.has(reportedExtension) ? reportedExtension : '.jpg';
    const name = `telegram-${id}${extension}`;
    const fullPath = path.join(directory, name);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(fullPath, bytes, { signal });
    return { id, path: fullPath, name, kind: 'image', mimeType: PHOTO_MIME_TYPES.get(extension), size: bytes.length };
  }

  async notifySceneIdle(sceneId: string): Promise<void> {
    const connection = this.connection;
    if (!connection || !this.connected) return;
    for (const report of this.reports.values()) {
      if (report.sceneId !== sceneId || report.sending) continue;
      if (report.chatId !== this.store.getTelegramConfig().pairedChatId) {
        this.reports.delete(report.userMessageId);
        continue;
      }
      try {
        if (!report.chunks) {
          if (!this.options.isSceneIdle(sceneId)) return;
          const scene = this.store.getScene(sceneId);
          const anchor = scene?.messages.findIndex(({ id }) => id === report.userMessageId) ?? -1;
          if (!scene || anchor < 0) {
            this.reports.delete(report.userMessageId);
            continue;
          }
          const roles = new Map(this.store.listRoles().map(({ id, handle }) => [id, handle]));
          const descendants = new Set([report.userMessageId]);
          const replies: string[] = [];
          for (const message of scene.messages.slice(anchor + 1)) {
            if (!message.parentMessageId || !descendants.has(message.parentMessageId)) continue;
            if (message.roleId === 'system' || message.roleId === 'user') continue;
            descendants.add(message.id);
            if (message.content.trim()) {
              replies.push(`@${roles.get(message.roleId) ?? message.roleId}\n${message.content.trim()}`);
            }
          }
          report.chunks = splitMessage([`✅「${scene.title}」已完成`, ...(replies.length ? replies : ['本轮没有角色回复。'])].join('\n\n'));
        }

        report.sending = true;
        while (report.sent < report.chunks.length) {
          await this.request(connection, 'sendMessage', { chat_id: report.chatId, text: report.chunks[report.sent] });
          report.sent += 1;
        }
        this.reports.delete(report.userMessageId);
        if (this.lastError === REPORT_ERROR) this.lastError = undefined;
      } catch {
        if (!connection.controller.signal.aborted) this.lastError = REPORT_ERROR;
        return;
      } finally {
        report.sending = false;
      }
    }
  }
}
