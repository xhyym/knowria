import { MotionConfig } from 'framer-motion';
import { QUOTE_TO_CHAT_EVENT } from './lib/quote-to-chat';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ChatWorkspace } from './components/chat/ChatWorkspace';
import { SharedKnowledgeView } from './components/knowledge/SharedKnowledgeView';
import { CommandPalette } from './components/common/CommandPalette';
import { confirmAction } from './components/ui/ConfirmDialogHost';
import { CornerCompanionMascot } from './components/mascot/MascotMounts';
import { ThemeWardrobeDialog } from './components/settings/ThemeWardrobeDialog';
import { SettingsDialog, type SettingsSectionId } from './components/settings/SettingsDialog';
import { HeaderBar } from './components/layout/HeaderBar';
import { GlobalPreviewDock, useGlobalPreview } from './components/preview/GlobalPreviewProvider';
import { Sidebar } from './components/layout/Sidebar';
import { useTheme } from './hooks/useTheme';
import { useFestivalTheme } from './lib/festival-theme-store';
import { FestivalOverlay } from './components/festival/FestivalOverlay';
import { api, ApiRequestError, getActiveWorkspaceId, registerAuthenticationExpiredHandler, setActiveWorkspaceId } from './lib/api';
import { refreshIconRegistry } from './lib/icon-registry';
import { notifyError, notifyInfo, notifySuccess, notifyTaskResult } from './lib/notify';
import { beginOidcLogin, clearOidcAccessToken, completeOidcCallback, hasOidcAccessToken, type OidcAuthConfiguration } from './lib/oidc-auth';
import { isWorkspaceSyncInProgress, readSyncClientSettings, SYNC_COMPLETED_EVENT, SYNC_CONFIGURATION_EVENT, synchronizeWorkspaceWithRemote } from './lib/sync-client';
import type {
  ActiveSection,
  ChatMessage,
  ChatThreadSummary,
  CitationItem,
  ComposerAttachment,
  GlobalModelSettings,
  BackgroundTask,
  HarnessMessageTrace,
  HarnessRunDetail,
  HarnessToolConfirmationRequest,
  HarnessTaskMode,
  HarnessTraceStep,
  KnowledgeBase,
  NoteSummary,
  McpServerRecord,
  RemoteModelInfo,
  WorkspaceRecord,
} from './types/workspace';

import type { KnowledgeBaseTab } from './components/knowledge/KnowledgeBaseView';
const KnowledgeBaseView = lazy(() => import('./components/knowledge/KnowledgeBaseView').then(module => ({ default: module.KnowledgeBaseView })));
const NotesView = lazy(() => import('./components/notes/NotesView').then(module => ({ default: module.NotesView })));
const SIDEBAR_THREAD_PAGE_SIZE = 30;

function isCompactViewport(): boolean {
  return window.matchMedia('(max-width: 767px)').matches;
}

const fallbackSettings: GlobalModelSettings = {
  chat: {
    providerId: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
  },
  embedding: {
    providerId: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
    dimensions: 0,
  },
  reranker: {
    providerId: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
  },
  audioTranscription: undefined,
  audioSpeech: undefined,
};

function App() {
  const shareToken = typeof window === 'undefined'
    ? null
    : new URLSearchParams(window.location.search).get('share');
  if (shareToken) return <SharedKnowledgeView token={shareToken} />;
  return <WorkspaceApp />;
}

