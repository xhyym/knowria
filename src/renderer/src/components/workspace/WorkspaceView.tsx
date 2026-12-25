import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, ChevronDown, Copy, Crown, Plus, RefreshCw, Shield, UserMinus, UsersRound } from 'lucide-react';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { ModelSelect } from '../ui/ModelSelect';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { readSyncClientSettings, SYNC_COMPLETED_EVENT } from '../../lib/sync-client';
import type { SyncConflict, SyncJsonValue, WorkspaceInvitationRecord, WorkspaceMemberRecord, WorkspaceRecord, WorkspaceRole } from '../../types/workspace';
import { SyncConnectionPanel } from '../settings/SyncConnectionPanel';
import { SyncDevicesPanel } from '../settings/SyncDevicesPanel';

interface WorkspaceViewProps {
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  notice?: string | null;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (name: string) => Promise<void>;
}

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '成员',
  viewer: '只读成员',
};

const INVITATION_STATUS_LABELS: Record<WorkspaceInvitationRecord['status'], string> = {
  pending: '等待加入',
  accepted: '已使用',
  expired: '已过期',
  revoked: '已撤销',
};

const ENTITY_TYPE_LABELS: Record<string, string> = {
  document: '资料',
  note: '笔记',
  thread: '对话',
  message: '对话消息',
  knowledge_base: '知识库',
  workspace: '空间',
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(date);
}

function formatConflictPreview(value: Record<string, SyncJsonValue> | null | undefined): string {
  if (!value) return '（该项已被对方删除）';
  const title = value.title ?? value.name;
  if (typeof title === 'string' && title.trim()) return title;
  return '内容已更新';
}

function parseMergedData(value: string): Record<string, SyncJsonValue> {
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('合并内容必须是 JSON 对象');
  return parsed as Record<string, SyncJsonValue>;
}

