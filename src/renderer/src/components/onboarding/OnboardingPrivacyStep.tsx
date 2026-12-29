import { useEffect, useState } from 'react';
import { Loader2, Lock, PlugZap, Shield } from 'lucide-react';
import { Switch } from 'tdesign-react';
import type { AgentBehaviorSettings, ExternalMcpConfirmationPolicy } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { ModelSelect } from '../ui/ModelSelect';

interface PluginItem {
  id: string;
  name: string;
  tagline: string;
}

export interface PrivacyDraft {
  mcpPolicy: ExternalMcpConfirmationPolicy;
  disabledPluginIds: string[];
  sandboxTimeoutSeconds: number;
  ready: boolean;
}

interface OnboardingPrivacyStepProps {
  draft: PrivacyDraft;
  onChange: (patch: Partial<PrivacyDraft>) => void;
}

export function OnboardingPrivacyStep({ draft, onChange }: OnboardingPrivacyStepProps) {
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const [behavior, pluginRes] = await Promise.all([
          api.getAgentBehaviorSettings({ silent: true }),
          api.listPlugins({ silent: true }),
        ]);
        if (cancelled) return;
        setPlugins(pluginRes.plugins.map(p => ({ id: p.id, name: p.name, tagline: p.tagline })));
        if (!draft.ready) {
          onChange({
            mcpPolicy: behavior.externalMcpConfirmation || 'read_only_auto',
            disabledPluginIds: pluginRes.settings.disabledPluginIds || [],
            sandboxTimeoutSeconds: pluginRes.settings.sandboxTimeoutSeconds || 30,
            ready: true,
          });
        }
      } catch {
        if (!cancelled) onChange({ ready: true });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePlugin = (id: string, enabled: boolean) => {
    const set = new Set(draft.disabledPluginIds);
    if (enabled) set.delete(id);
    else set.add(id);
    onChange({ disabledPluginIds: Array.from(set) });
  };

  if (loading && !draft.ready) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-surface py-14 text-body-sm text-muted">
        <Loader2 size={18} className="animate-spin text-brand-fg" />
        <span>正在加载偏好设置…</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* MCP 外部工具确认策略 */}
      <div className="rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center gap-2">
          <PlugZap size={16} className="text-brand-fg" />
          <h3 className="text-body font-medium text-ink">外部扩展（MCP）执行权限</h3>
        </div>
        <p className="mt-1.5 text-body-sm leading-relaxed text-muted">当你接入 Notion、飞书等外部工具时，Knowria 调用它们之前是否需要征得你的同意？</p>
        <div className="mt-3 w-full max-w-sm">
          <ModelSelect
            ariaLabel="外部扩展确认策略"
            value={draft.mcpPolicy}
            onChange={(v) => onChange({ mcpPolicy: v as ExternalMcpConfirmationPolicy })}
            options={[
              { value: 'read_only_auto', label: '只读自动执行，写入需我确认（推荐）' },
              { value: 'confirm_all', label: '所有外部工具调用都先问我' },
              { value: 'auto_all', label: '全部信任，自动执行所有外部工具' },
            ]}
          />
        </div>
      </div>

      {/* 沙箱超时 */}
      <div className="rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-6">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Shield size={16} className="text-brand-fg" />
              <h3 className="text-body font-medium text-ink">沙箱脚本最长运行时间</h3>
            </div>
            <p className="mt-1 text-body-sm text-muted">AI 编写的脚本处理超大表格时最多允许运行多久，超时自动终止。</p>
          </div>
          <div className="w-36 shrink-0">
            <ModelSelect
              ariaLabel="沙箱脚本超时"
              value={String(draft.sandboxTimeoutSeconds)}
              onChange={(v) => onChange({ sandboxTimeoutSeconds: Number(v) })}
              options={[
                { value: '15', label: '15 秒' },
                { value: '30', label: '30 秒（默认）' },
                { value: '60', label: '60 秒' },
                { value: '120', label: '120 秒' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* 内置插件开关 */}
      <div className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="text-body font-medium text-ink">内置插件（可在对话里直接生成和修改文件）</h3>
        <p className="mt-1 text-body-sm text-muted">默认全部开启。不需要的插件可以暂时关掉，之后随时能在「设置 → 插件」里改回来。</p>
        <div className="mt-3 divide-y divide-line">
          {plugins.map(p => (
            <div key={p.id} className="flex items-center justify-between gap-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-body-sm font-medium text-ink">{p.name}</div>
                <p className="text-caption text-muted">{p.tagline}</p>
              </div>
              <div className="shrink-0">
                <Switch
                  value={!draft.disabledPluginIds.includes(p.id)}
                  onChange={val => togglePlugin(p.id, Boolean(val))}
                  aria-label={`启用插件 ${p.name}`}
                  label={['', '']}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-start gap-2 px-1 text-caption text-muted">
        <Lock size={13} className="mt-0.5 shrink-0" />
        <span>行为偏好保存在当前实例设置中，个人引导完成状态仅记录在你自己的账号下。</span>
      </div>
    </div>
  );
}

export function buildFullBehaviorUpdate(current: AgentBehaviorSettings, mcpPolicy: ExternalMcpConfirmationPolicy): AgentBehaviorSettings {
  return { ...current, externalMcpConfirmation: mcpPolicy };
}