function WorkspaceApp() {
  const {
    theme,
    setTheme,
    toggleTheme,
    themePackId,
    themePack,
    setThemePackId,
    mascotMounts,
    updateMascotMount,
  } = useTheme();
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isWardrobeOpen, setIsWardrobeOpen] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);
  const [canManageInstance, setCanManageInstance] = useState(false);
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState(getActiveWorkspaceId);
  const activeWorkspaceRole = workspaces.find((workspace) => workspace.id === activeWorkspaceId)?.role;
  const canWriteWorkspace = activeWorkspaceRole !== undefined && activeWorkspaceRole !== 'viewer';
  const canManageWorkspace = activeWorkspaceRole === 'owner' || activeWorkspaceRole === 'admin';
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);
  const [authPhase, setAuthPhase] = useState<'checking' | 'login-required' | 'ready' | 'failed'>('checking');
  const [authConfiguration, setAuthConfiguration] = useState<OidcAuthConfiguration>({ enabled: false, audience: [] });
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<ActiveSection>('chat');
  const [kbInitialTab, setKbInitialTab] = useState<KnowledgeBaseTab>('documents');
  const [selectedKbIdForManage, setSelectedKbIdForManage] = useState<string | null>(
    null,
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);

  const [globalSettings, setGlobalSettings] =
    useState<GlobalModelSettings>(fallbackSettings);
  const [availableModels, setAvailableModels] = useState<RemoteModelInfo[]>([]);
  const [selectedChatModel, setSelectedChatModel] = useState('');
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([]);
  const [disabledMcpServerIds, setDisabledMcpServerIds] = useState<string[]>([]);
  const [noteCount, setNoteCount] = useState(0);
  const [recentNotes, setRecentNotes] = useState<NoteSummary[]>([]);
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTask[]>([]);
  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [threadTotal, setThreadTotal] = useState(0);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const activeThreadIdRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasUnsavedNoteChanges, setHasUnsavedNoteChanges] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('appearance');

  // 兼容旧书签 /admin：自动回到工作台根路径并弹出设置中心，避免直接刷新 /admin 时后端 404。
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.protocol === 'file:') return;
    if (window.location.pathname.startsWith('/admin')) {
      window.history.replaceState({}, '', '/');
      setIsSettingsOpen(true);
    }
  }, []);

  const confirmLeaveNotes = useCallback(async (): Promise<boolean> => {
    if (activeSection !== 'notes' || !hasUnsavedNoteChanges) return true;
    return confirmAction({
      title: '放弃未保存的修改？',
      description: '这篇笔记有还没保存的内容，离开后修改会丢失。',
      confirmText: '放弃修改',
      cancelText: '继续编辑',
      danger: true,
    });
  }, [activeSection, hasUnsavedNoteChanges]);

  const openSettings = useCallback(async (section: SettingsSectionId = 'appearance'): Promise<boolean> => {
    if (!await confirmLeaveNotes()) return false;
    setSettingsSection(section);
    setIsSettingsOpen(true);
    if (isCompactViewport()) setIsSidebarOpen(false);
    return true;
  }, [confirmLeaveNotes]);

  const navigateToSection = useCallback(async (section: ActiveSection): Promise<boolean> => {
    if (section !== activeSection && !await confirmLeaveNotes()) return false;
    setIsSettingsOpen(false);
    setActiveSection(section);
    if (section === 'knowledge') {
      setSelectedKbIdForManage(null);
      setKbInitialTab('documents');
    }
    if (isCompactViewport()) setIsSidebarOpen(false);
    return true;
  }, [activeSection, confirmLeaveNotes]);

  const confirmSwitchNote = useCallback(async (noteId: string): Promise<boolean> => {
    if (activeSection !== 'notes' || noteId === selectedNoteId || !hasUnsavedNoteChanges) return true;
    return confirmAction({
      title: '放弃当前笔记的修改？',
      description: '切换到另一篇笔记会丢失当前还没保存的内容。',
      confirmText: '放弃并切换',
      cancelText: '继续编辑',
      danger: true,
    });
  }, [activeSection, hasUnsavedNoteChanges, selectedNoteId]);

  const [selectedKnowledgeBaseIds, setSelectedKnowledgeBaseIds] = useState<string[]>([]);
  const selectedKnowledgeBaseId = selectedKnowledgeBaseIds[0] ?? null;
  const handleChangeKnowledgeBaseIds = useCallback((ids: string[]) => {
    const clean = [...new Set(ids.map(id => id.trim()).filter(Boolean))].slice(0, 5);
    setSelectedKnowledgeBaseIds(clean);
  }, []);
  const [taskMode, setTaskMode] = useState<HarnessTaskMode>('answer');
  const [ragOnly, setRagOnly] = useState(false);
  useEffect(() => {
    if (selectedKnowledgeBaseIds.length === 0 && ragOnly) setRagOnly(false);
  }, [selectedKnowledgeBaseIds, ragOnly]);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<HarnessToolConfirmationRequest | null>(null);
  const [messageTraces, setMessageTraces] = useState<Record<string, HarnessMessageTrace>>({});

  const [activeCitations, setActiveCitations] = useState<CitationItem[]>([]);
  const [isCitationDrawerOpen, setIsCitationDrawerOpen] = useState(false);
  const [activeCitationIndex, setActiveCitationIndex] = useState<number | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);
  const streamRafRef = useRef<number | null>(null);
  const confirmationRequestRef = useRef<string | null>(null);
  const workspaceLoadSequenceRef = useRef(0);
  const taskStatusRef = useRef<Map<string, BackgroundTask['status']> | null>(null);
  const threadLoadSequenceRef = useRef(0);
  const autoSyncRunningRef = useRef(false);
  const autoSyncAbortRef = useRef<AbortController | null>(null);
  const autoSyncConfigRef = useRef<string | null>(null);
  const isMacDesktop = window.knowriaDesktop?.platform === 'darwin';

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    if (authPhase !== 'ready' || !canWriteWorkspace || !activeWorkspaceRole) return;
    let isCurrentEffect = true;
    const runAutomaticSync = async (): Promise<void> => {
      const settings = readSyncClientSettings();
      const configKey = JSON.stringify([settings.remoteBaseUrl, settings.autoSyncEnabled, activeWorkspaceId]);
      if (autoSyncRunningRef.current) {
        if (autoSyncConfigRef.current !== configKey) autoSyncAbortRef.current?.abort();
        return;
      }
      if (!isCurrentEffect || !settings.autoSyncEnabled || !settings.remoteBaseUrl
        || isWorkspaceSyncInProgress(settings.remoteBaseUrl, activeWorkspaceId)) return;
      const controller = new AbortController();
      autoSyncAbortRef.current = controller;
      autoSyncConfigRef.current = configKey;
      autoSyncRunningRef.current = true;
      try {
        await synchronizeWorkspaceWithRemote({
          remoteBaseUrl: settings.remoteBaseUrl,
          workspaceId: activeWorkspaceId,
          workspaceRole: activeWorkspaceRole,
          signal: controller.signal,
        });
      } catch (error) {
        if (!controller.signal.aborted && !(error instanceof Error && error.message === '当前工作区已有同步任务正在运行')) {
          console.error('工作区自动同步失败，当前页游标不会越过未完成的变更。请在工作区页面检查连接状态后重试。', { workspaceId: activeWorkspaceId, error });
        }
      } finally {
        if (autoSyncAbortRef.current === controller) autoSyncAbortRef.current = null;
        if (autoSyncConfigRef.current === configKey) autoSyncConfigRef.current = null;
        autoSyncRunningRef.current = false;
      }
    };
    void runAutomaticSync();
    const timer = window.setInterval(() => void runAutomaticSync(), 60_000);
    window.addEventListener(SYNC_CONFIGURATION_EVENT, runAutomaticSync);
    return () => {
      isCurrentEffect = false;
      window.clearInterval(timer);
      window.removeEventListener(SYNC_CONFIGURATION_EVENT, runAutomaticSync);
      autoSyncAbortRef.current?.abort();
    };
  }, [activeWorkspaceId, activeWorkspaceRole, authPhase, canWriteWorkspace]);

  const stopStreamAnimation = useCallback(() => {
    if (streamRafRef.current !== null) {
      window.cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = null;
    }
  }, []);

  const refreshKnowledgeBases = useCallback(async () => {
    const list = await api.listKnowledgeBases();
    setKnowledgeBases(list);
    setSelectedKbIdForManage((prev) =>
      prev && list.some((item) => item.id === prev) ? prev : null,
    );
  }, []);

  const showActionNotice = useCallback((message: string, variant: 'success' | 'error' | 'info' = 'success'): void => {
    if (variant === 'error') notifyError(message);
    else if (variant === 'info') notifyInfo(message);
    else notifySuccess(message);
  }, []);

  const refreshThreads = useCallback(async () => {
    const page = await api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE });
    setThreads(page.items);
    setThreadTotal(page.total);
  }, []);

  const refreshNotes = useCallback(async () => {
    const page = await api.listNotePage({ limit: 8 });
    setNoteCount(page.total);
    setRecentNotes(page.items);
  }, []);

  const reloadWorkspaceData = useCallback(async () => {
    const requestSequence = ++workspaceLoadSequenceRef.current;
    threadLoadSequenceRef.current += 1;
    const [kbs, threadPage, notePage] = await Promise.all([api.listKnowledgeBases(), api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE }), api.listNotePage({ limit: 8 })]);
    if (requestSequence !== workspaceLoadSequenceRef.current) return;
    setKnowledgeBases(kbs);
    setSelectedKbIdForManage(null);
    setThreads(threadPage.items);
    setThreadTotal(threadPage.total);
    setNoteCount(notePage.total);
    setRecentNotes(notePage.items);
    setActiveThreadId(null);
    setMessages([]);
    handleChangeKnowledgeBaseIds([]);
    setTaskMode('answer');
    setRagOnly(false);
    setSelectedNoteId(null);
  }, []);

  const globalPreview = useGlobalPreview();
  useEffect(() => {
    const onPreviewOpened = () => { setIsSidebarOpen(false); };
    window.addEventListener('knowria-preview-opened', onPreviewOpened);
    return () => window.removeEventListener('knowria-preview-opened', onPreviewOpened);
  }, []);

  useEffect(() => {
    const onQuote = (e: Event) => {
      const detail = (e as CustomEvent<{ quote?: string }>).detail;
      if (!detail?.quote) return;
      setDraft(prev => {
        const trimmed = prev.trim();
        return trimmed ? `${trimmed}\n\n${detail.quote}` : String(detail.quote);
      });
      setActiveSection('chat');
      setTimeout(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="问点什么"]') || document.querySelector('main textarea');
        if (ta) {
          ta.focus();
          const len = ta.value.length;
          try { ta.setSelectionRange(len, len); } catch { /* ignore */ }
        }
      }, 80);
    };
    window.addEventListener(QUOTE_TO_CHAT_EVENT, onQuote);
    return () => window.removeEventListener(QUOTE_TO_CHAT_EVENT, onQuote);
  }, []);
  const refreshWorkspaceDataAfterSync = useCallback(async (workspaceId: string): Promise<void> => {
    if (workspaceId !== activeWorkspaceId || getActiveWorkspaceId() !== workspaceId) return;
    const requestSequence = ++workspaceLoadSequenceRef.current;
    try {
      const [workspaceList, kbs, threadPage, notePage] = await Promise.all([
        api.listWorkspaces(),
        api.listKnowledgeBases(),
        api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE }),
        api.listNotePage({ limit: 8 }),
      ]);
      if (requestSequence !== workspaceLoadSequenceRef.current || getActiveWorkspaceId() !== workspaceId) return;
      setWorkspaces(workspaceList);
      setKnowledgeBases(kbs);
      setSelectedKbIdForManage(current => current && kbs.some(item => item.id === current) ? current : null);
      setSelectedKnowledgeBaseIds(current => current.filter(id => kbs.some(kb => kb.id === id)));
      setThreads(threadPage.items);
      setThreadTotal(threadPage.total);
      setNoteCount(notePage.total);
      setRecentNotes(notePage.items);
      const currentThreadId = activeThreadIdRef.current;
      if (!currentThreadId) return;
      try {
        const detail = await api.getThread(currentThreadId);
        if (requestSequence !== workspaceLoadSequenceRef.current || activeThreadIdRef.current !== currentThreadId) return;
        setThreads(current => [detail, ...current.filter(item => item.id !== currentThreadId)].slice(0, SIDEBAR_THREAD_PAGE_SIZE));
        if (!isStreaming) {
          setMessages(detail.messages);
        }
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.statusCode !== 404) throw error;
        if (requestSequence === workspaceLoadSequenceRef.current && activeThreadIdRef.current === currentThreadId) {
          activeThreadIdRef.current = null;
          setActiveThreadId(null);
          setMessages([]);
        }
      }
    } catch (error) {
      console.error('同步后的工作区内容刷新失败，切换工作区或重新打开页面后仍可读取已同步数据。', { workspaceId, error });
    }
  }, [activeWorkspaceId, isStreaming]);

  useEffect(() => {
    const handleSyncCompleted = (event: Event): void => {
      const detail = (event as CustomEvent<{ workspaceId?: unknown }>).detail;
      if (typeof detail?.workspaceId === 'string') void refreshWorkspaceDataAfterSync(detail.workspaceId);
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, handleSyncCompleted);
    return () => window.removeEventListener(SYNC_COMPLETED_EVENT, handleSyncCompleted);
  }, [refreshWorkspaceDataAfterSync]);

  const handleSelectWorkspace = useCallback(async (workspaceId: string) => {
    if (workspaceId === activeWorkspaceId) return;
    if (!await confirmLeaveNotes()) return;
    if (isCompactViewport()) setIsSidebarOpen(false);
    const previousWorkspaceId = activeWorkspaceId;
    threadLoadSequenceRef.current += 1;
    streamAbortRef.current?.abort();
    stopStreamAnimation();
    setIsStreaming(false);
    setPendingConfirmation(null);
    confirmationRequestRef.current = null;
    setWorkspaceNotice(null);
    setActiveWorkspaceId(workspaceId);
    setActiveWorkspaceIdState(workspaceId);
    try {
      await reloadWorkspaceData();
    } catch (error) {
      if (getActiveWorkspaceId() === workspaceId) {
        setActiveWorkspaceId(previousWorkspaceId);
        setActiveWorkspaceIdState(previousWorkspaceId);
      }
      setWorkspaceNotice(error instanceof Error ? `切换工作区失败：${error.message}` : '切换工作区失败，请检查服务连接');
    }
  }, [activeWorkspaceId, confirmLeaveNotes, reloadWorkspaceData, stopStreamAnimation]);

  const handleCreateTeamWorkspace = useCallback(async (name: string) => {
    const created = await api.createTeamWorkspace(name);
    const workspaceList = await api.listWorkspaces();
    setWorkspaces(workspaceList);
    const workspace = workspaceList.find((item) => item.id === created.id);
    if (!workspace) throw new Error('团队空间已创建，但当前账号的空间列表没有返回该空间');
    setWorkspaceNotice(null);
    setActiveWorkspaceId(workspace.id);
    setActiveWorkspaceIdState(workspace.id);
    await reloadWorkspaceData();
  }, [reloadWorkspaceData]);

  const bootstrap = useCallback(async () => {
    try {
      const auth = await api.getAuthConfiguration();
      setAuthConfiguration(auth);
      await completeOidcCallback();
      if (auth.enabled && !hasOidcAccessToken()) {
        setAuthPhase('login-required');
        return;
      }
      await api.health();
      setServerOnline(true);
      let acceptedWorkspaceId: string | undefined;
      const inviteToken = new URL(window.location.href).searchParams.get('invite');
      if (inviteToken) {
        const accepted = await api.acceptWorkspaceInvitation(inviteToken);
        acceptedWorkspaceId = accepted.workspaceId;
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('invite');
        window.history.replaceState(null, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
      }
      const workspaceList = await api.listWorkspaces();
      setWorkspaces(workspaceList);
      const preferredWorkspaceId = acceptedWorkspaceId ?? getActiveWorkspaceId();
      const initialWorkspace = workspaceList.find((workspace) => workspace.id === preferredWorkspaceId) ?? workspaceList[0];
      if (!initialWorkspace) throw new Error('当前账号没有可访问的工作区');
      setActiveWorkspaceId(initialWorkspace.id);
      setActiveWorkspaceIdState(initialWorkspace.id);
      const [settings, kbs, threadPage, notePage] = await Promise.all([
        api.getSettings(),
        api.listKnowledgeBases(),
        api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE }),
        api.listNotePage({ limit: 8 }),
      ]);
      const capabilities = await api.getSessionCapabilities();
      setCanManageInstance(capabilities.canManageInstance);

      setGlobalSettings(settings);
      setSelectedChatModel((prev) => prev || settings.chat.model);
      setKnowledgeBases(kbs);
      setSelectedKbIdForManage((prev) => (prev && kbs.some((item) => item.id === prev) ? prev : null));
      setThreads(threadPage.items);
      setThreadTotal(threadPage.total);
      setNoteCount(notePage.total);
      setRecentNotes(notePage.items);

      if (settings.chat.baseUrl.trim() && settings.chat.model.trim()) {
        // 拉取远端模型目录失败属于可降级辅助项，不应触发全局报错诊断面板；模型列表可在设置页手动刷新。
        Promise.all([
          api.listModels(undefined, { silent: true }).then(res => res.models).catch(() => [] as RemoteModelInfo[]),
          api.getModelConfiguration().then(c => c.customChatModels ?? []).catch(() => [] as { id: string; model: string; profileId: string }[]),
        ]).then(([remote, custom]) => {
          const merged = [...remote];
          for (const entry of custom) {
            if (!merged.some(m => m.id === entry.model)) merged.push({ id: entry.model, name: entry.model });
          }
          if (settings.chat.model && !merged.some(m => m.id === settings.chat.model)) merged.unshift({ id: settings.chat.model, name: settings.chat.model });
          if (merged.length > 0) setAvailableModels(merged);
        }).catch(() => {});
      }
      if (acceptedWorkspaceId) {
        setWorkspaceNotice('已加入团队空间，可以开始查看共享内容。');
        setActiveSection('chat');
        setSettingsSection('workspace');
        setIsSettingsOpen(true);
      }
      setAuthPhase('ready');
    } catch (error) {
      setServerOnline(false);
      setAuthPhase('failed');
      setAuthError(error instanceof Error ? error.message : '连接服务或完成身份认证失败，请检查认证配置后重试。');
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (authPhase !== 'ready') return undefined;
    let disposed = false;
    const taskLabels: Record<BackgroundTask['type'], string> = {
      'document-import': '资料导入',
      'knowledge-base-reindex': '重建索引',
      'legacy-source-migration': '正文迁移',
      'storage-migration': '存储迁移',
    };
    const refreshTasks = async (): Promise<void> => {
      try {
        const nextTasks = await api.listTasks();
        if (disposed) return;
        const previous = taskStatusRef.current;
        const nextStatus = new Map(nextTasks.map((task) => [task.id, task.status]));
        setBackgroundTasks(nextTasks);
        if (previous) {
          for (const task of nextTasks) {
            const before = previous.get(task.id);
            const becameFinished = before !== undefined
              && (before === 'queued' || before === 'running')
              && (task.status === 'succeeded' || task.status === 'failed' || task.status === 'cancelled');
            if (!becameFinished) continue;
            const label = taskLabels[task.type];
            const status = task.status === 'succeeded' ? '已完成' : task.status === 'failed' ? '失败' : '已取消';
            const message = `${label}${status}${task.status === 'failed' ? '，请在任务中心查看错误详情' : ''}`;
            const notice = `${label}${status}${task.errorMessage ? `：${task.errorMessage.slice(0, 180)}` : ''}`;
            notifyTaskResult(notice, task.status === 'failed', () => { openSettings('tasks'); });
            const notify = window.knowriaDesktop?.showNotification;
            if (notify) void notify(`Knowria · ${label}`, message).catch((error: unknown) => {
              console.error('发送后台任务系统通知失败，页面提示仍会保留。', error);
            });
          }
        }
        taskStatusRef.current = nextStatus;
      } catch (error) {
        if (!disposed) console.error('刷新后台任务状态失败，稍后会继续重试。', error);
      }
    };
    void refreshTasks();
    const timer = window.setInterval(() => void refreshTasks(), 3_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [authPhase, activeWorkspaceId, navigateToSection]);

  useEffect(() => {
    registerAuthenticationExpiredHandler(() => {
      clearOidcAccessToken();
      setAuthError('登录状态已过期，请重新登录后继续使用。');
      setAuthPhase(authConfiguration.enabled ? 'login-required' : 'failed');
    });
    return () => registerAuthenticationExpiredHandler(() => undefined);
  }, [authConfiguration.enabled]);

  const handleStartOidcLogin = async () => {
    setAuthError(null);
    try {
      await beginOidcLogin(authConfiguration);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : '无法启动登录流程');
      setAuthPhase('failed');
    }
  };

  const handleNewChat = useCallback(async () => {
    if (!canWriteWorkspace || !await navigateToSection('chat')) return;
    threadLoadSequenceRef.current += 1;
    if (isCompactViewport()) setIsSidebarOpen(false);
    streamAbortRef.current?.abort();
    stopStreamAnimation();
    setIsStreaming(false);
    setPendingConfirmation(null);
    confirmationRequestRef.current = null;
    activeThreadIdRef.current = null;
    setActiveThreadId(null);
    setMessages([]);
    setDraft('');
    setAttachments([]);
    setActiveCitations([]);
    setIsCitationDrawerOpen(false);
    setActiveCitationIndex(null);
  }, [canWriteWorkspace, navigateToSection, stopStreamAnimation]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        handleNewChat();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsCommandOpen((open) => !open);
      } else if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault();
        openSettings(canManageInstance ? 'models' : 'appearance');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleNewChat, openSettings, canManageInstance]);

  const handleSelectThread = async (threadId: string) => {
    if (!await navigateToSection('chat')) return;
    const requestSequence = ++threadLoadSequenceRef.current;
    const requestedWorkspaceId = getActiveWorkspaceId();
    streamAbortRef.current?.abort();
    stopStreamAnimation();
    setIsStreaming(false);
    setPendingConfirmation(null);
    confirmationRequestRef.current = null;
    activeThreadIdRef.current = threadId;
    setActiveThreadId(threadId);
    setIsCitationDrawerOpen(false);
    setActiveCitationIndex(null);

    try {
      const detail = await api.getThread(threadId);
      if (requestSequence !== threadLoadSequenceRef.current || requestedWorkspaceId !== getActiveWorkspaceId()) return;
      setThreads((current) => [detail, ...current.filter((item) => item.id !== threadId)].slice(0, SIDEBAR_THREAD_PAGE_SIZE));
      setMessages(detail.messages);
      handleChangeKnowledgeBaseIds(detail.knowledgeBaseIds && detail.knowledgeBaseIds.length > 0 ? detail.knowledgeBaseIds : (detail.knowledgeBaseId ? [detail.knowledgeBaseId] : []));
      setRagOnly(false);
      if (detail.model) {
        setSelectedChatModel(detail.model);
      }
      const lastWithCitations = [...detail.messages]
        .reverse()
        .find((m) => m.citations && m.citations.length > 0);
      setActiveCitations(lastWithCitations?.citations ?? []);
    } catch (error) {
      if (requestSequence !== threadLoadSequenceRef.current || requestedWorkspaceId !== getActiveWorkspaceId()) return;
      setMessages([]);
      setActiveThreadId(null);
      activeThreadIdRef.current = null;
      handleChangeKnowledgeBaseIds([]);
      setActiveCitations([]);
      notifyError(error instanceof Error ? `打开对话失败：${error.message}` : '打开对话失败，请稍后重试', error);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    if (!canWriteWorkspace) return;
    const confirmed = await confirmAction({
      title: '删除这条对话？',
      description: '对话内容会被永久删除，无法找回。',
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteThread(threadId);
      setThreads((prev) => prev.filter((item) => item.id !== threadId));
      setThreadTotal((count) => Math.max(0, count - 1));
      if (activeThreadId === threadId) {
        activeThreadIdRef.current = null;
        setActiveThreadId(null);
        setMessages([]);
        if (activeSection === 'chat') void handleNewChat();
      }
      try {
        await refreshThreads();
      } catch (error) {
        notifyError(error instanceof Error ? `对话已删除，但列表刷新失败：${error.message}` : '对话已删除，但列表刷新失败，请重新打开页面', error);
      }
    } catch (error) {
      notifyError(error instanceof Error ? `删除对话失败：${error.message}` : '删除对话失败，请稍后重试', error);
    }
  };

  const handleSaveAsNote = async (message: ChatMessage): Promise<boolean> => {
    if (!canWriteWorkspace) return false;
    let created;
    try {
      const title =
        message.content
          .split('\n')[0]
          ?.replace(/^[#*\s-]+/, '')
          .slice(0, 32) || 'AI 回答摘录';
      created = await api.createNote({
        title,
        content: message.content,
        sourceThreadId: activeThreadId,
      });
    } catch (error) {
      notifyError(error instanceof Error ? `保存笔记失败：${error.message}` : '保存笔记失败，请稍后重试', error);
      return false;
    }
    setSelectedNoteId(created.id);
    try {
      await refreshNotes();
      showActionNotice(`已保存到笔记：${created.title || '未命名笔记'}`);
    } catch (error) {
      notifyError(error instanceof Error ? `笔记已创建，但列表刷新失败：${error.message}` : '笔记已创建，但列表刷新失败，请重新打开笔记页', error);
    }
    return true;
  };

  const handleSubmitMessage = async (overrideText?: string, replay?: { runId: string; action: 'resume' | 'retry' }) => {
    if (!canWriteWorkspace) throw new Error('当前工作区为只读角色，无法发送消息');
    if (replay && !await navigateToSection('chat')) return;
    if (isStreaming) throw new Error('当前有一轮对话正在运行，请等待完成后再继续');
    let replayDetail: HarnessRunDetail | null = null;
    let replayThreadMessages: ChatMessage[] | null = null;
    let knowledgeBaseIdsToUse = selectedKnowledgeBaseIds;
    if (replay) {
      replayDetail = await api.getHarnessRun(replay.runId);
      const permitted = replay.action === 'resume' ? replayDetail.actions.canResume : replayDetail.actions.canRetry;
      if (!permitted) throw new Error('此运行当前不满足安全恢复条件，请刷新运行记录后查看详情');
      try {
        replayThreadMessages = (await api.getThread(replayDetail.run.threadId)).messages;
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('对话不存在')) throw error;
        replayThreadMessages = [];
      }
      setActiveThreadId(replayDetail.run.threadId);
      const replayLastUser = [...replayThreadMessages].reverse().find(m => m.role === 'user');
      const replayUserKbIds: string[] = (replayLastUser?.knowledgeBaseIds && replayLastUser.knowledgeBaseIds.length > 0)
        ? replayLastUser.knowledgeBaseIds
        : (replayLastUser?.knowledgeBaseId ? [replayLastUser.knowledgeBaseId] : (replayDetail.run.knowledgeBaseId ? [replayDetail.run.knowledgeBaseId] : []));
      knowledgeBaseIdsToUse = replayUserKbIds;
      handleChangeKnowledgeBaseIds(replayUserKbIds);
      setTaskMode(replayDetail?.run.taskMode ?? taskMode);
      setMessages(replayThreadMessages);
      const lastThreadCitations = [...replayThreadMessages].reverse().find((item) => (item.citations?.length ?? 0) > 0)?.citations ?? [];
      setActiveCitations(lastThreadCitations);
      setIsCitationDrawerOpen(false);
      setActiveCitationIndex(null);
      setPendingConfirmation(null);
      confirmationRequestRef.current = null;
    }
    const content = (replayDetail?.run.query ?? overrideText ?? draft).trim();
    if ((!content && attachments.length === 0) || isStreaming) {
      return;
    }

    const threadIdToUse = replayDetail?.run.threadId ?? activeThreadId;
    const knowledgeBaseIdToUse = knowledgeBaseIdsToUse[0] ?? null;
    const selectedKb =
      knowledgeBases.find((kb) => kb.id === knowledgeBaseIdToUse) ?? null;
    const modelToUse = replayDetail?.run.model || selectedChatModel || globalSettings.chat.model;
    const nowIso = new Date().toISOString();

    const tempUserId = `temp-user-${Date.now()}`;
    const tempAssistantId = `temp-assistant-${Date.now() + 1}`;

    const userMsg: ChatMessage = {
      id: tempUserId,
      threadId: threadIdToUse ?? 'pending',
      role: 'user',
      content: content || `已附加 ${attachments.length} 个文件`,
      knowledgeBaseId: knowledgeBaseIdToUse,
      knowledgeBaseIds: knowledgeBaseIdsToUse.length > 0 ? knowledgeBaseIdsToUse : undefined,
      knowledgeBaseName: selectedKb?.name,
      knowledgeBaseNames: knowledgeBaseIdsToUse.map(id => knowledgeBases.find(k => k.id === id)?.name).filter((n): n is string => Boolean(n)),
      attachments: replayDetail ? [] : attachments.map((a) => a.name),
      ...(attachments.some(a => a.pluginFileId) ? {
        artifacts: attachments.filter(a => a.pluginFileId).map(a => ({ id: a.pluginFileId!, name: a.name, mimeType: a.mimeType || 'application/octet-stream', sizeBytes: a.sizeBytes || 0, kind: 'upload' as const })),
      } : {}),
      createdAt: nowIso,
    };

    const assistantMsg: ChatMessage = {
      id: tempAssistantId,
      threadId: threadIdToUse ?? 'pending',
      role: 'assistant',
      content: '',
      reasoning: '',
      citations: [],
      model: modelToUse,
      createdAt: nowIso,
    };

    const sentAttachments = replayDetail ? [] : [...attachments];
    const messageBase = replayDetail ? replayThreadMessages ?? [] : messages;
    setMessages([...messageBase, userMsg, assistantMsg]);
    if (!replayDetail) {
      setDraft('');
      setAttachments([]);
    }
    setIsStreaming(true);
    setPendingConfirmation(null);
    confirmationRequestRef.current = null;

    const controller = new AbortController();
    streamAbortRef.current = controller;

    let reasoningQueue = '';
    let contentQueue = '';
    let streamFinished = false;
    let finalDoneEvent: Extract<
      import('./types/workspace').ChatStreamEvent,
      { type: 'done' }
    > | null = null;
    let streamErrorText: string | null = null;
    let currentRunId: string | null = null;
    let currentConfirmationCallId: string | null = null;

    const finalizeStream = () => {
      stopStreamAnimation();
      const completedAt = Date.now();
      if (finalDoneEvent) {
        const done = finalDoneEvent;
        setActiveThreadId(done.thread.id);
        setMessages((prev) =>
          prev.map((msg) => (msg.id === tempAssistantId ? done.message : msg)),
        );
        setMessageTraces((prev) => {
          const trace = prev[tempAssistantId];
          if (!trace) return prev;
          const next = { ...prev };
          delete next[tempAssistantId];
          next[done.message.id] = { ...trace, finishedAt: completedAt };
          return next;
        });
        setThreads((prev) => [
          done.thread,
          ...prev.filter((t) => t.id !== done.thread.id),
        ].slice(0, SIDEBAR_THREAD_PAGE_SIZE));
      } else if (streamErrorText) {
        const err = streamErrorText;
        const partialContent = contentQueue.trim();
        if (partialContent) {
          // 已经流式输出了一部分后中断：保留已有内容并标注中断原因
          stopStreamAnimation();
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === tempAssistantId
                ? { ...msg, content: `${msg.content}\n\n— 回答中断：${err}` }
                : msg,
            ),
          );
        } else {
          // 尚未产出任何回答就失败（如未配置模型 / 密钥无效）：撤掉本轮临时气泡（用户消息与占位 AI 消息），退回草稿，保持界面干净
          setMessages((prev) => prev.filter((msg) => msg.id !== tempAssistantId && msg.id !== tempUserId));
          setMessageTraces((prev) => {
            const next = { ...prev };
            delete next[tempAssistantId];
            return next;
          });
          setDraft((prevDraft) => (prevDraft.trim() ? prevDraft : content));
          notifyError(err);
        }
      }
      setIsStreaming(false);
      streamAbortRef.current = null;
    };

    const tickPacer = () => {
      let reasoningChunk = '';
      let contentChunk = '';

      if (reasoningQueue.length > 0) {
        const step = Math.max(2, Math.min(10, Math.ceil(reasoningQueue.length / 8)));
        reasoningChunk = reasoningQueue.slice(0, step);
        reasoningQueue = reasoningQueue.slice(step);
      } else if (contentQueue.length > 0) {
        const step = Math.max(2, Math.min(8, Math.ceil(contentQueue.length / 10)));
        contentChunk = contentQueue.slice(0, step);
        contentQueue = contentQueue.slice(step);
      }

      if (reasoningChunk || contentChunk) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempAssistantId
              ? {
                  ...msg,
                  reasoning: reasoningChunk
                    ? (msg.reasoning ?? '') + reasoningChunk
                    : msg.reasoning,
                  content: contentChunk ? msg.content + contentChunk : msg.content,
                }
              : msg,
          ),
        );
      }

      if (
        streamFinished &&
        reasoningQueue.length === 0 &&
        contentQueue.length === 0
      ) {
        finalizeStream();
        return;
      }

      streamRafRef.current = window.requestAnimationFrame(tickPacer);
    };

    streamRafRef.current = window.requestAnimationFrame(tickPacer);

    const TOOL_DISPLAY_LABELS: Record<string, string> = {
      list_knowledge_bases: '查看工作区知识库',
      list_documents: '浏览知识库资料清单',
      read_document_overview: '精读单篇文档',
      search_knowledge_base: '检索知识库证据',
      search_notes: '搜索个人笔记',
      create_note: '保存内容为笔记',
      office_read: '读取办公文档',
      office_generate: '生成办公文档',
      sandbox_run: '运行沙箱脚本',
      word_read: '读取 Word 文档',
      word_create: '创建 Word 文档',
      word_revise: '编辑修订 Word',
      sheet_read: '读取电子表格',
      sheet_create: '创建电子表格',
      sheet_edit: '编辑电子表格',
      slide_read: '读取演示文档',
      slide_create: '创建演示文档',
      slide_revise: '编辑修订 PPT',
      pdf_read: '读取 PDF 内容',
      pdf_merge: '合并 PDF 文件',
      pdf_extract_pages: '拆分 PDF 页面',
      pdf_export_images: '导出 PDF 图片',
      image_search: '搜索配图',
      image_download: '下载图片',
      chart_render: '生成交互图表',
      web_read_url: '读取网页正文',
      web_save_to_kb: '剪藏网页入库',
      knowria_guide: '查阅 Knowria 指南',
      list_recent_files: '查找最近文件',
    };

    const RETRIEVAL_MODE_LABELS: Record<string, string> = {
      hybrid: '混合检索',
      vector: '向量检索',
      keyword: '全文检索',
    };

    const upsertTraceStep = (updater: (steps: HarnessTraceStep[]) => HarnessTraceStep[], runId?: string) => {
      setMessageTraces((prev) => {
        const current = prev[tempAssistantId] ?? {
          runId: runId ?? currentRunId ?? undefined,
          startedAt: Date.now(),
          steps: [],
        };
        return {
          ...prev,
          [tempAssistantId]: {
            ...current,
            ...(runId ? { runId } : {}),
            steps: updater(current.steps),
          },
        };
      });
    };

    setMessageTraces((prev) => ({
      ...prev,
      [tempAssistantId]: { startedAt: Date.now(), steps: [] },
    }));

    try {
      const handleEvent = (event: import('./types/workspace').ChatStreamEvent): void => {
          if (event.type === 'meta') {
            currentRunId = event.runId;
            setActiveThreadId(event.threadId);
            upsertTraceStep((steps) => steps, event.runId);
            if (event.resumeAnswer !== undefined || event.resumeReasoning !== undefined) {
              setMessages((prev) => prev.map((msg) => msg.id === tempAssistantId
                ? { ...msg, content: event.resumeAnswer ?? msg.content, reasoning: event.resumeReasoning ?? msg.reasoning }
                : msg));
            }
          } else if (event.type === 'retrieval_trace') {
            const modeLabel = RETRIEVAL_MODE_LABELS[event.retrievalMode] ?? '混合检索';
            const rerankSuffix = event.usedRerankerModel ? ` · 重排` : '';
            const querySnippet = event.query ? `「${event.query.slice(0, 26)}${event.query.length > 26 ? '…' : ''}」` : '';
            const stepId = `retrieval-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            upsertTraceStep((steps) => [
              ...steps,
              {
                id: stepId,
                kind: 'retrieval',
                title: `知识库${modeLabel}${querySnippet}`,
                detail: `${event.usedEmbeddingModel || 'Embedding'}${rerankSuffix}`,
                status: 'succeeded',
                durationMs: event.timingMs,
              },
            ]);
          } else if (event.type === 'model_route') {
            if (event.phase === 'retry' || event.phase === 'fallback') {
              const stepId = `route-${event.phase}-${event.attempt}-${event.model}`;
              upsertTraceStep((steps) => [
                ...steps.filter((s) => s.id !== stepId),
                {
                  id: stepId,
                  kind: 'route',
                  title: event.phase === 'fallback' ? `切换备用模型：${event.model}` : `模型第 ${event.attempt} 次重试`,
                  detail: event.reason,
                  status: 'succeeded',
                },
              ]);
            }
          } else if (event.type === 'tool_execution') {
            const resolveExternalToolLabel = (rawName: string): string => {
              if (!rawName.startsWith('mcp_')) return TOOL_DISPLAY_LABELS[rawName] ?? rawName;
              for (const srv of mcpServers) {
                const prefix = `mcp_${srv.id.toLowerCase().replace(/[^a-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '').slice(0, 8)}_`;
                if (rawName.startsWith(prefix)) {
                  const suffix = rawName.slice(prefix.length);
                  return `${srv.name} · ${suffix}`;
                }
              }
              return rawName;
            };
            const toolLabel = resolveExternalToolLabel(event.toolName);
            const mappedStatus: HarnessTraceStep['status'] =
              event.status === 'started' ? 'running' : event.status;
            upsertTraceStep((steps) => {
              const existingIdx = steps.findIndex((s) => s.id === `tool-${event.toolCallId}`);
              const nextStep: HarnessTraceStep = {
                id: `tool-${event.toolCallId}`,
                kind: 'tool',
                toolName: event.toolName,
                title: toolLabel,
                detail:
                  event.status === 'awaiting_confirmation'
                    ? '等待你确认写入操作'
                    : event.message,
                status: mappedStatus,
                ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
              };
              if (existingIdx >= 0) {
                const copy = [...steps];
                copy[existingIdx] = nextStep;
                return copy;
              }
              return [...steps, nextStep];
            });
            if (event.status === 'awaiting_confirmation' && event.confirmationId && currentRunId) {
              currentConfirmationCallId = event.toolCallId;
              setPendingConfirmation({
                runId: currentRunId,
                approvalId: event.confirmationId,
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                summary: event.confirmationSummary ?? '确认此操作后继续。',
                decision: null,
              });
            } else if (currentConfirmationCallId === event.toolCallId && ['started', 'succeeded', 'denied', 'failed'].includes(event.status)) {
              currentConfirmationCallId = null;
              confirmationRequestRef.current = null;
              setPendingConfirmation(null);
            }
          } else if (event.type === 'citation_validation') {
            if (event.validation.checkedReferenceCount > 0) {
              upsertTraceStep((steps) => [
                ...steps.filter((s) => s.id !== 'citation-validation'),
                {
                  id: 'citation-validation',
                  kind: 'citation_check',
                  title: event.validation.valid
                    ? `引用校验通过（${event.validation.checkedReferenceCount} 处溯源）`
                    : `检测到 ${event.validation.invalidIndexes.length} 处未命中编号`,
                  status: event.validation.valid ? 'succeeded' : 'failed',
                },
              ]);
            }
          } else if (event.type === 'widget') {
          setMessages(prev => prev.map(msg => {
            if (msg.id !== tempAssistantId) return msg;
            const list = [...(msg.widgets ?? [])];
            if (!list.some(w => w.id === event.widget.id)) list.push(event.widget);
            return { ...msg, widgets: list };
          }));
        } else if (event.type === 'artifact') {
          setMessages(prev => prev.map(msg => {
            if (msg.id !== tempAssistantId) return msg;
            const merged = [...(msg.artifacts ?? [])];
            for (const art of event.artifacts) {
              if (!merged.some(a => a.id === art.id)) merged.push(art);
            }
            return { ...msg, artifacts: merged };
          }));
        } else if (event.type === 'citations') {
            setActiveCitations(event.citations);
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === tempAssistantId
                  ? { ...msg, citations: event.citations }
                  : msg,
              ),
            );
          } else if (event.type === 'answer_reset') {
            contentQueue = '';
            setMessages(prev => prev.map(msg => msg.id === tempAssistantId ? { ...msg, content: '' } : msg));
          } else if (event.type === 'reasoning') {
            reasoningQueue += event.delta;
          } else if (event.type === 'delta') {
            contentQueue += event.delta;
          } else if (event.type === 'done') {
            finalDoneEvent = event;
          } else if (event.type === 'error') {
            streamErrorText = event.message;
            confirmationRequestRef.current = null;
            setPendingConfirmation(null);
          }
        };
      if (replayDetail && replay) {
        await api.streamHarnessRun(replay.runId, replay.action, handleEvent, controller.signal);
      } else {
        await api.streamChat(
          {
            threadId: threadIdToUse,
            message: content || '请分析附加的文件内容。',
            knowledgeBaseId: knowledgeBaseIdToUse,
            knowledgeBaseIds: knowledgeBaseIdsToUse,
            ragOnly: ragOnly && knowledgeBaseIdsToUse.length > 0,
            model: modelToUse,
            enableThinking: taskMode === 'research',
            taskMode,
            disabledMcpServerIds,
            attachments: sentAttachments.map((file) => ({ name: file.name, content: file.content, ...(file.pluginFileId ? { pluginFileId: file.pluginFileId } : {}), ...(file.mimeType ? { mimeType: file.mimeType } : {}), ...(file.sizeBytes ? { sizeBytes: file.sizeBytes } : {}) })),
          },
          handleEvent,
          controller.signal,
        );
      }
      setServerOnline(true);
      void refreshThreads();
      if (!finalDoneEvent && !streamErrorText && !controller.signal.aborted) {
        streamErrorText = '对话连接提前结束，当前回答尚未保存';
      }
      streamFinished = true;
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        streamErrorText =
          error instanceof Error ? error.message : '无法连接到本地后端服务';
      }
      confirmationRequestRef.current = null;
      setPendingConfirmation(null);
      streamFinished = true;
    }
  };

  const handleRegenerateMessage = (assistantMessageIndex: number) => {
    if (!canWriteWorkspace || isStreaming) return;
    let targetUserContent: string | null = null;
    for (let i = assistantMessageIndex - 1; i >= 0; i -= 1) {
      const candidate = messages[i];
      if (candidate?.role === 'user' && candidate.content.trim()) {
        targetUserContent = candidate.content;
        break;
      }
    }
    if (!targetUserContent) return;
    void handleSubmitMessage(targetUserContent).catch((error: unknown) => {
      notifyError(error instanceof Error ? error.message : '重新生成失败，请稍后重试', error);
    });
  };

  const handleConfirmationDecision = async (decision: 'approved' | 'denied', rememberForThread = false) => {
    const pending = pendingConfirmation;
    if (!pending || pending.decision !== null || confirmationRequestRef.current === pending.approvalId) return;
    confirmationRequestRef.current = pending.approvalId;
    setPendingConfirmation({ ...pending, decision });
    try {
      const result = await api.decideHarnessApproval(pending.runId, pending.approvalId, decision, rememberForThread);
      if (!result.resolved) throw new Error('确认已失效，操作没有执行');
    } catch (error) {
      confirmationRequestRef.current = null;
      setPendingConfirmation(current => current?.approvalId === pending.approvalId
        ? {
            ...current,
            decision: null,
            error: error instanceof Error ? error.message : '提交确认失败',
          }
        : current);
    }
  };

  const activeThreadSummary = threads.find((t) => t.id === activeThreadId);
  const activeKb = knowledgeBases.find((kb) => kb.id === selectedKnowledgeBaseId);

  const mascotCornerCompanionActive = Boolean(mascotMounts.cornerCompanion && themePack.hasMascot && !(activeSection === 'chat' && mascotMounts.composerPerch && canWriteWorkspace));
  const festivalTheme = useFestivalTheme(mascotCornerCompanionActive);

  const headerTitle =
    activeSection === 'knowledge'
      ? selectedKbIdForManage
        ? `知识库 / ${knowledgeBases.find((kb) => kb.id === selectedKbIdForManage)?.name ?? ''}`
        : '知识库'
      : activeSection === 'notes'
        ? '笔记'
        : activeThreadSummary?.title || '新对话';

  const headerSubtitle =
    activeSection === 'chat' && activeKb ? activeKb.name : undefined;

  useEffect(() => {
    if (authPhase !== 'ready') return;
    let cancelled = false;
    void refreshIconRegistry();
    void api.listMcpServers()
      .then((list) => {
        if (!cancelled) setMcpServers(list);
      })
      .catch(() => {
        if (!cancelled) setMcpServers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [authPhase, activeWorkspaceId]);

  if (authPhase !== 'ready') {
    return (
      <div className="flex h-full min-h-screen w-full items-center justify-center bg-canvas px-5 text-ink">
        <section className="w-full max-w-[380px] rounded-2xl border border-line bg-surface p-7 shadow-[0_16px_48px_rgba(0,0,0,0.08)]">
          <div className="flex items-center gap-3">
            <img src="/knowria-app-icon.svg" alt="Knowria" className="h-10 w-10 rounded-xl" />
            <div>
              <h1 className="text-[18px] font-semibold tracking-[-0.02em]">Knowria</h1>
              <p className="mt-0.5 text-[12px] text-muted">个人与团队知识工作台</p>
            </div>
          </div>
          {authPhase === 'checking' ? (
            <p className="mt-7 text-[13px] text-secondary">正在连接工作区…</p>
          ) : (
            <>
              <p className="mt-7 text-[13px] leading-6 text-secondary">
                {authConfiguration.enabled ? '登录后进入你的知识库、笔记和团队工作区。' : '无法连接 Knowria 服务，请确认本地后端已经启动。'}
              </p>
              {authError && <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[12px] leading-5 text-danger">{authError}</p>}
              {authConfiguration.enabled ? (
                <button type="button" onClick={() => void handleStartOidcLogin()} className="mt-5 h-10 w-full rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90">
                  使用团队账号登录
                </button>
              ) : (
                <button type="button" onClick={() => void bootstrap()} className="mt-5 h-10 w-full rounded-lg border border-line-strong bg-canvas px-4 text-[13px] font-medium text-ink transition-colors hover:bg-hover">
                  重新连接
                </button>
              )}
            </>
          )}
        </section>
      </div>
    );
  }

  const activeLinkedExtensions = mcpServers.filter((server) => {
    if (!server.enabled || server.discoveredTools.length === 0) return false;
    if (server.boundKnowledgeBaseIds.length === 0) return true;
    return selectedKnowledgeBaseIds.some(id => server.boundKnowledgeBaseIds.includes(id));
  });

  const activeBackgroundTaskCount = backgroundTasks.filter(
    (task) => task.status === 'queued' || task.status === 'running',
  ).length;

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex h-full w-full overflow-hidden bg-frame text-ink">
      <Sidebar
          isOpen={isSidebarOpen}
          isMacDesktop={isMacDesktop}
          canWrite={canWriteWorkspace}
          activeSection={activeSection}
          threads={threads}
          threadTotal={threadTotal}
          activeThreadId={activeThreadId}
          knowledgeBaseCount={knowledgeBases.length}
          noteCount={noteCount}
          activeTaskCount={activeBackgroundTaskCount}
          theme={theme}
          themePackId={themePackId}
          showSidebarCharm={mascotMounts.sidebarCharm && themePack.hasMascot}
          isStreaming={isStreaming}
          onOpen={() => setIsSidebarOpen(true)}
          onClose={() => setIsSidebarOpen(false)}
          onOpenSettings={() => openSettings('appearance')}
          onManageWorkspace={() => openSettings('workspace')}
          onOpenWardrobe={() => setIsWardrobeOpen(true)}
          onOpenCommandPalette={() => {
            setIsCommandOpen(true);
            if (isCompactViewport()) setIsSidebarOpen(false);
          }}
          onSelectSection={navigateToSection}
          onNewChat={handleNewChat}
          onSelectThread={(id) => void handleSelectThread(id)}
          onDeleteThread={(id) => void handleDeleteThread(id)}
          onToggleTheme={toggleTheme}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          onSelectWorkspace={(workspaceId) => void handleSelectWorkspace(workspaceId)}
        />
      {isSidebarOpen && (
        <button
          type="button"
          aria-label="关闭导航菜单"
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] md:hidden"
        />
      )}

      <main className="canvas-sheet relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas md:my-2 md:mr-2 md:rounded-2xl">
        {festivalTheme.isEnabled && festivalTheme.activeTheme && (
          <FestivalOverlay theme={festivalTheme.activeTheme} isDark={theme === 'dark'} avoidMascotCompanion={festivalTheme.mascotCornerActive} />
        )}
        <HeaderBar
          isSidebarOpen={isSidebarOpen}
          isMacDesktop={isMacDesktop}
          serverOnline={serverOnline}
          canWrite={canWriteWorkspace}
          title={headerTitle}
          subtitle={headerSubtitle}
          isQuietEmptyChat={activeSection === 'chat' && messages.length === 0}
          citationCount={activeSection === 'chat' ? activeCitations.length : 0}
          activeTaskCount={activeBackgroundTaskCount}
          isCitationOpen={isCitationDrawerOpen}
          onToggleCitation={() => setIsCitationDrawerOpen((open) => !open)}
          isArtifactPanelOpen={globalPreview.isPanelOpen}
          onToggleArtifactPanel={globalPreview.togglePanel}
          onOpenTasks={() => openSettings('tasks')}
          onOpenCommandPalette={() => setIsCommandOpen(true)}
          onOpenSidebar={() => setIsSidebarOpen(true)}
          onNewChat={handleNewChat}
        />

        <div className="flex min-h-0 flex-1 flex-row overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div
            key={activeSection}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
        {/* 前台工作台视图（个人 & 全员日常使用） */}
        {activeSection === 'chat' && (
          <ChatWorkspace
            messages={messages}
            canWrite={canWriteWorkspace}
            isStreaming={isStreaming}
            draft={draft}
            attachments={attachments}
            knowledgeBases={knowledgeBases}
            selectedKnowledgeBaseId={selectedKnowledgeBaseId}
            selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
            linkedExtensions={activeLinkedExtensions}
            disabledMcpServerIds={disabledMcpServerIds}
            taskMode={taskMode}
            ragOnly={ragOnly}
            onToggleRagOnly={setRagOnly}
            availableModels={availableModels}
            selectedModel={selectedChatModel || globalSettings.chat.model}
            activeCitations={activeCitations}
            isCitationDrawerOpen={isCitationDrawerOpen}
            onOpenArtifactPreview={(art) => { setIsSidebarOpen(false); globalPreview.openPreview({ type: 'plugin-file', artifact: art }); }}
            activeCitationIndex={activeCitationIndex}
            pendingConfirmation={pendingConfirmation}
            messageTraces={messageTraces}
            onDraftChange={setDraft}
            onSelectKnowledgeBase={(kbId) => handleChangeKnowledgeBaseIds(kbId ? [kbId] : [])}
            onChangeKnowledgeBaseIds={handleChangeKnowledgeBaseIds}
            onToggleChatMcpServer={(serverId) =>
              setDisabledMcpServerIds((prev) =>
                prev.includes(serverId)
                  ? prev.filter((id) => id !== serverId)
                  : [...prev, serverId],
              )
            }
            onSelectTaskMode={setTaskMode}
            onSelectModel={setSelectedChatModel}
            onAddAttachments={(files) =>
              setAttachments((prev) => [...prev, ...files])
            }
            onRemoveAttachment={(index) =>
              setAttachments((prev) => prev.filter((_, i) => i !== index))
            }
            audioTranscriptionEnabled={Boolean(globalSettings.audioTranscription?.baseUrl.trim() && globalSettings.audioTranscription.model.trim())}
            onTranscribeAudio={api.transcribeAudio}
            audioSpeechEnabled={Boolean(globalSettings.audioSpeech?.baseUrl.trim() && globalSettings.audioSpeech.model.trim() && globalSettings.audioSpeech.voice.trim())}
            onSynthesizeSpeech={api.synthesizeSpeech}
            isModelConfigured={Boolean(globalSettings.chat.baseUrl.trim() && globalSettings.chat.model.trim())}
            onOpenModelSettings={() => { void openSettings('models'); }}
            onOpenSettings={() => openSettings(canManageInstance ? 'models' : 'appearance')}
            onOpenExtensions={() => openSettings('channels')}
            onOpenKnowledgeBase={async (tab = 'documents') => {
              if (!await navigateToSection('knowledge')) return;
              setKbInitialTab(tab);
              if (tab !== 'documents' && selectedKnowledgeBaseId) {
                setSelectedKbIdForManage(selectedKnowledgeBaseId);
              }
            }}
            onOpenNotes={() => void navigateToSection('notes')}
            recentThreads={threads}
            recentNotes={recentNotes}
            onSelectThread={(id) => void handleSelectThread(id)}
            onOpenNote={(noteId) => {
              void navigateToSection('notes').then(ok => {
                if (!ok) return;
                setSelectedNoteId(noteId);
              });
            }}
            onSaveAsNote={handleSaveAsNote}
            onInspectCitation={(citations, index) => {
              setActiveCitations(citations);
              setActiveCitationIndex(index);
              setIsCitationDrawerOpen(true);
            }}
            onCloseCitationDrawer={() => setIsCitationDrawerOpen(false)}
            onDecideConfirmation={(decision, rememberForThread) => void handleConfirmationDecision(decision, rememberForThread)}
            onRegenerateMessage={handleRegenerateMessage}
            themePackId={themePackId}
            showMascotPerch={mascotMounts.composerPerch && themePack.hasMascot}
            onOpenWardrobe={() => setIsWardrobeOpen(true)}
            onSubmit={(text) => void handleSubmitMessage(text).catch((error: unknown) => {
              notifyError(error instanceof Error ? error.message : '发送消息失败，请稍后重试', error);
            })}
            onStopStreaming={() => {
              streamAbortRef.current?.abort();
              stopStreamAnimation();
              setIsStreaming(false);
              confirmationRequestRef.current = null;
              setPendingConfirmation(null);
            }}
          />
        )}

        {activeSection === 'knowledge' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开知识库…</div>}>
            <KnowledgeBaseView
              knowledgeBases={knowledgeBases}
              canWrite={canWriteWorkspace}
              canManageWorkspace={canManageWorkspace}
              selectedKbId={selectedKbIdForManage}
              initialTab={kbInitialTab}
              onSelectKb={setSelectedKbIdForManage}
              onRefreshKnowledgeBases={refreshKnowledgeBases}
              onOpenSavedNote={async (noteId) => {
                if (!await navigateToSection('notes')) return;
                setHasUnsavedNoteChanges(false);
                setSelectedNoteId(noteId);
                void refreshNotes();
              }}
              onChatWithKnowledgeBase={async (kbId, initialPrompt) => {
                if (!await navigateToSection('chat')) return;
                handleChangeKnowledgeBaseIds([kbId]);
                setActiveThreadId(null);
                setMessages([]);
                if (initialPrompt) setDraft(initialPrompt);
              }}
            />
          </Suspense>
        )}

        {activeSection === 'notes' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开笔记…</div>}>
            <NotesView
              key={activeWorkspaceId}
              canWrite={canWriteWorkspace}
              selectedNoteId={selectedNoteId}
              knowledgeBases={knowledgeBases}
              onSelectNote={setSelectedNoteId}
              onRefreshNotes={refreshNotes}
              onRefreshKnowledgeBases={refreshKnowledgeBases}
              onDirtyChange={setHasUnsavedNoteChanges}
              onAskAiWithNote={async ({ title, content, linkedKnowledgeBaseId }) => {
                if (!await confirmLeaveNotes()) return;
                setHasUnsavedNoteChanges(false);
                if (!await navigateToSection('chat')) return;
                if (linkedKnowledgeBaseId) handleChangeKnowledgeBaseIds([linkedKnowledgeBaseId]);
                setActiveThreadId(null);
                setMessages([]);
                const excerpt = content.trim().slice(0, 1200);
                setDraft(
                  excerpt
                    ? `请结合我的笔记《${title}》回答以下问题：\n\n---\n${excerpt}\n---\n\n我想了解：`
                    : `请围绕我的笔记《${title}》帮我梳理要点和建议：`,
                );
              }}
            />
          </Suspense>
        )}
          </div>
        </div>
          <GlobalPreviewDock />
        </div>
      </main>


      {mascotMounts.cornerCompanion &&
        themePack.hasMascot &&
        !(activeSection === 'chat' && mascotMounts.composerPerch && canWriteWorkspace) && (
          <CornerCompanionMascot
            packId={themePackId}
            isStreaming={isStreaming}
            activeTaskCount={activeBackgroundTaskCount}
            isCitationOpen={activeSection === 'chat' && isCitationDrawerOpen}
            onOpenWardrobe={() => setIsWardrobeOpen(true)}
          />
        )}

      <ThemeWardrobeDialog
        visible={isWardrobeOpen}
        theme={theme}
        themePackId={themePackId}
        mascotMounts={mascotMounts}
        onClose={() => setIsWardrobeOpen(false)}
        onSelectThemePack={setThemePackId}
        onSelectThemeMode={setTheme}
        onUpdateMount={updateMascotMount}
      />

      <SettingsDialog
        open={isSettingsOpen}
        section={settingsSection}
        onSectionChange={setSettingsSection}
        onClose={() => setIsSettingsOpen(false)}
        canManageInstance={canManageInstance}
        canWriteWorkspace={canWriteWorkspace}
        activeTaskCount={activeBackgroundTaskCount}
        theme={theme}
        themePackId={themePackId}
        mascotMounts={mascotMounts}
        onSelectThemeMode={setTheme}
        onSelectThemePack={setThemePackId}
        onUpdateMascotMount={updateMascotMount}
        festivalTheme={festivalTheme}
        globalSettings={globalSettings}
        availableModels={availableModels}
        onModelConfigurationSaved={async () => {
          const fresh = await api.getSettings();
          setGlobalSettings(fresh);
          await refreshKnowledgeBases();
          let mergedModels: RemoteModelInfo[] = fresh.chat.model ? [{ id: fresh.chat.model, name: fresh.chat.model }] : [];
          try {
            const remote = await api.listModels(undefined, { silent: true });
            mergedModels = remote.models.length > 0 ? remote.models : mergedModels;
          } catch {
            // 忽略辅助拉取失败
          }
          try {
            const cfg = await api.getModelConfiguration();
            for (const entry of cfg.customChatModels ?? []) {
              if (!mergedModels.some(m => m.id === entry.model)) {
                mergedModels.push({ id: entry.model, name: entry.model });
              }
            }
            // 若用户在设置里切换了默认模型，且当前 selectedChatModel 不在任何可用列表且与默认不同步时同步到默认
          } catch {
            // 忽略辅助拉取失败
          }
          setAvailableModels(mergedModels);
          setSelectedChatModel(prev => prev && mergedModels.some(m => m.id === prev) ? prev : (fresh.chat.model || prev));
        }}
        onNotify={showActionNotice}
        knowledgeBases={knowledgeBases}
        onMcpServersChanged={setMcpServers}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        workspaceNotice={workspaceNotice}
        onSelectWorkspace={(workspaceId) => void handleSelectWorkspace(workspaceId)}
        onCreateWorkspace={handleCreateTeamWorkspace}
        onBackupRestored={async (summary) => {
          const workspaceList = await api.listWorkspaces();
          setWorkspaces(workspaceList);
          setIsSettingsOpen(false);
          if (summary.workspaceId !== activeWorkspaceId && workspaceList.some(w => w.id === summary.workspaceId)) {
            await handleSelectWorkspace(summary.workspaceId);
          } else {
            await Promise.allSettled([refreshKnowledgeBases(), refreshThreads(), refreshNotes()]);
          }
        }}
        onOpenKnowledgeConfig={async (kbId) => {
          if (!await confirmLeaveNotes()) return;
          setIsSettingsOpen(false);
          setActiveSection('knowledge');
          setSelectedKbIdForManage(kbId);
          setKbInitialTab('config');
          if (isCompactViewport()) setIsSidebarOpen(false);
        }}
        onRefreshKnowledgeBases={refreshKnowledgeBases}
        onRunHarnessAction={async (runId, action) => {
          if (!await navigateToSection('chat')) return;
          setIsSettingsOpen(false);
          await handleSubmitMessage(undefined, { runId, action });
        }}
      />

      <CommandPalette
        isOpen={isCommandOpen}
        canWrite={canWriteWorkspace}
        theme={theme}
        threads={threads}
        knowledgeBases={knowledgeBases}
        onClose={() => setIsCommandOpen(false)}
        onNewChat={handleNewChat}
        onSelectSection={navigateToSection}
        onOpenSettings={(section) => openSettings(section)}
        onOpenAppearanceSettings={() => openSettings('appearance')}
        onSelectThread={(id) => void handleSelectThread(id)}
        onSelectKnowledgeBase={async (kbId) => {
          if (!await navigateToSection('knowledge')) return;
          setSelectedKbIdForManage(kbId);
        }}
        onSelectNote={async (noteId) => {
          if (!await confirmSwitchNote(noteId)) return;
          if (!await navigateToSection('notes')) return;
          setSelectedNoteId(noteId);
        }}
        onToggleTheme={toggleTheme}
      />

    </div>
    </MotionConfig>
  );
}

export default App;
