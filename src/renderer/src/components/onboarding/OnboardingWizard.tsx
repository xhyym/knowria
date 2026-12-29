import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { AgentBehaviorSettings, ExternalMcpConfirmationPolicy, KnowledgeBase } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { notifyError, notifySuccess } from '../../lib/notify';
import { cn } from '../../lib/cn';
import { OnboardingEnvStep } from './OnboardingEnvStep';
import { OnboardingModelStep } from './OnboardingModelStep';
import { OnboardingStorageStep } from './OnboardingStorageStep';
import { OnboardingPrivacyStep, type PrivacyDraft } from './OnboardingPrivacyStep';

interface OnboardingWizardProps {
  open: boolean;
  isAutoTrigger: boolean;
  canManageInstance: boolean;
  currentChatBaseUrl: string;
  currentChatModel: string;
  knowledgeBases: KnowledgeBase[];
  onClose: () => void;
  onModelConfigurationSaved: () => Promise<void>;
  onKnowledgeBasesChanged: () => Promise<void>;
}

const STEPS = [
  { title: '环境自检', desc: '确认本机存储、密钥与沙箱运行就绪' },
  { title: '接入对话模型', desc: '选择服务商，贴入 Key 一键连通' },
  { title: '数据与知识库', desc: '确认存放位置，导入第一批资料' },
  { title: '隐私与插件', desc: '设置外部工具权限与插件开关' },
];

