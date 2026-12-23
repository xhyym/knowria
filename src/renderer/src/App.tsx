import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { VIEW_FADE_VARIANTS } from './lib/motion';
import { ChatWorkspace } from './components/chat/ChatWorkspace';
import { SharedKnowledgeView } from './components/knowledge/SharedKnowledgeView';
import { CommandPalette } from './components/common/CommandPalette';
import { ConfirmDialogHost, confirmAction } from './components/ui/ConfirmDialogHost';
import { CornerCompanionMascot } from './components/mascot/MascotMounts';
import { DesktopUpdatePanel } from './components/settings/DesktopUpdatePanel';
import { ThemeWardrobeDialog } from './components/settings/ThemeWardrobeDialog';
import { AdminSidebar } from './components/layout/AdminSidebar';
import { HeaderBar } from './components/layout/HeaderBar';
import { Sidebar } from './components/layout/Sidebar';
import { useTheme } from './hooks/useTheme';
import { api, ApiRequestError, getActiveWorkspaceId, registerAuthenticationExpiredHandler, setActiveWorkspaceId } from './lib/api';
import { refreshIconRegistry } from './lib/icon-registry';
import { beginOidcLogin, clearOidcAccessToken, completeOidcCallback, hasOidcAccessToken, type OidcAuthConfiguration } from './lib/oidc-auth';
import { isWorkspaceSyncInProgress, readSyncClientSettings, SYNC_COMPLETED_EVENT, SYNC_CONFIGURATION_EVENT, synchronizeWorkspaceWithRemote } from './lib/sync-client';
import type {
  ActiveSection,
  AdminSection,
  AppMode,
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
  McpServerRecord,
  RemoteModelInfo,
  WorkspaceRecord,
} from './types/workspace';

import type { KnowledgeBaseTab } from './components/knowledge/KnowledgeBaseView';
const AdminOverviewView = lazy(() => import('./components/admin/AdminOverviewView').then(module => ({ default: module.AdminOverviewView })));
const AppearanceAdminView = lazy(() => import('./components/admin/AppearanceAdminView').then(module => ({ default: module.AppearanceAdminView })));
const ChannelIntegrationsView = lazy(() => import('./components/admin/ChannelIntegrationsView').then(module => ({ default: module.ChannelIntegrationsView })));
const ResourceCenterView = lazy(() => import('./components/admin/ResourceCenterView').then(module => ({ default: module.ResourceCenterView })));
const KnowledgeOpsView = lazy(() => import('./components/admin/KnowledgeOpsView').then(module => ({ default: module.KnowledgeOpsView })));
const HarnessRunsView = lazy(() => import('./components/harness/HarnessRunsView').then(module => ({ default: module.HarnessRunsView })));
const KnowledgeBaseView = lazy(() => import('./components/knowledge/KnowledgeBaseView').then(module => ({ default: module.KnowledgeBaseView })));
const NotesView = lazy(() => import('./components/notes/NotesView').then(module => ({ default: module.NotesView })));
const SettingsView = lazy(() => import('./components/settings/SettingsView').then(module => ({ default: module.SettingsView })));
const WorkspaceView = lazy(() => import('./components/workspace/WorkspaceView').then(module => ({ default: module.WorkspaceView })));
const TasksView = lazy(() => import('./components/tasks/TasksView').then(module => ({ default: module.TasksView })));
const SIDEBAR_THREAD_PAGE_SIZE = 30;

const ADMIN_SECTION_TITLES: Record<AdminSection, string> = {
  overview: '系统概览',
  channels: '连接与扩展',
  workspace: '团队与同步',
  models: '模型服务',
  'knowledge-ops': '知识库运维',
  storage: '存储与迁移',
  tasks: '任务中心',
  harness: '运行审计',
  resources: '资源中心',
  appearance: '外观与更新',
};

function readInitialAppMode(): AppMode {
  if (typeof window === 'undefined') return 'workspace';
  if (window.location.protocol === 'file:') return 'workspace';
  return window.location.pathname.startsWith('/admin') ? 'admin' : 'workspace';
}

