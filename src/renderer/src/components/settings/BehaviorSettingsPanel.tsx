import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Command, Loader2, RotateCcw } from 'lucide-react';
import { Switch } from 'tdesign-react';
import { ModelSelect } from '../ui/ModelSelect';
import {
  DEFAULT_AGENT_BEHAVIOR_SETTINGS,
  type AgentBehaviorSettings,
  type DesktopQuickBarStatus,
  type ExternalMcpConfirmationPolicy,
} from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { notifyError, notifySuccess } from '../../lib/notify';
import { cn } from '../../lib/cn';
import { readNativeOfficeEnabled, writeNativeOfficeEnabled } from '../../lib/preview-prefs';

interface ToggleRowProps {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function ToggleRow({ title, description, checked, disabled, onChange }: ToggleRowProps) {
  return (
    <div className={cn('flex items-start justify-between gap-6 py-4 first:pt-1 last:pb-1', disabled && 'opacity-60')}>
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium text-ink">{title}</div>
        <p className="mt-1.5 text-body-sm leading-relaxed text-muted">{description}</p>
      </div>
      <div className="shrink-0 pt-0.5">
        <Switch
          value={checked}
          disabled={disabled}
          onChange={(value) => onChange(Boolean(value))}
          aria-label={title}
          label={['', '']}
        />
      </div>
    </div>
  );
}

const EXTERNAL_MCP_POLICY_OPTIONS: Array<{ value: ExternalMcpConfirmationPolicy; label: string }> = [
  { value: 'read_only_auto', label: '只读自动执行（推荐）' },
  { value: 'confirm_all', label: '全部工具均需确认' },
  { value: 'auto_all', label: '完全信任自动执行' },
];

export function BehaviorSettingsPanel({ onRunOnboarding }: { onRunOnboarding?: () => void }) {
  const [nativeOffice, setNativeOffice] = useState(() => readNativeOfficeEnabled());
  const [quickBarStatus, setQuickBarStatus] = useState<DesktopQuickBarStatus | null>(null);
  const [quickBarBusy, setQuickBarBusy] = useState(false);
  const [settings, setSettings] = useState<AgentBehaviorSettings>(DEFAULT_AGENT_BEHAVIOR_SETTINGS);
  const isMacDesktop = window.knowriaDesktop?.platform === 'darwin';
  const quickBarAcceleratorOptions = [
    { value: 'Alt+Space', label: isMacDesktop ? '⌥ + Space（推荐）' : 'Alt + Space（推荐）' },
    { value: 'CommandOrControl+Shift+K', label: isMacDesktop ? '⌘ + Shift + K' : 'Ctrl + Shift + K' },
    { value: 'Alt+Shift+Space', label: isMacDesktop ? '⌥ + Shift + Space' : 'Alt + Shift + Space' },
    { value: 'CommandOrControl+Alt+Space', label: isMacDesktop ? '⌘ + ⌥ + Space' : 'Ctrl + Alt + Space' },
  ];
  const [languageDraft, setLanguageDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const saveTimerRef = useRef<number | null>(null);
  const latestRef = useRef<AgentBehaviorSettings>(DEFAULT_AGENT_BEHAVIOR_SETTINGS);

  useEffect(() => {
    let cancelled = false;
    api.getAgentBehaviorSettings({ silent: true })
      .then((res) => {
        if (cancelled) return;
        setSettings(res);
        latestRef.current = res;
        setLanguageDraft(res.replyLanguage);
      })
      .catch(() => {
        if (!cancelled) setSaveState('error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!window.knowriaDesktop?.getQuickBarStatus) return;
    let cancelled = false;
    window.knowriaDesktop.getQuickBarStatus()
      .then((status) => {
        if (!cancelled) setQuickBarStatus(status);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const updateQuickBar = async (patch: { enabled?: boolean; accelerator?: string }) => {
    if (!window.knowriaDesktop?.setQuickBarConfig || quickBarBusy) return;
    setQuickBarBusy(true);
    try {
      const next = await window.knowriaDesktop.setQuickBarConfig(patch);
      setQuickBarStatus(next);
      if (next.enabled && !next.registered) {
        notifyError('该快捷键已被其他软件占用，请换一个组合键');
      } else {
        notifySuccess(next.enabled ? '快捷浮窗快捷键已生效' : '已关闭全局快捷浮窗');
      }
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新快捷浮窗配置失败');
    } finally {
      setQuickBarBusy(false);
    }
  };

  const persist = useCallback(async (next: AgentBehaviorSettings) => {
    latestRef.current = next;
    setSettings(next);
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    setSaveState('saving');
    try {
      const saved = await api.saveAgentBehaviorSettings(next, { silent: true });
      latestRef.current = saved;
      setSettings(saved);
      setSaveState('saved');
      saveTimerRef.current = window.setTimeout(() => {
        setSaveState((s) => (s === 'saved' ? 'idle' : s));
      }, 2200);
    } catch (error) {
      setSaveState('error');
      throw error;
    }
  }, []);

  const updateField = <K extends keyof AgentBehaviorSettings>(key: K, value: AgentBehaviorSettings[K]) => {
    void persist({ ...latestRef.current, [key]: value });
  };

  const commitLanguage = () => {
    const clean = languageDraft.trim();
    if (clean === latestRef.current.replyLanguage) return;
    updateField('replyLanguage', clean);
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-20 text-body-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>正在读取行为偏好…</span>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto w-full max-w-[760px] space-y-4">
        <div className="flex items-center justify-between gap-3 pb-1">
          <p className="text-body-sm text-secondary">
            调整 AI 助手对话、溯源与工具调用的行为方式。修改后立即保存，对下一轮新提问生效。
          </p>
          <div className="shrink-0">
            {saveState === 'saving' && (
              <span className="inline-flex items-center gap-1 text-label text-muted">
                <Loader2 size={12} className="animate-spin" />
                保存中…
              </span>
            )}
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1 text-label font-medium text-success">
                <Check size={13} />
                已自动保存
              </span>
            )}
            {saveState === 'error' && (
              <span className="text-label font-medium text-danger">保存失败，请重试</span>
            )}
          </div>
        </div>

        {/* 组 1：回答风格与上下文 */}
        <section className="rounded-2xl border border-line bg-surface px-5 py-4 divide-y divide-line/70">
          <ToggleRow
            title="显示思考过程"
            description="开启后模型在回答前进行深度思考，并在消息流中展示思考折叠卡；关闭后跳过深度思考直接作答，响应更快。"
            checked={settings.showReasoning}
            onChange={(v) => updateField('showReasoning', v)}
          />

          <ToggleRow
            title="完整对话上下文"
            description="开启时携带最近 20 条历史消息，适合连续追问与跨轮引用；关闭时精简为最近 6 条，减少长对话的 token 消耗。"
            checked={settings.fullConversationContext}
            onChange={(v) => updateField('fullConversationContext', v)}
          />

          <ToggleRow
            title="工具调用预算提醒"
            description="向模型说明本轮工具调用软预算，并在每次工具执行后附带已用次数提醒。仅作提醒，不会硬截断执行。"
            checked={settings.toolBudgetReminder}
            onChange={(v) => updateField('toolBudgetReminder', v)}
          />

          <div className="py-4 last:pb-1">
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0 flex-1">
                <div className="text-body font-medium text-ink">回复语言</div>
                <p className="mt-1.5 text-body-sm leading-relaxed text-muted">
                  Agent 优先使用这个语言回复。留空时自动跟随你的提问语言。
                </p>
              </div>
              <input
                value={languageDraft}
                onChange={(e) => setLanguageDraft(e.target.value)}
                onBlur={commitLanguage}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                placeholder="例如：简体中文、English、日本語"
                maxLength={40}
                aria-label="回复语言"
                className="h-9 w-56 shrink-0 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
              />
            </div>
          </div>
        </section>

        {/* 组 2：知识溯源与检索 */}
        <section className="rounded-2xl border border-line bg-surface px-5 py-4 divide-y divide-line/70">
          <ToggleRow
            title="默认严格依据资料回答"
            description="即使未手动打开输入框的「仅知识库」，挂载知识库时也要求优先引用资料证据，资料未提及的内容明确说明，不主动用通用常识补全。"
            checked={settings.strictKnowledgeGrounding}
            onChange={(v) => updateField('strictKnowledgeGrounding', v)}
          />

          <ToggleRow
            title="引用编号核验"
            description="回答完成后自动检查 [1]、[2] 等引用编号是否对应真实检索到的原文片段，并在溯源详情中记录核验结果。"
            checked={settings.citationValidation}
            onChange={(v) => updateField('citationValidation', v)}
          />

          <ToggleRow
            title="主动补充检索"
            description="允许模型在首轮资料不足时主动调用「检索知识库」工具继续查证。关闭后只根据首轮检索资料作答，减少工具调用轮次、响应更快。"
            checked={settings.proactiveRetrieval}
            onChange={(v) => updateField('proactiveRetrieval', v)}
          />
        </section>

        {/* 组 3：外部工具交互 */}
        <section className="rounded-2xl border border-line bg-surface px-5 py-4">
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-ink">外部扩展（MCP）确认策略</div>
              <p className="mt-1.5 text-body-sm leading-relaxed text-muted">
                控制外部 MCP 工具（如 Notion、连接与扩展中的服务）执行前是否需要你手动确认。「只读自动执行」下搜索、查询、读取会直接运行，仅写入操作弹确认卡片。
              </p>
            </div>
            <div className="w-52 shrink-0 pt-0.5">
              <ModelSelect
                value={settings.externalMcpConfirmation}
                options={EXTERNAL_MCP_POLICY_OPTIONS}
                onChange={(val) => updateField('externalMcpConfirmation', val as ExternalMcpConfirmationPolicy)}
                ariaLabel="外部扩展（MCP）确认策略"
              />
            </div>
          </div>
        </section>

        {/* 组 4：桌面快捷浮窗（仅桌面端显示） */}
        {quickBarStatus?.supported && (
          <section className="divide-y divide-line/70 rounded-2xl border border-line bg-surface px-5 py-4">
            <ToggleRow
              title="桌面全局快捷浮窗"
              description="在任意软件里按下全局快捷键即可呼出轻量化浮窗，随时速问知识库与个人记忆，或一键将灵感与剪贴板存入笔记。"
              checked={quickBarStatus.enabled}
              disabled={quickBarBusy}
              onChange={(value) => void updateQuickBar({ enabled: value })}
            />

            <div className={cn('flex flex-wrap items-center justify-between gap-4 pt-4', !quickBarStatus.enabled && 'opacity-55')}>
              <div className="min-w-0 flex-1">
                <div className="text-body font-medium text-ink">呼出快捷键</div>
                <p className="mt-1 text-body-sm text-muted">
                  {quickBarStatus.enabled
                    ? (quickBarStatus.registered ? '快捷键已就绪，随时可呼出。' : '当前组合键被其他应用占用，请切换其他组合。')
                    : '开启全局快捷浮窗后即可使用。'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="w-48">
                  <ModelSelect
                    value={quickBarStatus.accelerator}
                    options={quickBarAcceleratorOptions}
                    onChange={(val) => void updateQuickBar({ accelerator: String(val) })}
                    ariaLabel="全局快捷浮窗快捷键"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void window.knowriaDesktop?.toggleQuickBar?.()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink transition-colors hover:bg-hover"
                >
                  <Command size={13} className="text-secondary" />
                  <span>立即呼出</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* 组 5：文件预览渲染 */}
        <section className="divide-y divide-line/70 rounded-2xl border border-line bg-surface px-5 py-4">
          <ToggleRow
            title="本机 LibreOffice 排版增强"
            description="默认关闭：使用 Knowria 内置渲染引擎预览 Word/PPT/PDF/Excel，不依赖电脑安装任何外部软件。开启后：若本机已安装 LibreOffice，将用原生排版引擎渲染 Office 页面，还原度更高（首次转换约 1–3 秒）。"
            checked={nativeOffice}
            onChange={(v) => { setNativeOffice(v); writeNativeOfficeEnabled(v); notifySuccess(v ? '已开启本机 LibreOffice 排版增强' : '已切换为内置纯前端渲染引擎'); }}
          />

          <div className="flex items-center justify-between gap-4 pt-4">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-ink">随身伴侣模式（手机 / 平板 PWA）</div>
              <p className="mt-1 text-body-sm leading-relaxed text-muted">
                在局域网或自托管地址访问 <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-caption text-ink">/?view=companion</code>，即可在手机上快速收集笔记、阅读后台简报并审批操作确认卡片。
              </p>
            </div>
            <a
              href="/?view=companion"
              target="_blank"
              rel="noreferrer"
              className="mc-btn mc-btn-secondary shrink-0"
            >
              <span>打开伴侣页</span>
            </a>
          </div>
        </section>

        {onRunOnboarding && (
          <section className="rounded-2xl border border-line bg-surface px-5 py-4">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-body font-medium text-ink">新手初始化向导</div>
                <p className="mt-1 text-body-sm leading-relaxed text-muted">重新打开独立初始化引导页，快速接入模型服务或导入首批知识库资料。</p>
              </div>
              <button type="button" onClick={onRunOnboarding} className="mc-btn mc-btn-secondary shrink-0">
                <RotateCcw size={13} />
                <span>重新运行初始化向导</span>
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
