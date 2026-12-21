import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, Check, Clipboard, Crown, Link2, Plus, RefreshCw, Shield, UserMinus, UsersRound } from 'lucide-react';
import { AdminModuleIcon } from '../icons/AdminIcons';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { api } from '../../lib/api';
import { SYNC_COMPLETED_EVENT } from '../../lib/sync-client';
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

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(date);
}

function formatSyncValue(value: SyncJsonValue): string {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return serialized.length > 1200 ? `${serialized.slice(0, 1200)}…` : serialized;
}

function parseMergedData(value: string): Record<string, SyncJsonValue> {
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('合并内容必须是 JSON 对象');
  return parsed as Record<string, SyncJsonValue>;
}

/** 展示工作区成员与邀请操作；前端按当前角色隐藏入口，最终权限仍由服务端校验。 */
export function WorkspaceView({ workspaces, activeWorkspaceId, notice, onSelectWorkspace, onCreateWorkspace }: WorkspaceViewProps) {
  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitationRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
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
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [mergedDrafts, setMergedDrafts] = useState<Record<string, string>>({});
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const syncLoadSequence = useRef(0);

  const currentWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId);
  const currentRole = currentWorkspace?.role;
  const canManageMembers = currentRole === 'owner' || currentRole === 'admin';
  const canCreateWorkspace = currentRole === 'owner';
  const teamWorkspaces = useMemo(() => workspaces.filter((workspace) => workspace.kind === 'team'), [workspaces]);

  const loadSyncConflicts = async (): Promise<void> => {
    const requestSequence = ++syncLoadSequence.current;
    setSyncLoading(true);
    setSyncNotice(null);
    try {
      const conflicts = await api.listSyncConflicts(100);
      if (requestSequence !== syncLoadSequence.current) return;
      setSyncConflicts(conflicts);
      setMergedDrafts(Object.fromEntries(conflicts.map(conflict => [conflict.conflictId, JSON.stringify(conflict.local.data ?? {}, null, 2)])));
    } catch (error) {
      if (requestSequence !== syncLoadSequence.current) return;
      setSyncNotice(error instanceof Error ? error.message : '读取同步冲突失败');
    } finally {
      if (requestSequence === syncLoadSequence.current) setSyncLoading(false);
    }
  };

  useEffect(() => {
    syncLoadSequence.current += 1;
    setSyncConflicts([]);
    setSyncNotice(null);
    void loadSyncConflicts();
    const handleSyncCompleted = (event: Event): void => {
      const detail = (event as CustomEvent<{ workspaceId?: unknown }>).detail;
      if (detail?.workspaceId === activeWorkspaceId) void loadSyncConflicts();
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, handleSyncCompleted);
    return () => {
      syncLoadSequence.current += 1;
      window.removeEventListener(SYNC_COMPLETED_EVENT, handleSyncCompleted);
    };
  }, [activeWorkspaceId]);

  const handleResolveSyncConflict = async (conflictId: string, resolution: 'local' | 'remote' | 'merged'): Promise<void> => {
    if (busyConflictId) return;
    setBusyConflictId(conflictId);
    setSyncNotice(null);
    try {
      const mergedData = resolution === 'merged' ? parseMergedData(mergedDrafts[conflictId] ?? '{}') : undefined;
      await api.resolveSyncConflict(conflictId, resolution, mergedData);
      setSyncNotice('冲突已解决，并已生成新的同步变更');
      await loadSyncConflicts();
    } catch (error) {
      setSyncNotice(error instanceof Error ? error.message : '解决同步冲突失败');
    } finally {
      setBusyConflictId(null);
    }
  };

  useEffect(() => {
    // 空间快速切换时丢弃旧工作区的响应，避免成员名单短暂串到新页面。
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
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '创建团队空间失败');
    } finally {
      setIsCreating(false);
    }
  };

  const handleChangeRole = async (member: WorkspaceMemberRecord, role: WorkspaceRole): Promise<void> => {
    if (!currentWorkspace || busyMemberId) return;
    setBusyMemberId(member.userId);
    setErrorMessage(null);
    try {
      const updatedMembers = await api.setWorkspaceMemberRole(currentWorkspace.id, member.userId, role);
      setMembers(updatedMembers);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '更新成员角色失败');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleRemoveMember = async (member: WorkspaceMemberRecord): Promise<void> => {
    if (!currentWorkspace || busyMemberId || member.isCurrentUser) return;
    const confirmed = await confirmAction({
      title: `移出成员「${member.displayName}」？`,
      description: '移出后该成员将失去当前工作区的访问权限。',
      confirmText: '确认移出',
      danger: true,
    });
    if (!confirmed) return;
    setBusyMemberId(member.userId);
    setErrorMessage(null);
    try {
      const result = await api.removeWorkspaceMember(currentWorkspace.id, member.userId);
      if (!result.removed) throw new Error('成员已离开工作区或记录不存在');
      setMembers((current) => current.filter((item) => item.userId !== member.userId));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '移除成员失败');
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
      // 邀请明文只从创建响应取得，页面刷新后不会再次显示。
      const url = new URL(window.location.href);
      url.searchParams.set('invite', result.token);
      const shareUrl = `${url.origin}${url.pathname}${url.search}${url.hash}`;
      setInviteUrl(shareUrl);
      setInvitations((current) => [result.invitation, ...current]);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '创建邀请失败');
    }
  };

  const handleCopyInvitation = async (): Promise<void> => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? `复制失败，请手动复制邀请链接。${error.message}` : '复制失败，请手动复制邀请链接');
    }
  };

  const handleRevokeInvitation = async (invitation: WorkspaceInvitationRecord): Promise<void> => {
    if (!currentWorkspace || busyInvitationId) return;
    const confirmed = await confirmAction({
      title: '撤销这条邀请链接？',
      description: '撤销后，此邀请链接将无法继续用于加入工作区。',
      confirmText: '确认撤销',
      danger: true,
    });
    if (!confirmed) return;
    setBusyInvitationId(invitation.id);
    setErrorMessage(null);
    try {
      const result = await api.revokeWorkspaceInvitation(currentWorkspace.id, invitation.id);
      if (!result.revoked) throw new Error('邀请已使用、已撤销或已过期');
      setInvitations((current) => current.map((item) => item.id === invitation.id
        ? { ...item, status: 'revoked', revokedAt: new Date().toISOString() }
        : item));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '撤销邀请失败');
    } finally {
      setBusyInvitationId(null);
    }
  };

  const refreshTeamData = async (): Promise<void> => {
    if (!currentWorkspace || currentWorkspace.kind !== 'team') return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const [memberList, invitationList] = await Promise.all([
        api.listWorkspaceMembers(currentWorkspace.id),
        canManageMembers ? api.listWorkspaceInvitations(currentWorkspace.id) : Promise.resolve([]),
      ]);
      setMembers(memberList);
      setInvitations(invitationList);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '刷新团队信息失败');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="w-full">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AdminModuleIcon kind="workspace" size={40} />
            <div>
              <h1 className="text-heading font-semibold text-ink">团队与同步</h1>
              <p className="mt-0.5 max-w-[640px] text-body text-muted">
                管理个人与团队工作区、成员角色权限，以及跨设备离线同步与冲突处理。
              </p>
            </div>
          </div>
          {currentWorkspace && (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/25 bg-blue-500/10 px-3 py-1 text-body-sm text-blue-700 dark:text-blue-300">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              <span>当前空间：{currentWorkspace.name}</span>
            </div>
          )}
        </header>

        {notice && <div role="status" className="mb-5 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.07] px-4 py-3 text-body-sm text-emerald-700"><Check size={15} />{notice}</div>}
        {errorMessage && <div role="alert" className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3 text-body-sm leading-5 text-red-600"><span>{errorMessage}</span><button type="button" onClick={() => setErrorMessage(null)} className="shrink-0 font-medium">关闭</button></div>}

        <section className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-body font-semibold text-ink">你加入的空间</h2>
              <p className="mt-1 text-label text-muted">空间之间相互隔离，切换后只会显示该空间的数据。</p>
            </div>
            <span className="text-caption tabular-nums text-muted">{workspaces.length} 个空间</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {workspaces.map((workspace) => {
              const selected = workspace.id === activeWorkspaceId;
              return (
                <button
                  key={workspace.id}
                  type="button"
                  onClick={() => onSelectWorkspace(workspace.id)}
                  className={`group rounded-xl border p-3.5 text-left transition-colors ${selected ? 'border-line-strong bg-subtle' : 'border-line bg-surface hover:bg-hover'}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <AdminModuleIcon
                        kind={workspace.kind === 'team' ? 'workspace' : 'notes'}
                        size={32}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-body-sm font-medium text-ink">{workspace.name}</span>
                        <span className="mt-0.5 block text-micro text-muted">{workspace.kind === 'team' ? '团队空间' : '个人空间'}</span>
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-canvas px-2 py-1 text-micro text-secondary">{workspace.role ? ROLE_LABELS[workspace.role] : '成员'}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {canCreateWorkspace && (
          <section className="mb-7 rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-ink"><Plus size={17} /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-body font-semibold text-ink">创建团队空间</h2>
                <p className="mt-1 text-label leading-5 text-secondary">为项目或团队建立独立空间。创建后你会成为该空间的所有者。</p>
                <form onSubmit={(event) => void handleCreateWorkspace(event)} className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input value={teamName} onChange={(event) => setTeamName(event.target.value)} maxLength={100} placeholder="例如：产品研究组" aria-label="团队空间名称" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none placeholder:text-muted focus:border-line-strong" />
                  <button type="submit" disabled={!teamName.trim() || isCreating} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">{isCreating ? '正在创建…' : '创建团队'}</button>
                </form>
              </div>
            </div>
          </section>
        )}

        {currentWorkspace && (
          <div className="mb-7 space-y-3">
            <SyncConnectionPanel workspaceId={currentWorkspace.id} workspaceRole={currentRole ?? 'member'} />
            <SyncDevicesPanel workspaceId={currentWorkspace.id} />
          </div>
        )}

        {currentWorkspace?.kind === 'team' ? (
          <>
            <section className="mb-6 overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
                <div className="flex items-center gap-2.5">
                  <UsersRound size={16} className="text-muted" />
                  <div>
                    <h2 className="text-body font-semibold text-ink">成员</h2>
                    <p className="mt-0.5 text-caption text-muted">{members.length} 位成员 · {currentWorkspace.name}</p>
                  </div>
                </div>
                <button type="button" onClick={() => void refreshTeamData()} disabled={isLoading} aria-label="刷新团队数据" title="刷新" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"><RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} /></button>
              </div>
              {isLoading && members.length === 0 ? (
                <div className="px-5 py-8 text-center text-label text-muted">正在读取成员信息…</div>
              ) : members.length === 0 ? (
                <div className="px-5 py-8 text-center text-label text-muted">当前空间还没有成员。</div>
              ) : (
                <div className="divide-y divide-line">
                  {members.map((member) => {
                    const canEditMember = canManageMembers && !member.isCurrentUser && (currentRole === 'owner' || (member.role !== 'owner' && member.role !== 'admin'));
                    const roleOptions: WorkspaceRole[] = currentRole === 'owner' ? ['owner', 'admin', 'member', 'viewer'] : ['member', 'viewer'];
                    const ownerCount = members.filter((item) => item.role === 'owner').length;
                    const canRemove = canEditMember && (currentRole === 'owner' || (member.role !== 'owner' && member.role !== 'admin')) && !(member.role === 'owner' && ownerCount <= 1);
                    return (
                      <div key={member.userId} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle text-label font-semibold text-secondary">{member.displayName.trim().slice(0, 1).toUpperCase() || '用'}</span>
                        <div className="min-w-[130px] flex-1">
                          <div className="flex items-center gap-1.5 text-body-sm font-medium text-ink">{member.displayName}{member.isCurrentUser && <span className="rounded bg-subtle px-1.5 py-0.5 text-micro font-normal text-muted">你</span>}</div>
                          <div className="mt-0.5 truncate text-micro text-muted" title={member.userId}>{member.userId}</div>
                        </div>
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-micro ${member.role === 'owner' ? 'bg-amber-500/10 text-amber-700' : 'bg-subtle text-secondary'}`}>
                          {member.role === 'owner' ? <Crown size={11} /> : member.role === 'admin' ? <Shield size={11} /> : null}
                          {ROLE_LABELS[member.role]}
                        </span>
                        {canEditMember && (
                          <select aria-label={`修改 ${member.displayName} 的角色`} value={member.role} disabled={busyMemberId === member.userId} onChange={(event) => void handleChangeRole(member, event.target.value as WorkspaceRole)} className="h-8 rounded-lg border border-line bg-canvas px-2 text-caption text-secondary outline-none focus:border-line-strong disabled:opacity-50">
                            {roleOptions.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                          </select>
                        )}
                        {canRemove && <button type="button" onClick={() => void handleRemoveMember(member)} disabled={busyMemberId === member.userId} aria-label={`移除成员 ${member.displayName}`} title="移除成员" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-red-500/10 hover:text-red-600 disabled:opacity-40"><UserMinus size={14} /></button>}
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="border-t border-line bg-subtle/50 px-4 py-3 text-micro leading-5 text-muted sm:px-5">所有者可以管理全部成员。管理员可以管理普通成员和只读成员。只读成员只能查看空间内容。</div>
            </section>

            {canManageMembers && (
              <section className="mb-7 rounded-2xl border border-line bg-surface">
                <div className="border-b border-line px-4 py-3.5 sm:px-5">
                  <div className="flex items-center gap-2"><Link2 size={15} className="text-muted" /><h2 className="text-body font-semibold text-ink">邀请成员</h2></div>
                  <p className="mt-1 text-caption text-muted">创建一次性邀请链接。链接使用后即失效，请通过可信渠道分享。</p>
                </div>
                <div className="p-4 sm:p-5">
                  <form onSubmit={(event) => void handleCreateInvitation(event)} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="flex-1 text-micro font-medium text-muted">加入后的角色
                      <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as WorkspaceRole)} className="mt-1 block h-9 w-full rounded-lg border border-line bg-canvas px-2.5 text-label text-ink outline-none focus:border-line-strong">
                        {(currentRole === 'owner' ? ['owner', 'admin', 'member', 'viewer'] as WorkspaceRole[] : ['member', 'viewer'] as WorkspaceRole[]).map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                      </select>
                    </label>
                    <label className="w-full text-micro font-medium text-muted sm:w-[150px]">有效期
                      <select value={inviteExpiry} onChange={(event) => setInviteExpiry(Number(event.target.value))} className="mt-1 block h-9 w-full rounded-lg border border-line bg-canvas px-2.5 text-label text-ink outline-none focus:border-line-strong">
                        <option value={1}>1 天</option><option value={7}>7 天</option><option value={14}>14 天</option><option value={30}>30 天</option>
                      </select>
                    </label>
                    <button type="submit" className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90"><Plus size={14} />生成邀请链接</button>
                  </form>

                  {inviteUrl && (
                    <div className="mt-3 rounded-xl border border-line bg-subtle/70 p-3">
                      <p className="mb-2 text-caption font-medium text-ink">邀请已创建。请现在复制并保存链接。</p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} aria-label="新建的邀请链接" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2.5 font-mono text-micro text-secondary outline-none" />
                        <button type="button" onClick={() => void handleCopyInvitation()} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line-strong bg-surface px-3 text-label font-medium text-ink hover:bg-hover">{inviteCopied ? <Check size={13} /> : <Clipboard size={13} />}{inviteCopied ? '已复制' : '复制链接'}</button>
                      </div>
                    </div>
                  )}

                  <div className="mt-5 border-t border-line pt-4">
                    <div className="mb-2 text-caption font-medium text-secondary">邀请记录</div>
                    {invitations.length === 0 ? <p className="rounded-lg bg-subtle/60 px-3 py-4 text-center text-caption text-muted">还没有邀请记录。</p> : (
                      <div className="divide-y divide-line rounded-xl border border-line">
                        {invitations.map((invitation) => (
                          <div key={invitation.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                            <span className="min-w-[88px] text-label font-medium text-ink">{ROLE_LABELS[invitation.role]}</span>
                            <span className="flex-1 text-micro text-muted">创建于 {formatDate(invitation.createdAt)} · 到期 {formatDate(invitation.expiresAt)}</span>
                            <span className={`rounded-full px-2 py-1 text-micro ${invitation.status === 'pending' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-subtle text-muted'}`}>{INVITATION_STATUS_LABELS[invitation.status]}</span>
                            {invitation.status === 'pending' && <button type="button" onClick={() => void handleRevokeInvitation(invitation)} disabled={busyInvitationId === invitation.id} className="rounded-md px-2 py-1 text-micro font-medium text-secondary hover:bg-hover hover:text-ink disabled:opacity-40">撤销</button>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}
          </>
        ) : currentWorkspace?.kind === 'personal' ? (
          <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary"><Crown size={16} /></span>
              <div>
                <h2 className="text-body font-semibold text-ink">你的个人空间</h2>
                <p className="mt-1 max-w-[560px] text-label leading-5 text-secondary">个人知识库、对话和笔记只对你开放。创建团队空间后，可以单独邀请成员共享团队内容。</p>
                {teamWorkspaces.length > 0 && <p className="mt-3 text-caption text-muted">你还加入了 {teamWorkspaces.length} 个团队空间，可从上方切换并管理成员。</p>}
                {!canCreateWorkspace && <p className="mt-3 inline-flex items-center gap-1.5 text-caption text-muted"><Shield size={12} />当前角色无权创建空间。</p>}
              </div>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-line bg-surface px-5 py-8 text-center text-label text-muted">暂时没有可访问的工作区。请刷新后重试。</section>
        )}

        <section className="mt-7 rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={16} className="text-muted" />
              <div>
                <h2 className="text-body font-semibold text-ink">同步冲突</h2>
                <p className="mt-0.5 text-caption text-muted">当前工作区内的并发编辑记录，解决结果会追加新的变更</p>
              </div>
            </div>
            <button type="button" onClick={() => void loadSyncConflicts()} disabled={syncLoading} aria-label="刷新同步冲突" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"><RefreshCw size={14} className={syncLoading ? 'animate-spin' : ''} /></button>
          </div>
          {syncNotice && <p role="status" className="border-b border-line px-4 py-2.5 text-label text-secondary sm:px-5">{syncNotice}</p>}
          {syncConflicts.length === 0 ? (
            <p className="px-5 py-7 text-center text-label text-muted">{syncLoading ? '正在读取冲突记录…' : '当前没有同步冲突'}</p>
          ) : (
            <div className="divide-y divide-line">
              {syncConflicts.map((conflict) => (
                <article key={conflict.conflictId} className="space-y-3 px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-center gap-2 text-caption">
                    <span className="rounded-full bg-amber-500/10 px-2 py-1 text-amber-700">{conflict.entityType}</span>
                    <code className="min-w-0 flex-1 truncate text-muted">{conflict.entityId}</code>
                    <span className="text-muted">{formatDate(conflict.detectedAt)}</span>
                    {conflict.resolution && <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-emerald-700">已解决 · {conflict.resolution}</span>}
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    {([['本地版本', conflict.local], ['远端版本', conflict.remote]] as const).map(([label, change]) => (
                      <div key={label} className="min-w-0 rounded-xl border border-line bg-canvas p-3">
                        <div className="mb-2 flex items-center justify-between text-micro text-muted"><span>{label} · 修订 {change.revision.revision}</span><span>{change.operation === 'delete' ? '删除' : '更新'}</span></div>
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words text-micro leading-5 text-secondary">{change.data ? Object.entries(change.data).map(([key, value]) => `${key}: ${formatSyncValue(value)}`).join('\n') : '（无数据，表示删除标记）'}</pre>
                      </div>
                    ))}
                  </div>
                  {!conflict.resolvedAt && currentRole !== 'viewer' && (
                    <div className="space-y-2 rounded-xl border border-dashed border-line-strong p-3">
                      <label className="block text-micro font-medium text-secondary">合并后的实体 JSON</label>
                      <textarea value={mergedDrafts[conflict.conflictId] ?? '{}'} onChange={(event) => setMergedDrafts(current => ({ ...current, [conflict.conflictId]: event.target.value }))} rows={5} spellCheck={false} className="w-full resize-y rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-micro leading-5 text-ink outline-none focus:border-line-strong" />
                      <div className="flex flex-wrap justify-end gap-2">
                        <button type="button" disabled={busyConflictId === conflict.conflictId} onClick={() => void handleResolveSyncConflict(conflict.conflictId, 'local')} className="rounded-lg border border-line-strong px-3 py-1.5 text-micro font-medium text-secondary hover:bg-hover disabled:opacity-40">保留本地</button>
                        <button type="button" disabled={busyConflictId === conflict.conflictId} onClick={() => void handleResolveSyncConflict(conflict.conflictId, 'remote')} className="rounded-lg border border-line-strong px-3 py-1.5 text-micro font-medium text-secondary hover:bg-hover disabled:opacity-40">采用远端</button>
                        <button type="button" disabled={busyConflictId === conflict.conflictId} onClick={() => void handleResolveSyncConflict(conflict.conflictId, 'merged')} className="rounded-lg bg-accent px-3 py-1.5 text-micro font-medium text-accent-fg hover:opacity-90 disabled:opacity-40">{busyConflictId === conflict.conflictId ? '处理中…' : '保存合并'}</button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