export function WorkspaceView({ workspaces, activeWorkspaceId, notice, onSelectWorkspace, onCreateWorkspace }: WorkspaceViewProps) {
  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitationRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [busyInvitationId, setBusyInvitationId] = useState<string | null>(null);
  const [teamName, setTeamName] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('member');
  const [inviteExpiry, setInviteExpiry] = useState(7);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const [syncLoading, setSyncLoading] = useState(false);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [mergedDrafts, setMergedDrafts] = useState<Record<string, string>>({});
  const [cloudSyncConfigured, setCloudSyncConfigured] = useState(() => Boolean(readSyncClientSettings().remoteBaseUrl));

  useEffect(() => {
    const readCloudFlag = () => {
      setCloudSyncConfigured(Boolean(readSyncClientSettings().remoteBaseUrl));
    };
    readCloudFlag();
    window.addEventListener('storage', readCloudFlag);
    window.addEventListener('focus', readCloudFlag);
    const timer = window.setInterval(readCloudFlag, 3000);
    return () => {
      window.removeEventListener('storage', readCloudFlag);
      window.removeEventListener('focus', readCloudFlag);
      window.clearInterval(timer);
    };
  }, []);
  const syncLoadSequence = useRef(0);

  const currentWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId);
  const currentRole = currentWorkspace?.role;
  const canManageMembers = currentRole === 'owner' || currentRole === 'admin';
  const unresolvedConflicts = useMemo(() => syncConflicts.filter(c => !c.resolvedAt), [syncConflicts]);

  useEffect(() => {
    syncLoadSequence.current += 1;
    setSyncConflicts([]);
    const load = async (): Promise<void> => {
      const requestSequence = ++syncLoadSequence.current;
      setSyncLoading(true);
      try {
        const conflicts = await api.listSyncConflicts(100);
        if (requestSequence !== syncLoadSequence.current) return;
        setSyncConflicts(conflicts);
        setMergedDrafts(Object.fromEntries(conflicts.map(conflict => [conflict.conflictId, JSON.stringify(conflict.local.data ?? {}, null, 2)])));
      } catch (error) {
        if (requestSequence !== syncLoadSequence.current) return;
        notifyError(error instanceof Error ? error.message : '读取同步冲突失败');
      } finally {
        if (requestSequence === syncLoadSequence.current) setSyncLoading(false);
      }
    };
    void load();
    const handleSyncCompleted = (event: Event): void => {
      const detail = (event as CustomEvent<{ workspaceId?: unknown }>).detail;
      if (detail?.workspaceId === activeWorkspaceId) void load();
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, handleSyncCompleted);
    return () => {
      syncLoadSequence.current += 1;
      window.removeEventListener(SYNC_COMPLETED_EVENT, handleSyncCompleted);
    };
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (unresolvedConflicts.length > 0) setConflictsOpen(true);
  }, [unresolvedConflicts.length]);

  const handleResolveSyncConflict = async (conflictId: string, resolution: 'local' | 'remote' | 'merged'): Promise<void> => {
    if (busyConflictId) return;
    setBusyConflictId(conflictId);
    try {
      const mergedData = resolution === 'merged' ? parseMergedData(mergedDrafts[conflictId] ?? '{}') : undefined;
      await api.resolveSyncConflict(conflictId, resolution, mergedData);
      notifySuccess('已解决这条同步冲突');
      const conflicts = await api.listSyncConflicts(100);
      setSyncConflicts(conflicts);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '解决同步冲突失败');
    } finally {
      setBusyConflictId(null);
    }
  };

  useEffect(() => {
    let isCurrent = true;
    setMembers([]);
    setInvitations([]);
    setInviteUrl(null);
    setErrorMessage(null);
    if (!currentWorkspace || currentWorkspace.kind !== 'team') {
      setIsLoading(false);
      return () => { isCurrent = false; };
    }

    setIsLoading(true);
    const loadTeamData = async (): Promise<void> => {
      try {
        const [memberList, invitationList] = await Promise.all([
          api.listWorkspaceMembers(currentWorkspace.id),
          canManageMembers ? api.listWorkspaceInvitations(currentWorkspace.id) : Promise.resolve([]),
        ]);
        if (!isCurrent) return;
        setMembers(memberList);
        setInvitations(invitationList);
      } catch (error) {
        if (!isCurrent) return;
        setErrorMessage(error instanceof Error ? error.message : '读取团队信息失败');
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };
    void loadTeamData();
    return () => { isCurrent = false; };
  }, [canManageMembers, currentWorkspace]);

  const handleCreateWorkspace = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const name = teamName.trim();
    if (!name || isCreating) return;
    setIsCreating(true);
    setErrorMessage(null);
    try {
      await onCreateWorkspace(name);
      setTeamName('');
      setCreateOpen(false);
      notifySuccess(`团队空间「${name}」已创建`);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '创建团队空间失败');
    } finally {
      setIsCreating(false);
    }
  };

  const handleChangeRole = async (member: WorkspaceMemberRecord, role: WorkspaceRole): Promise<void> => {
    if (!currentWorkspace || busyMemberId || role === member.role) return;
    setBusyMemberId(member.userId);
    setErrorMessage(null);
    try {
      const updatedMembers = await api.setWorkspaceMemberRole(currentWorkspace.id, member.userId, role);
      setMembers(updatedMembers);
      notifySuccess(`已将「${member.displayName}」设为${ROLE_LABELS[role]}`);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新成员角色失败');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleRemoveMember = async (member: WorkspaceMemberRecord): Promise<void> => {
    if (!currentWorkspace || busyMemberId || member.isCurrentUser) return;
    const confirmed = await confirmAction({
      title: `移出成员「${member.displayName}」？`,
      description: '移出后对方将无法再访问这个空间里的内容。',
      confirmText: '移出',
      danger: false,
    });
    if (!confirmed) return;
    setBusyMemberId(member.userId);
    try {
      const result = await api.removeWorkspaceMember(currentWorkspace.id, member.userId);
      if (!result.removed) throw new Error('该成员已不在此空间中');
      setMembers((current) => current.filter((item) => item.userId !== member.userId));
      notifySuccess(`已移出「${member.displayName}」`);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '移除成员失败');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleCreateInvitation = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!currentWorkspace || !canManageMembers) return;
    setErrorMessage(null);
    setInviteCopied(false);
    try {
      const result = await api.createWorkspaceInvitation(currentWorkspace.id, inviteRole, inviteExpiry);
      const url = new URL(window.location.href);
      url.searchParams.set('invite', result.token);
      const shareUrl = `${url.origin}${url.pathname}${url.search}${url.hash}`;
      setInviteUrl(shareUrl);
      setInvitations((current) => [result.invitation, ...current]);
      notifySuccess('邀请链接已生成');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '创建邀请失败');
    }
  };

  const handleCopyInvitation = async (): Promise<void> => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
      notifySuccess('邀请链接已复制');
    } catch {
      notifyError('自动复制失败，请选中链接手动复制');
    }
  };

  const handleRevokeInvitation = async (invitation: WorkspaceInvitationRecord): Promise<void> => {
    if (!currentWorkspace || busyInvitationId) return;
    const confirmed = await confirmAction({
      title: '撤销这条邀请链接？',
      description: '已经拿到链接但还没加入的人将无法再加入。',
      confirmText: '撤销链接',
      danger: false,
    });
    if (!confirmed) return;
    setBusyInvitationId(invitation.id);
    try {
      const result = await api.revokeWorkspaceInvitation(currentWorkspace.id, invitation.id);
      if (!result.revoked) throw new Error('该邀请已使用、已撤销或已过期');
      setInvitations((current) => current.map((item) => item.id === invitation.id
        ? { ...item, status: 'revoked', revokedAt: new Date().toISOString() }
        : item));
      notifySuccess('邀请链接已撤销');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '撤销邀请失败');
    } finally {
      setBusyInvitationId(null);
    }
  };

  const refreshTeamData = async (): Promise<void> => {
    if (!currentWorkspace || currentWorkspace.kind !== 'team') return;
    setIsLoading(true);
    try {
      const [memberList, invitationList] = await Promise.all([
        api.listWorkspaceMembers(currentWorkspace.id),
        canManageMembers ? api.listWorkspaceInvitations(currentWorkspace.id) : Promise.resolve([]),
      ]);
      setMembers(memberList);
      setInvitations(invitationList);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '刷新团队信息失败');
    } finally {
      setIsLoading(false);
    }
  };

  const roleOptions = (currentRole === 'owner' ? ['owner', 'admin', 'member', 'viewer'] : ['member', 'viewer']).map(r => ({ value: r as string, label: ROLE_LABELS[r as WorkspaceRole] }));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="mx-auto w-full max-w-[820px] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-heading-sm font-semibold text-ink">空间与同步</h2>
            <p className="mt-1 text-body-sm text-muted">切换或创建独立空间，管理成员权限与跨设备同步。</p>
          </div>
          {notice && <span className="text-caption text-muted">{notice}</span>}
        </div>

        {errorMessage && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-body-sm text-danger">
            <span>{errorMessage}</span>
            <button type="button" onClick={() => setErrorMessage(null)} className="shrink-0 font-medium hover:underline">关闭</button>
          </div>
        )}

        {/* 我的空间 */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-body font-semibold text-ink">我的空间 <span className="ml-1 font-normal text-muted">{workspaces.length}</span></h3>
            {currentRole === 'owner' && (
              <button type="button" onClick={() => setCreateOpen(v => !v)} className="mc-btn mc-btn-secondary mc-btn-sm">
                <Plus size={13} />
                <span>创建团队空间</span>
              </button>
            )}
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {workspaces.map((workspace) => {
              const selected = workspace.id === activeWorkspaceId;
              return (
                <button
                  key={workspace.id}
                  type="button"
                  onClick={() => onSelectWorkspace(workspace.id)}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors',
                    selected ? 'border-brand/45 bg-brand-soft/35' : 'border-line bg-surface hover:bg-hover',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', workspace.kind === 'team' ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400' : 'bg-brand-soft text-brand-fg')}>
                      {workspace.kind === 'team' ? <UsersRound size={17} /> : <Crown size={17} />}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-body font-medium text-ink">{workspace.name}</div>
                      <div className="mt-0.5 text-caption text-muted">
                        {workspace.kind === 'team' ? '团队空间' : '个人空间'} · {workspace.role ? ROLE_LABELS[workspace.role] : '成员'}
                      </div>
                    </div>
                  </div>
                  {selected ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-caption font-medium text-brand-fg">
                      <Check size={11} /> 当前使用
                    </span>
                  ) : (
                    <span className="shrink-0 text-caption text-muted">切换</span>
                  )}
                </button>
              );
            })}
          </div>

          {createOpen && currentRole === 'owner' && (
            <form onSubmit={(event) => void handleCreateWorkspace(event)} className="mt-3 flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3.5 sm:flex-row sm:items-center">
              <input
                value={teamName}
                onChange={(event) => setTeamName(event.target.value)}
                maxLength={100}
                placeholder="给团队空间起个名字，例如：产品研究组"
                aria-label="团队空间名称"
                autoFocus
                className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none placeholder:text-muted focus:border-brand"
              />
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => { setCreateOpen(false); setTeamName(''); }} className="mc-btn mc-btn-secondary">取消</button>
                <button type="submit" disabled={!teamName.trim() || isCreating} className="mc-btn mc-btn-primary">
                  {isCreating ? '创建中…' : '创建'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* 团队成员与邀请（仅团队空间展示） */}
        {currentWorkspace?.kind === 'team' && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-body font-semibold text-ink">成员与权限 <span className="ml-1 font-normal text-muted">{members.length}</span></h3>
              <button type="button" onClick={() => void refreshTeamData()} disabled={isLoading} aria-label="刷新成员列表" title="刷新" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-40">
                <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
              </button>
            </div>
            <div className="overflow-hidden rounded-2xl border border-line bg-surface">
              {isLoading && members.length === 0 ? (
                <div className="px-5 py-8 text-center text-body-sm text-muted">正在读取成员…</div>
              ) : (
                <div className="divide-y divide-line">
                  {members.map((member) => {
                    const canEditMember = canManageMembers && !member.isCurrentUser && (currentRole === 'owner' || (member.role !== 'owner' && member.role !== 'admin'));
                    const ownerCount = members.filter((item) => item.role === 'owner').length;
                    const canRemove = canEditMember && !(member.role === 'owner' && ownerCount <= 1);
                    return (
                      <div key={member.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-subtle text-body-sm font-semibold text-secondary">
                          {member.displayName.trim().slice(0, 1).toUpperCase() || '用'}
                        </span>
                        <div className="min-w-[120px] flex-1">
                          <div className="flex items-center gap-1.5 text-body-sm font-medium text-ink">
                            {member.displayName}
                            {member.isCurrentUser && <span className="rounded bg-subtle px-1.5 py-0.5 text-caption font-normal text-muted">我</span>}
                          </div>
                          <div className="mt-0.5 text-caption text-muted">{ROLE_LABELS[member.role]}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          {member.role === 'owner' && <Crown size={13} className="text-warning" />}
                          {canEditMember ? (
                            <div className="w-32">
                              <ModelSelect
                                value={member.role}
                                options={roleOptions}
                                onChange={(v) => void handleChangeRole(member, v as WorkspaceRole)}
                                ariaLabel={`修改 ${member.displayName} 的角色`}
                              />
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-caption text-muted">
                              {member.role === 'admin' && <Shield size={12} />}
                              {ROLE_LABELS[member.role]}
                            </span>
                          )}
                          {canRemove && (
                            <button type="button" onClick={() => void handleRemoveMember(member)} disabled={busyMemberId === member.userId} title="移出空间" aria-label={`移出成员 ${member.displayName}`} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger disabled:opacity-40">
                              <UserMinus size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {canManageMembers && (
              <div className="rounded-2xl border border-line bg-surface p-4.5">
                <h4 className="text-body font-semibold text-ink">邀请成员加入</h4>
                <p className="mt-1 text-body-sm text-muted">生成一条邀请链接发给对方，打开后即可加入当前空间。</p>
                <form onSubmit={(event) => void handleCreateInvitation(event)} className="mt-3 flex flex-wrap items-end gap-2.5">
                  <div className="w-36 space-y-1">
                    <span className="block text-caption text-muted">角色</span>
                    <ModelSelect value={inviteRole} options={roleOptions} onChange={(v) => setInviteRole(v as WorkspaceRole)} />
                  </div>
                  <div className="w-32 space-y-1">
                    <span className="block text-caption text-muted">有效期</span>
                    <ModelSelect
                      value={String(inviteExpiry)}
                      options={[{ value: '1', label: '1 天' }, { value: '7', label: '7 天' }, { value: '14', label: '14 天' }, { value: '30', label: '30 天' }]}
                      onChange={(v) => setInviteExpiry(Number(v))}
                    />
                  </div>
                  <button type="submit" className="mc-btn mc-btn-primary">
                    <Plus size={14} />
                    <span>生成邀请链接</span>
                  </button>
                </form>

                {inviteUrl && (
                  <div className="mt-3 rounded-xl bg-brand-soft/35 p-3">
                    <p className="mb-2 text-caption font-medium text-ink">链接已生成（仅显示这一次，请复制保存）：</p>
                    <div className="flex gap-2">
                      <input readOnly value={inviteUrl} onFocus={(e) => e.currentTarget.select()} aria-label="新建的邀请链接" className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-canvas px-2.5 font-mono text-[12px] text-secondary outline-none" />
                      <button type="button" onClick={() => void handleCopyInvitation()} className="mc-btn mc-btn-secondary shrink-0">
                        {inviteCopied ? <Check size={13} /> : <Copy size={13} />}
                        <span>{inviteCopied ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {invitations.length > 0 && (
                  <details className="mt-4 border-t border-line pt-3">
                    <summary className="cursor-pointer text-body-sm font-medium text-secondary">历史邀请记录（{invitations.length}）</summary>
                    <div className="mt-2 divide-y divide-line rounded-xl border border-line">
                      {invitations.slice(0, 10).map((invitation) => (
                        <div key={invitation.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-caption">
                          <span className="font-medium text-ink">{ROLE_LABELS[invitation.role]}</span>
                          <span className="flex-1 text-muted">{formatDate(invitation.createdAt)} 创建 · {formatDate(invitation.expiresAt)} 到期</span>
                          <span className={cn('rounded-full px-2 py-0.5', invitation.status === 'pending' ? 'bg-success-soft text-success' : 'bg-subtle text-muted')}>
                            {INVITATION_STATUS_LABELS[invitation.status]}
                          </span>
                          {invitation.status === 'pending' && (
                            <button type="button" onClick={() => void handleRevokeInvitation(invitation)} disabled={busyInvitationId === invitation.id} className="text-secondary hover:text-ink hover:underline disabled:opacity-40">撤销</button>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </section>
        )}

        {/* 云端同步 */}
        <section className="space-y-3">
          <h3 className="px-0.5 text-body font-semibold text-ink">跨设备与云端同步</h3>
          {currentWorkspace && <SyncConnectionPanel workspaceId={currentWorkspace.id} workspaceRole={currentRole ?? 'member'} />}
          <SyncDevicesPanel workspaceId={currentWorkspace?.id} syncEnabled={cloudSyncConfigured} />
        </section>

        {/* 同步冲突：无未处理冲突时只显示一行轻提示 */}
        {unresolvedConflicts.length === 0 ? (
          <div className="flex items-center justify-between rounded-xl border border-line/70 bg-subtle/30 px-4 py-2.5 text-caption text-muted">
            <span>同步冲突：当前没有待处理的内容冲突</span>
            <button type="button" onClick={() => void refreshConflictListOnly()} disabled={syncLoading} className="text-muted hover:text-ink">刷新</button>
          </div>
        ) : (
          <section className="rounded-2xl border border-warning/30 bg-surface">
            <button type="button" onClick={() => setConflictsOpen(v => !v)} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left">
              <div className="flex items-center gap-2.5">
                <span className="text-body font-semibold text-ink">同步冲突</span>
                <span className="rounded-full bg-warning-soft px-2 py-0.5 text-caption font-medium text-warning">{unresolvedConflicts.length} 条待处理</span>
              </div>
              <ChevronDown size={16} className={cn('text-muted transition-transform', conflictsOpen && 'rotate-180')} />
            </button>
            {conflictsOpen && (
              <div className="space-y-3 border-t border-line px-5 py-4">
                <p className="text-body-sm text-muted">两端同时修改了同一内容时会产生冲突，选择保留哪个版本即可继续同步。</p>
                {unresolvedConflicts.map((conflict) => (
                  <div key={conflict.conflictId} className="rounded-xl border border-line bg-canvas p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-muted">
                      <span className="font-medium text-secondary">{ENTITY_TYPE_LABELS[conflict.entityType] ?? '内容项'}</span>
                      <span>{formatDate(conflict.detectedAt)}</span>
                    </div>
                    <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                      <div className="rounded-lg bg-subtle/60 px-3 py-2.5">
                        <div className="text-caption text-muted">这台设备的版本</div>
                        <div className="mt-1 truncate text-body-sm font-medium text-ink">{formatConflictPreview(conflict.local.data)}</div>
                      </div>
                      <div className="rounded-lg bg-subtle/60 px-3 py-2.5">
                        <div className="text-caption text-muted">云端的版本</div>
                        <div className="mt-1 truncate text-body-sm font-medium text-ink">{formatConflictPreview(conflict.remote.data)}</div>
                      </div>
                    </div>
                    {currentRole !== 'viewer' && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <details className="text-caption text-muted">
                          <summary className="cursor-pointer hover:text-secondary">手动合并详细字段</summary>
                          <textarea value={mergedDrafts[conflict.conflictId] ?? '{}'} onChange={(e) => setMergedDrafts(cur => ({ ...cur, [conflict.conflictId]: e.target.value }))} rows={5} spellCheck={false} className="mt-2 w-full rounded-lg border border-line bg-surface p-2 font-mono text-[11px] text-ink outline-none focus:border-brand" />
                          <button type="button" disabled={busyConflictId === conflict.conflictId} onClick={() => void handleResolveSyncConflict(conflict.conflictId, 'merged')} className="mc-btn mc-btn-secondary mc-btn-sm mt-2">保存合并结果</button>
                        </details>
                        <div className="flex items-center gap-2">
                          <button type="button" disabled={busyConflictId === conflict.conflictId} onClick={() => void handleResolveSyncConflict(conflict.conflictId, 'remote')} className="mc-btn mc-btn-secondary mc-btn-sm">用云端版本</button>
                          <button type="button" disabled={busyConflictId === conflict.conflictId} onClick={() => void handleResolveSyncConflict(conflict.conflictId, 'local')} className="mc-btn mc-btn-primary mc-btn-sm">保留本机版本</button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );

  async function refreshConflictListOnly(): Promise<void> {
    setSyncLoading(true);
    try {
      const conflicts = await api.listSyncConflicts(100);
      setSyncConflicts(conflicts);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '刷新同步冲突失败');
    } finally {
      setSyncLoading(false);
    }
  }
}