function syncBrowserPathForMode(mode: AppMode): void {
  if (typeof window === 'undefined' || window.location.protocol === 'file:') return;
  const isAdminPath = window.location.pathname.startsWith('/admin');
  if (mode === 'admin' && !isAdminPath) {
    window.history.pushState({ appMode: 'admin' }, '', '/admin');
  } else if (mode === 'workspace' && isAdminPath) {
    window.history.pushState({ appMode: 'workspace' }, '', '/');
  }
}

function isCompactViewport(): boolean {
  return window.matchMedia('(max-width: 767px)').matches;
}

const fallbackSettings: GlobalModelSettings = {
  chat: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4.1',
  },
  embedding: {
    baseUrl: '',
    apiKey: '',
    model: 'bge-m3',
    dimensions: 0,
  },
  reranker: {
    baseUrl: '',
    apiKey: '',
    model: 'bge-reranker-v2-m3',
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

  const [appMode, setAppMode] = useState<AppMode>(readInitialAppMode);
  const [activeAdminSection, setActiveAdminSection] = useState<AdminSection>('overview');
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
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTask[]>([]);
  const [taskNotice, setTaskNotice] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [threadTotal, setThreadTotal] = useState(0);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const activeThreadIdRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasUnsavedNoteChanges, setHasUnsavedNoteChanges] = useState(false);

  const confirmLeaveNotes = useCallback((): boolean => {
    if (appMode !== 'workspace' || activeSection !== 'notes' || !hasUnsavedNoteChanges) return true;
    return window.confirm('笔记有未保存的修改，离开笔记页面后会丢弃这些修改。继续吗？');
  }, [activeSection, appMode, hasUnsavedNoteChanges]);

  const openAdminConsole = useCallback((section: AdminSection = 'overview'): boolean => {
    if (!confirmLeaveNotes()) return false;
    setAppMode('admin');
    setActiveAdminSection(section);
    syncBrowserPathForMode('admin');
    if (isCompactViewport()) setIsSidebarOpen(false);
    return true;
  }, [confirmLeaveNotes]);

  const backToWorkspace = useCallback((section?: 'chat' | 'knowledge' | 'notes'): void => {
    setAppMode('workspace');
    if (section) setActiveSection(section);
    syncBrowserPathForMode('workspace');
    if (isCompactViewport()) setIsSidebarOpen(false);
  }, []);

  useEffect(() => {
    if (window.location.protocol === 'file:') return;
    const handlePopState = () => {
      setAppMode(window.location.pathname.startsWith('/admin') ? 'admin' : 'workspace');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateToSection = useCallback((section: ActiveSection): boolean => {
    if (section === 'settings') return openAdminConsole(canManageInstance ? 'models' : 'appearance');
    if (section === 'tasks') return openAdminConsole('tasks');
    if (section === 'harness') return openAdminConsole('harness');
    if (section === 'workspace') return openAdminConsole('workspace');

    if ((appMode !== 'workspace' || section !== activeSection) && !confirmLeaveNotes()) return false;
    setAppMode('workspace');
    setActiveSection(section);
    if (section === 'knowledge') {
      setSelectedKbIdForManage(null);
      setKbInitialTab('documents');
    }
    syncBrowserPathForMode('workspace');
    if (isCompactViewport()) setIsSidebarOpen(false);
    return true;
  }, [activeSection, appMode, canManageInstance, confirmLeaveNotes, openAdminConsole]);

  const confirmSwitchNote = useCallback((noteId: string): boolean => {
    if (activeSection !== 'notes' || noteId === selectedNoteId || !hasUnsavedNoteChanges) return true;
    return window.confirm('当前笔记有未保存的修改，切换后会丢弃这些修改。继续吗？');
  }, [activeSection, hasUnsavedNoteChanges, selectedNoteId]);

  const [selectedKnowledgeBaseId, setSelectedKnowledgeBaseId] = useState<string | null>(
    null,
  );
  const [taskMode, setTaskMode] = useState<HarnessTaskMode>('answer');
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
  const taskNoticeTimerRef = useRef<number | null>(null);
  const actionNoticeTimerRef = useRef<number | null>(null);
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

  const showActionNotice = useCallback((message: string): void => {
    if (actionNoticeTimerRef.current !== null) window.clearTimeout(actionNoticeTimerRef.current);
    setActionNotice(message);
    actionNoticeTimerRef.current = window.setTimeout(() => {
      setActionNotice(null);
      actionNoticeTimerRef.current = null;
    }, 8_000);
  }, []);

  useEffect(() => () => {
    if (actionNoticeTimerRef.current !== null) window.clearTimeout(actionNoticeTimerRef.current);
  }, []);

  const refreshThreads = useCallback(async () => {
    const page = await api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE });
    setThreads(page.items);
    setThreadTotal(page.total);
  }, []);

  const refreshNotes = useCallback(async () => {
    const page = await api.listNotePage({ limit: 1 });
    setNoteCount(page.total);
  }, []);

  const reloadWorkspaceData = useCallback(async () => {
    const requestSequence = ++workspaceLoadSequenceRef.current;
    threadLoadSequenceRef.current += 1;
    const [kbs, threadPage, notePage] = await Promise.all([api.listKnowledgeBases(), api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE }), api.listNotePage({ limit: 1 })]);
    if (requestSequence !== workspaceLoadSequenceRef.current) return;
    setKnowledgeBases(kbs);
    setSelectedKbIdForManage(null);
    setThreads(threadPage.items);
    setThreadTotal(threadPage.total);
    setNoteCount(notePage.total);
    setActiveThreadId(null);
    setMessages([]);
    setSelectedKnowledgeBaseId(null);
    setTaskMode('answer');
    setSelectedNoteId(null);
  }, []);

  const refreshWorkspaceDataAfterSync = useCallback(async (workspaceId: string): Promise<void> => {
    if (workspaceId !== activeWorkspaceId || getActiveWorkspaceId() !== workspaceId) return;
    const requestSequence = ++workspaceLoadSequenceRef.current;
    try {
      const [workspaceList, kbs, threadPage, notePage] = await Promise.all([
        api.listWorkspaces(),
        api.listKnowledgeBases(),
        api.listThreadPage({ limit: SIDEBAR_THREAD_PAGE_SIZE }),
        api.listNotePage({ limit: 1 }),
      ]);
      if (requestSequence !== workspaceLoadSequenceRef.current || getActiveWorkspaceId() !== workspaceId) return;
      setWorkspaces(workspaceList);
      setKnowledgeBases(kbs);
      setSelectedKbIdForManage(current => current && kbs.some(item => item.id === current) ? current : null);
      setSelectedKnowledgeBaseId(current => current && kbs.some(item => item.id === current) ? current : null);
      setThreads(threadPage.items);
      setThreadTotal(threadPage.total);
      setNoteCount(notePage.total);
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
    if (!confirmLeaveNotes()) return;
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
        api.listNotePage({ limit: 1 }),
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

      api
        .listModels()
        .then((res) => setAvailableModels(res.models))
        .catch((error: unknown) => {
          console.error('读取聊天模型目录失败，当前仍可使用已保存的模型配置。', error);
        });
      if (acceptedWorkspaceId) {
        setWorkspaceNotice('已加入团队空间，可以开始查看共享内容。');
        setActiveSection('workspace');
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
            setTaskNotice(notice);
            if (taskNoticeTimerRef.current !== null) window.clearTimeout(taskNoticeTimerRef.current);
            taskNoticeTimerRef.current = window.setTimeout(() => setTaskNotice(null), 8_000);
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
      if (taskNoticeTimerRef.current !== null) window.clearTimeout(taskNoticeTimerRef.current);
      taskNoticeTimerRef.current = null;
    };
  }, [authPhase, activeWorkspaceId]);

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

  const handleNewChat = useCallback(() => {
    if (!canWriteWorkspace || !navigateToSection('chat')) return;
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
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleNewChat]);

  const handleSelectThread = async (threadId: string) => {
    if (!navigateToSection('chat')) return;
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
      setSelectedKnowledgeBaseId(detail.knowledgeBaseId);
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
      setSelectedKnowledgeBaseId(null);
      setActiveCitations([]);
      showActionNotice(error instanceof Error ? `打开对话失败：${error.message}` : '打开对话失败，请稍后重试');
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    if (!canWriteWorkspace) return;
    const confirmed = await confirmAction({
      title: '删除这条对话？',
      description: '删除后该对话记录将无法恢复。',
      confirmText: '确认删除',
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
        if (activeSection === 'chat') handleNewChat();
      }
      try {
        await refreshThreads();
      } catch (error) {
        showActionNotice(error instanceof Error ? `对话已删除，但列表刷新失败：${error.message}` : '对话已删除，但列表刷新失败，请重新打开页面');
      }
    } catch (error) {
      showActionNotice(error instanceof Error ? `删除对话失败：${error.message}` : '删除对话失败，请稍后重试');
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
      showActionNotice(error instanceof Error ? `保存笔记失败：${error.message}` : '保存笔记失败，请稍后重试');
      return false;
    }
    setSelectedNoteId(created.id);
    try {
      await refreshNotes();
      showActionNotice(`已保存到笔记：${created.title || '未命名笔记'}`);
    } catch (error) {
      showActionNotice(error instanceof Error ? `笔记已创建，但列表刷新失败：${error.message}` : '笔记已创建，但列表刷新失败，请重新打开笔记页');
    }
    return true;
  };

  const handleSubmitMessage = async (overrideText?: string, replay?: { runId: string; action: 'resume' | 'retry' }) => {
    if (!canWriteWorkspace) throw new Error('当前工作区为只读角色，无法发送消息');
    if (replay && !navigateToSection('chat')) return;
    if (isStreaming) throw new Error('当前有一轮对话正在运行，请等待完成后再继续');
    let replayDetail: HarnessRunDetail | null = null;
    let replayThreadMessages: ChatMessage[] | null = null;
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
      setSelectedKnowledgeBaseId(replayDetail.run.knowledgeBaseId ?? null);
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
    const knowledgeBaseIdToUse = replayDetail ? replayDetail.run.knowledgeBaseId ?? null : selectedKnowledgeBaseId;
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
      knowledgeBaseName: selectedKb?.name,
      attachments: replayDetail ? [] : attachments.map((a) => a.name),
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
        setMessageTraces((prev) => {
          const trace = prev[tempAssistantId];
          if (!trace) return prev;
          return { ...prev, [tempAssistantId]: { ...trace, finishedAt: completedAt } };
        });
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === tempAssistantId
              ? {
                  ...msg,
                  content: msg.content
                    ? `${msg.content}\n\n[错误] ${err}`
                    : `请求失败：${err}`,
                }
              : msg,
          ),
        );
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
          } else if (event.type === 'citations') {
            setActiveCitations(event.citations);
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === tempAssistantId
                  ? { ...msg, citations: event.citations }
                  : msg,
              ),
            );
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
            model: modelToUse,
            enableThinking: taskMode === 'research',
            taskMode,
            disabledMcpServerIds,
            attachments: sentAttachments.map((file) => ({ name: file.name, content: file.content })),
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
      showActionNotice(error instanceof Error ? error.message : '重新生成失败，请稍后重试');
    });
  };

  const handleConfirmationDecision = async (decision: 'approved' | 'denied') => {
    const pending = pendingConfirmation;
    if (!pending || pending.decision !== null || confirmationRequestRef.current === pending.approvalId) return;
    confirmationRequestRef.current = pending.approvalId;
    setPendingConfirmation({ ...pending, decision });
    try {
      const result = await api.decideHarnessApproval(pending.runId, pending.approvalId, decision);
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

  const headerTitle =
    appMode === 'admin'
      ? ADMIN_SECTION_TITLES[activeAdminSection]
      : activeSection === 'knowledge'
        ? selectedKbIdForManage
          ? `知识库 / ${knowledgeBases.find((kb) => kb.id === selectedKbIdForManage)?.name ?? ''}`
          : '知识库'
        : activeSection === 'notes'
          ? '笔记'
          : activeThreadSummary?.title || '新对话';

  const headerSubtitle =
    appMode === 'workspace' && activeSection === 'chat' && activeKb ? activeKb.name : undefined;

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
              {authError && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-[12px] leading-5 text-red-600">{authError}</p>}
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
    return Boolean(selectedKnowledgeBaseId && server.boundKnowledgeBaseIds.includes(selectedKnowledgeBaseId));
  });

  const activeBackgroundTaskCount = backgroundTasks.filter(
    (task) => task.status === 'queued' || task.status === 'running',
  ).length;

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex h-full w-full overflow-hidden bg-frame text-ink">
      {appMode === 'admin' ? (
        <AdminSidebar
          isOpen={isSidebarOpen}
          isMacDesktop={isMacDesktop}
          canManageInstance={canManageInstance}
          activeAdminSection={activeAdminSection}
          activeTaskCount={activeBackgroundTaskCount}
          theme={theme}
          onOpen={() => setIsSidebarOpen(true)}
          onClose={() => setIsSidebarOpen(false)}
          onBackToWorkspace={() => backToWorkspace()}
          onSelectAdminSection={(section) => {
            setActiveAdminSection(section);
            if (isCompactViewport()) setIsSidebarOpen(false);
          }}
          onToggleTheme={toggleTheme}
        />
      ) : (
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
          showSidebarCharm={mascotMounts.sidebarCharm}
          isStreaming={isStreaming}
          onOpen={() => setIsSidebarOpen(true)}
          onClose={() => setIsSidebarOpen(false)}
          onOpenAdmin={() => void openAdminConsole('overview')}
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
      )}
      {isSidebarOpen && (
        <button
          type="button"
          aria-label="关闭导航菜单"
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] md:hidden"
        />
      )}

      <main className="canvas-sheet relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas md:my-2 md:mr-2 md:rounded-2xl">
        <HeaderBar
          isSidebarOpen={isSidebarOpen}
          isMacDesktop={isMacDesktop}
          serverOnline={serverOnline}
          canWrite={canWriteWorkspace}
          title={headerTitle}
          subtitle={headerSubtitle}
          isQuietEmptyChat={appMode === 'workspace' && activeSection === 'chat' && messages.length === 0}
          isAdminMode={appMode === 'admin'}
          citationCount={appMode === 'workspace' && activeSection === 'chat' ? activeCitations.length : 0}
          activeTaskCount={activeBackgroundTaskCount}
          isCitationOpen={isCitationDrawerOpen}
          onToggleCitation={() => setIsCitationDrawerOpen((open) => !open)}
          onOpenTasks={() => openAdminConsole('tasks')}
          onOpenCommandPalette={() => setIsCommandOpen(true)}
          onOpenSidebar={() => setIsSidebarOpen(true)}
          onNewChat={handleNewChat}
        />

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={appMode === 'admin' ? `admin:${activeAdminSection}` : `workspace:${activeSection}`}
            variants={VIEW_FADE_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
        {/* 前台工作台视图（个人 & 全员日常使用） */}
        {appMode === 'workspace' && activeSection === 'chat' && (
          <ChatWorkspace
            messages={messages}
            canWrite={canWriteWorkspace}
            isStreaming={isStreaming}
            draft={draft}
            attachments={attachments}
            knowledgeBases={knowledgeBases}
            selectedKnowledgeBaseId={selectedKnowledgeBaseId}
            linkedExtensions={activeLinkedExtensions}
            disabledMcpServerIds={disabledMcpServerIds}
            taskMode={taskMode}
            availableModels={availableModels}
            selectedModel={selectedChatModel || globalSettings.chat.model}
            activeCitations={activeCitations}
            isCitationDrawerOpen={isCitationDrawerOpen}
            activeCitationIndex={activeCitationIndex}
            pendingConfirmation={pendingConfirmation}
            messageTraces={messageTraces}
            onDraftChange={setDraft}
            onSelectKnowledgeBase={setSelectedKnowledgeBaseId}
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
            onOpenSettings={() => openAdminConsole(canManageInstance ? 'models' : 'appearance')}
            onOpenExtensions={() => openAdminConsole('channels')}
            onOpenKnowledgeBase={(tab = 'documents') => {
              if (!navigateToSection('knowledge')) return;
              setKbInitialTab(tab);
              if (tab !== 'documents' && selectedKnowledgeBaseId) {
                setSelectedKbIdForManage(selectedKnowledgeBaseId);
              }
            }}
            onOpenNotes={() => navigateToSection('notes')}
            onSaveAsNote={handleSaveAsNote}
            onInspectCitation={(citations, index) => {
              setActiveCitations(citations);
              setActiveCitationIndex(index);
              setIsCitationDrawerOpen(true);
            }}
            onCloseCitationDrawer={() => setIsCitationDrawerOpen(false)}
            onDecideConfirmation={(decision) => void handleConfirmationDecision(decision)}
            onRegenerateMessage={handleRegenerateMessage}
            themePackId={themePackId}
            showMascotPerch={mascotMounts.composerPerch}
            onOpenWardrobe={() => setIsWardrobeOpen(true)}
            onSubmit={(text) => void handleSubmitMessage(text).catch((error: unknown) => {
              showActionNotice(error instanceof Error ? error.message : '发送消息失败，请稍后重试');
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

        {appMode === 'workspace' && activeSection === 'knowledge' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开知识库…</div>}>
            <KnowledgeBaseView
              knowledgeBases={knowledgeBases}
              canWrite={canWriteWorkspace}
              canManageWorkspace={canManageWorkspace}
              selectedKbId={selectedKbIdForManage}
              initialTab={kbInitialTab}
              onSelectKb={setSelectedKbIdForManage}
              onRefreshKnowledgeBases={refreshKnowledgeBases}
              onChatWithKnowledgeBase={(kbId, initialPrompt) => {
                if (!navigateToSection('chat')) return;
                setSelectedKnowledgeBaseId(kbId);
                setActiveThreadId(null);
                setMessages([]);
                if (initialPrompt) setDraft(initialPrompt);
              }}
            />
          </Suspense>
        )}

        {appMode === 'workspace' && activeSection === 'notes' && (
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
              onAskAiWithNote={({ title, content, linkedKnowledgeBaseId }) => {
                setHasUnsavedNoteChanges(false);
                if (!navigateToSection('chat')) return;
                if (linkedKnowledgeBaseId) setSelectedKnowledgeBaseId(linkedKnowledgeBaseId);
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

        {/* 独立管理后台视图（运维 / 管理员 / 渠道集成） */}
        {appMode === 'admin' && activeAdminSection === 'overview' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在加载系统概览…</div>}>
            <AdminOverviewView
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              knowledgeBases={knowledgeBases}
              noteCount={noteCount}
              backgroundTasks={backgroundTasks}
              globalSettings={globalSettings}
              canManageInstance={canManageInstance}
              onNavigateAdmin={(section) => setActiveAdminSection(section)}
            />
          </Suspense>
        )}

        {appMode === 'admin' && activeAdminSection === 'channels' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在加载扩展与接入…</div>}>
            <ChannelIntegrationsView
              knowledgeBases={knowledgeBases}
              canWrite={canWriteWorkspace}
              onNotify={showActionNotice}
              onServersChanged={setMcpServers}
            />
          </Suspense>
        )}

        {appMode === 'admin' && activeAdminSection === 'knowledge-ops' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在加载知识库运维…</div>}>
            <KnowledgeOpsView
              knowledgeBases={knowledgeBases}
              globalSettings={globalSettings}
              canWrite={canWriteWorkspace}
              onRefreshKnowledgeBases={refreshKnowledgeBases}
              onOpenKnowledgeConfig={(kbId) => {
                setSelectedKbIdForManage(kbId);
                setKbInitialTab('config');
                backToWorkspace('knowledge');
              }}
              onNotify={showActionNotice}
            />
          </Suspense>
        )}

        {appMode === 'admin' && activeAdminSection === 'harness' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开运行审计…</div>}>
            <HarnessRunsView onRunAction={(runId, action) => handleSubmitMessage(undefined, { runId, action }).catch((error: unknown) => {
              showActionNotice(error instanceof Error ? error.message : '恢复运行失败，请稍后重试');
            })} />
          </Suspense>
        )}

        {appMode === 'admin' && activeAdminSection === 'tasks' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开任务中心…</div>}>
            <TasksView
              canWrite={canWriteWorkspace}
              canManageInstance={canManageInstance}
            />
          </Suspense>
        )}

        {appMode === 'admin' && activeAdminSection === 'workspace' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开团队与同步…</div>}>
            <WorkspaceView
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              notice={workspaceNotice}
              onSelectWorkspace={(workspaceId) => void handleSelectWorkspace(workspaceId)}
              onCreateWorkspace={handleCreateTeamWorkspace}
            />
          </Suspense>
        )}

        {appMode === 'admin' && (activeAdminSection === 'models' || activeAdminSection === 'storage') && (
          canManageInstance ? (
            <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在打开系统设置…</div>}>
              <SettingsView
                scope={activeAdminSection === 'storage' ? 'storage' : 'models'}
                settings={globalSettings}
                availableModels={availableModels}
                canManageInstance={canManageInstance}
                onSave={async (next) => {
                  const saved = await api.saveSettings(next);
                  setGlobalSettings(saved);
                  setSelectedChatModel(saved.chat.model);
                  await refreshKnowledgeBases();
                }}
                onModelsLoaded={setAvailableModels}
              />
            </Suspense>
          ) : (
            window.knowriaDesktop ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
                <div className="mx-auto max-w-[680px] space-y-6">
                  <div>
                    <h1 className="text-[20px] font-semibold text-ink">应用更新</h1>
                    <p className="mt-1 text-[13.5px] text-muted">检查并安装 Knowria 桌面应用更新</p>
                  </div>
                  <DesktopUpdatePanel />
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center p-6">
                <section role="status" className="max-w-[420px] rounded-2xl border border-line bg-surface p-6 text-center">
                  <h1 className="text-[16px] font-semibold text-ink">实例设置由管理员管理</h1>
                  <p className="mt-2 text-[12.5px] leading-6 text-muted">模型端点和文件存储配置会影响整个 Knowria 实例。请联系实例管理员调整这些配置。</p>
                </section>
              </div>
            )
          )
        )}

        {appMode === 'admin' && activeAdminSection === 'resources' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在加载资源中心…</div>}>
            <ResourceCenterView
              globalSettings={globalSettings}
              availableModels={availableModels}
              canWrite={canWriteWorkspace}
              onNotify={showActionNotice}
            />
          </Suspense>
        )}

        {appMode === 'admin' && activeAdminSection === 'appearance' && (
          <Suspense fallback={<div className="flex flex-1 items-center justify-center text-[12px] text-muted">正在加载外观设置…</div>}>
            <AppearanceAdminView
              theme={theme}
              themePackId={themePackId}
              mascotMounts={mascotMounts}
              onSelectThemeMode={setTheme}
              onUpdateMascotMount={updateMascotMount}
              onOpenWardrobe={() => setIsWardrobeOpen(true)}
            />
          </Suspense>
        )}
          </motion.div>
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {(actionNotice || taskNotice) && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="fixed right-4 bottom-4 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 sm:right-5 sm:bottom-5"
          >
            {actionNotice && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-line-strong bg-surface px-3.5 py-3 shadow-[0_12px_36px_rgba(0,0,0,0.14)]">
                <p className="min-w-0 flex-1 text-[12px] leading-5 text-ink">{actionNotice}</p>
                <button type="button" aria-label="关闭提示" onClick={() => {
                  if (actionNoticeTimerRef.current !== null) window.clearTimeout(actionNoticeTimerRef.current);
                  actionNoticeTimerRef.current = null;
                  setActionNotice(null);
                }} className="shrink-0 rounded px-1 text-[11px] text-muted hover:bg-hover hover:text-ink">关闭</button>
              </div>
            )}
            {taskNotice && (
              <div role="status" className="flex items-start gap-3 rounded-xl border border-line-strong bg-surface px-3.5 py-3 shadow-[0_12px_36px_rgba(0,0,0,0.14)]">
                <p className="min-w-0 flex-1 text-[12px] leading-5 text-ink">{taskNotice}</p>
                <button type="button" onClick={() => { if (navigateToSection('tasks')) setTaskNotice(null); }} className="shrink-0 text-[11px] font-medium text-accent hover:underline">查看</button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {appMode === 'workspace' &&
        mascotMounts.cornerCompanion &&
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

      <CommandPalette
        isOpen={isCommandOpen}
        canWrite={canWriteWorkspace}
        theme={theme}
        threads={threads}
        knowledgeBases={knowledgeBases}
        onClose={() => setIsCommandOpen(false)}
        onNewChat={handleNewChat}
        onSelectSection={navigateToSection}
        onSelectThread={(id) => void handleSelectThread(id)}
        onSelectKnowledgeBase={(kbId) => {
          if (!navigateToSection('knowledge')) return;
          setSelectedKbIdForManage(kbId);
        }}
        onSelectNote={(noteId) => {
          if (!confirmSwitchNote(noteId) || !navigateToSection('notes')) return;
          setSelectedNoteId(noteId);
        }}
        onToggleTheme={toggleTheme}
      />

      <ConfirmDialogHost />
    </div>
    </MotionConfig>
  );
}

export default App;