export function OnboardingWizard({
  open,
  isAutoTrigger,
  canManageInstance,
  currentChatBaseUrl,
  currentChatModel,
  knowledgeBases,
  onClose,
  onModelConfigurationSaved,
  onKnowledgeBasesChanged,
}: OnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [maxVisited, setMaxVisited] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [modelSavedFlag, setModelSavedFlag] = useState(false);

  const [privacyDraft, setPrivacyDraft] = useState<PrivacyDraft>({
    mcpPolicy: 'read_only_auto',
    disabledPluginIds: [],
    sandboxTimeoutSeconds: 30,
    ready: false,
  });

  // 每次重新打开时重置到第 0 步
  useEffect(() => {
    if (open) {
      setStep(0);
      setMaxVisited(0);
      setFinishing(false);
      setSkipping(false);
      setPrivacyDraft({ mcpPolicy: 'read_only_auto', disabledPluginIds: [], sandboxTimeoutSeconds: 30, ready: false });
    }
  }, [open]);

  const handleModelSavedFlagChange = useCallback((saved: boolean) => setModelSavedFlag(saved), []);
  const handleStorageWarning = useCallback((warn: boolean) => setStorageWarning(warn), []);

  const handleFinish = useCallback(async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      // 合并完整行为对象再保存，避免覆盖其他行为字段默认值
      let currentBehavior: AgentBehaviorSettings | null = null;
      try {
        currentBehavior = await api.getAgentBehaviorSettings({ silent: true });
      } catch { currentBehavior = null; }
      if (currentBehavior) {
        await api.saveAgentBehaviorSettings(
          { ...currentBehavior, externalMcpConfirmation: privacyDraft.mcpPolicy as ExternalMcpConfirmationPolicy },
          { silent: true },
        );
      }
      await api.savePluginSettings({
        disabledPluginIds: privacyDraft.disabledPluginIds,
        sandboxTimeoutSeconds: privacyDraft.sandboxTimeoutSeconds,
      });
      await api.saveOnboardingStatus({ completed: true, skipped: false }, { silent: true });
      notifySuccess('初始化完成，开始使用 Knowria 吧');
      onClose();
    } catch (err) {
      notifyError(err instanceof Error ? err.message : '保存初始化设置失败', err);
    } finally {
      setFinishing(false);
    }
  }, [finishing, privacyDraft, onClose]);

  const handleSkip = useCallback(async () => {
    if (skipping) return;
    setSkipping(true);
    try {
      await api.saveOnboardingStatus({ skipped: true }, { silent: true });
      onClose();
    } catch {
      // 状态保存失败也允许退出，但本次会话内不循环弹出
      onClose();
    } finally {
      setSkipping(false);
    }
  }, [skipping, onClose]);

  const goNext = () => {
    const next = Math.min(STEPS.length - 1, step + 1);
    setStep(next);
    setMaxVisited(prev => Math.max(prev, next));
  };

  const goPrev = () => setStep(prev => Math.max(0, prev - 1));

  if (!open) return null;

  // 第 2 步「下一步」是否放行：未配过模型且本次也没保存过时给出轻提示但仍允许跳过（不卡用户）
  const primaryLabel = step === STEPS.length - 1 ? '完成，开始使用' : '下一步';

  const wizard = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Knowria 初始化向导"
      className="fixed inset-0 z-[3500] flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
    >
      <div className="flex h-[min(680px,calc(100vh-32px))] w-[min(980px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line bg-canvas text-ink shadow-popover md:flex-row">
        {/* 左侧步骤导航 */}
        <aside className="hidden w-[240px] shrink-0 flex-col justify-between border-r border-line bg-sidebar px-5 py-6 md:flex">
          <div>
            <div className="flex items-center gap-2.5">
              <img src="/knowria-app-icon.svg" alt="Knowria" className="h-9 w-9 rounded-xl" />
              <div>
                <p className="text-[15px] font-semibold tracking-[-0.02em] text-ink">欢迎使用 Knowria</p>
                <p className="text-[11px] text-muted">本地优先 · 可信溯源</p>
              </div>
            </div>

            <div className="mt-8 space-y-1.5">
              {STEPS.map((s, idx) => {
                const isCurrent = idx === step;
                const isDone = idx < step || (idx === 1 && modelSavedFlag && step > 1);
                const reachable = idx <= Math.max(maxVisited, step) || (isAutoTrigger && idx < step);
                return (
                  <button
                    key={s.title}
                    type="button"
                    onClick={() => {
                      if (idx <= Math.max(maxVisited, step) || idx < step) setStep(idx);
                    }}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                      isCurrent ? 'bg-brand-soft text-brand-fg' : reachable ? 'text-secondary hover:bg-hover' : 'text-muted/70',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold',
                        isCurrent ? 'bg-accent text-accent-fg' : isDone || idx < step ? 'bg-brand-soft text-brand-fg' : 'bg-subtle text-muted',
                      )}
                    >
                      {idx < step ? <Check size={13} /> : idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className={cn('text-body-sm font-medium', isCurrent ? 'text-brand-fg' : 'text-ink')}>{s.title}</div>
                      <div className="text-[11px] leading-snug text-muted">{idx === step ? s.desc : ''}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl bg-subtle/60 p-3 text-caption leading-relaxed text-muted">
            <div className="flex items-center gap-1.5 font-medium text-secondary">
              <ShieldCheck size={13} className="text-brand-fg" />
              <span>数据留在你的电脑</span>
            </div>
            <p className="mt-1">文件与对话默认保存在本机，密钥只存入加密凭据库。</p>
          </div>
        </aside>

        {/* 右侧主内容 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-[76px] shrink-0 items-start justify-between border-b border-line bg-canvas px-6 pt-5">
            <div>
              <h2 className="text-[20px] font-semibold leading-7 tracking-[-0.02em] text-ink">{STEPS[step]!.title}</h2>
              <p className="mt-0.5 text-body-sm text-muted">{STEPS[step]!.desc}</p>
            </div>
            {isAutoTrigger && step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => void handleSkip()}
                disabled={skipping}
                className="text-caption text-muted hover:text-ink"
              >
                {skipping ? '跳过中…' : '暂时跳过'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { if (isAutoTrigger) void handleSkip(); else onClose(); }}
                title={isAutoTrigger ? '暂时跳过初始化' : '关闭向导'}
                aria-label="关闭向导"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink"
              >
                <X size={16} />
              </button>
            )}
          </header>

          <main className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {/* 每一步均保持挂载不可见会导致大量后台拉取，按当前步渲染但保持状态在外层或通过 refs 维护；这里按需渲染当前步骤 */}
            {step === 0 && <OnboardingEnvStep onStorageWarning={handleStorageWarning} />}
            {step === 1 && (
              <OnboardingModelStep
                canManageInstance={canManageInstance}
                currentChatBaseUrl={currentChatBaseUrl}
                currentChatModel={currentChatModel}
                onSaved={onModelConfigurationSaved}
                onModelSavedFlagChange={handleModelSavedFlagChange}
              />
            )}
            {step === 2 && (
              <OnboardingStorageStep
                canManageInstance={canManageInstance}
                knowledgeBases={knowledgeBases}
                onKnowledgeBasesChanged={onKnowledgeBasesChanged}
              />
            )}
            {step === 3 && <OnboardingPrivacyStep draft={privacyDraft} onChange={patch => setPrivacyDraft(prev => ({ ...prev, ...patch }))} />}
          </main>

          <footer className="flex h-16 shrink-0 items-center justify-between border-t border-line bg-canvas px-6">
            <div className="flex items-center gap-2 text-caption text-muted">
              {step === 0 && storageWarning && (
                <span className="text-warning">当前存储目录不可写，请在第 3 步更换目录</span>
              )}
              {step === 1 && !modelSavedFlag && !currentChatModel && (
                <span>也可以先跳过模型配置，之后随时在「设置 → 模型服务」中补充</span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span className="mr-2 text-caption tabular-nums text-muted">{step + 1} / {STEPS.length}</span>
              {step > 0 && (
                <button type="button" onClick={goPrev} disabled={finishing} className="mc-btn mc-btn-secondary">
                  <ChevronLeft size={14} />
                  <span>上一步</span>
                </button>
              )}
              {step < STEPS.length - 1 ? (
                <button type="button" onClick={goNext} className="mc-btn mc-btn-primary">
                  <span>{primaryLabel}</span>
                  <ChevronRight size={14} />
                </button>
              ) : (
                <button type="button" onClick={() => void handleFinish()} disabled={finishing} className="mc-btn mc-btn-primary">
                  {finishing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>{primaryLabel}</span>
                </button>
              )}
            </div>
          </footer>
        </div>
      </div>
    </div>
  );

  return createPortal(wizard, document.body);
}
