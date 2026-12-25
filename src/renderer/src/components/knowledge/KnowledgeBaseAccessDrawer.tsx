import { Check, Copy, Link2, Loader2, Shield, UsersRound, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { MessagePlugin } from 'tdesign-react';
import { notifyError } from '../../lib/notify';
import { api } from '../../lib/api';
import type { KnowledgeBase, KnowledgeBasePermission, KnowledgeBasePermissionRecord, KnowledgeBaseShareLinkRecord, WorkspaceMemberRecord } from '../../types/workspace';

interface KnowledgeBaseAccessDrawerProps {
  visible: boolean;
  knowledgeBase: KnowledgeBase;
  canWrite: boolean;
  canManageWorkspace: boolean;
  onClose: () => void;
}

type PermissionChoice = KnowledgeBasePermission | 'inherit';

function shareStatus(link: KnowledgeBaseShareLinkRecord): string {
  if (link.revokedAt) return '已撤销';
  if (link.expiresAt && Date.parse(link.expiresAt) <= Date.now()) return '已过期';
  return '有效';
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

/** 管理知识库成员权限，并生成可撤销的只读问答链接。 */
export function KnowledgeBaseAccessDrawer({
  visible,
  knowledgeBase,
  canWrite,
  canManageWorkspace,
  onClose,
}: KnowledgeBaseAccessDrawerProps) {
  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);
  const [permissions, setPermissions] = useState<KnowledgeBasePermissionRecord[]>([]);
  const [shareLinks, setShareLinks] = useState<KnowledgeBaseShareLinkRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [creatingShare, setCreatingShare] = useState(false);
  const [visibleToken, setVisibleToken] = useState<{ linkId: string; value: string } | null>(null);
  const permissionByUserId = useMemo(() => new Map(permissions.map(permission => [permission.userId, permission.permission])), [permissions]);
  const shareUrl = useMemo(() => {
    if (!visibleToken || window.location.protocol === 'file:') return '';
    const url = new URL('/', window.location.origin);
    url.searchParams.set('share', visibleToken.value);
    return url.toString();
  }, [visibleToken]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    const load = async (): Promise<void> => {
      try {
        const [workspaceMembers, knowledgeBasePermissions, links] = await Promise.all([
          canManageWorkspace ? api.listWorkspaceMembers(knowledgeBase.workspaceId) : Promise.resolve([]),
          canManageWorkspace ? api.listKnowledgeBasePermissions(knowledgeBase.id) : Promise.resolve([]),
          canWrite ? api.listKnowledgeBaseShareLinks(knowledgeBase.id) : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setMembers(workspaceMembers);
        setPermissions(knowledgeBasePermissions);
        setShareLinks(links);
      } catch (error) {
        if (!cancelled) notifyError(error instanceof Error ? error.message : '读取知识库权限失败', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [canManageWorkspace, canWrite, knowledgeBase.id, knowledgeBase.workspaceId, visible]);

  const handlePermissionChange = async (userId: string, permission: PermissionChoice): Promise<void> => {
    setSavingUserId(userId);
    try {
      if (permission === 'inherit') {
        await api.clearKnowledgeBasePermission(knowledgeBase.id, userId);
        setPermissions(current => current.filter(item => item.userId !== userId));
      } else {
        const updated = await api.setKnowledgeBasePermission(knowledgeBase.id, userId, permission);
        setPermissions(current => [...current.filter(item => item.userId !== userId), updated]);
      }
      MessagePlugin.success('成员权限已保存');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '保存成员权限失败', error);
    } finally {
      setSavingUserId(null);
    }
  };

  const handleCreateShare = async (): Promise<void> => {
    setCreatingShare(true);
    try {
      const created = await api.createKnowledgeBaseShareLink(knowledgeBase.id, 30);
      setShareLinks(current => [created.link, ...current]);
      setVisibleToken({ linkId: created.link.id, value: created.token });
      MessagePlugin.success('只读问答链接已生成');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '生成分享链接失败', error);
    } finally {
      setCreatingShare(false);
    }
  };

  const handleCopyShareUrl = async (): Promise<void> => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      MessagePlugin.success('分享链接已复制');
    } catch {
      notifyError('复制失败，请手动选择链接文本', undefined);
    }
  };

  const handleRevokeShare = async (link: KnowledgeBaseShareLinkRecord): Promise<void> => {
    try {
      await api.revokeKnowledgeBaseShareLink(knowledgeBase.id, link.id);
      setShareLinks(current => current.map(item => item.id === link.id ? { ...item, revokedAt: new Date().toISOString() } : item));
      if (visibleToken?.linkId === link.id) setVisibleToken(null);
      MessagePlugin.success('分享链接已撤销');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '撤销分享链接失败', error);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[70] transition-opacity ${visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
      aria-hidden={!visible}
    >
      <button type="button" tabIndex={visible ? 0 : -1} aria-label="关闭权限与分享" onClick={onClose} className="absolute inset-0 bg-black/20" />
      <aside className={`absolute inset-y-0 right-0 flex w-full max-w-[520px] flex-col border-l border-line bg-canvas shadow-2xl transition-transform ${visible ? 'translate-x-0' : 'translate-x-full'}`}>
        <header className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-body-lg font-semibold text-ink">权限与分享</h2>
            <p className="mt-0.5 truncate text-label text-muted">{knowledgeBase.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"><X size={16} /></button>
        </header>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
          {loading && <div className="flex items-center gap-2 text-label text-muted"><Loader2 size={14} className="animate-spin" />正在读取权限信息…</div>}

          {canManageWorkspace && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <UsersRound size={15} className="text-secondary" />
                <h3 className="text-body-sm font-semibold text-ink">工作区成员权限</h3>
              </div>
              <p className="text-label leading-5 text-muted">默认跟随工作区角色。此处可为单个成员设置知识库例外权限。</p>
              <div className="divide-y divide-line rounded-xl border border-line bg-surface">
                {members.map(member => {
                  const selectedPermission = permissionByUserId.get(member.userId) ?? 'inherit';
                  return (
                    <div key={member.userId} className="flex items-center justify-between gap-3 px-3.5 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-body-sm font-medium text-ink">{member.displayName}{member.isCurrentUser ? '（你）' : ''}</div>
                        <div className="mt-0.5 text-caption text-muted">工作区角色：{member.role}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {savingUserId === member.userId && <Loader2 size={13} className="animate-spin text-muted" />}
                        {member.role === 'owner' || member.role === 'admin' ? (
                          <span className="text-caption text-muted">管理员保留访问权限</span>
                        ) : (
                          <select
                            value={selectedPermission}
                            disabled={savingUserId !== null || member.status !== 'active'}
                            onChange={event => void handlePermissionChange(member.userId, event.target.value as PermissionChoice)}
                            aria-label={`设置 ${member.displayName} 的知识库权限`}
                            className="h-8 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none focus:border-line-strong disabled:opacity-50"
                          >
                            <option value="inherit">继承工作区</option>
                            <option value="viewer">只读</option>
                            <option value="editor">可编辑</option>
                            <option value="blocked">禁止访问</option>
                          </select>
                        )}
                      </div>
                    </div>
                  );
                })}
                {!loading && members.length === 0 && <div className="px-3.5 py-5 text-center text-label text-muted">当前工作区没有可配置成员。</div>}
              </div>
            </section>
          )}

          {canWrite && (
            <section className="space-y-3 border-t border-line pt-5">
              <div className="flex items-center gap-2">
                <Shield size={15} className="text-secondary" />
                <h3 className="text-body-sm font-semibold text-ink">只读问答分享</h3>
              </div>
              <p className="text-label leading-5 text-muted">持有链接的人可以提问并查看引用片段。链接默认 30 天后失效，也可随时撤销。</p>
              <button
                type="button"
                onClick={() => void handleCreateShare()}
                disabled={creatingShare}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {creatingShare ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
                生成 30 天链接
              </button>
              {visibleToken && shareUrl && (
                <div className="rounded-xl border border-line-strong bg-surface p-3">
                  <label className="mb-1.5 block text-caption font-medium text-secondary" htmlFor="knowledge-share-url">新生成的分享链接</label>
                  <div className="flex gap-2">
                    <input id="knowledge-share-url" readOnly value={shareUrl} onFocus={event => event.currentTarget.select()} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2.5 text-caption text-ink outline-none" />
                    <button type="button" onClick={() => void handleCopyShareUrl()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-caption text-secondary hover:bg-hover hover:text-ink"><Copy size={12} />复制</button>
                  </div>
                  <p className="mt-1.5 flex items-center gap-1 text-caption text-muted"><Check size={11} />完整令牌只在创建时显示一次。</p>
                </div>
              )}
              {visibleToken && !shareUrl && window.location.protocol === 'file:' && (
                <p className="rounded-lg bg-subtle px-3 py-2 text-label leading-5 text-secondary">请在 Web 端打开此知识库生成可访问的分享页链接。</p>
              )}
              <div className="space-y-2">
                {shareLinks.map(link => {
                  const status = shareStatus(link);
                  return (
                    <div key={link.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-label font-medium text-ink">
                          <span className={`h-1.5 w-1.5 rounded-full ${status === '有效' ? 'bg-emerald-500' : 'bg-muted/50'}`} />
                          {status}
                        </div>
                        <div className="mt-1 text-caption text-muted">创建于 {formatDate(link.createdAt)}</div>
                        <div className="mt-0.5 text-caption text-muted">{link.expiresAt ? `到期于 ${formatDate(link.expiresAt)}` : '永久有效'}</div>
                      </div>
                      {status === '有效' && (
                        <button type="button" onClick={() => void handleRevokeShare(link)} className="shrink-0 rounded-lg px-2.5 py-1.5 text-caption font-medium text-secondary hover:bg-hover hover:text-ink">撤销</button>
                      )}
                    </div>
                  );
                })}
                {!loading && shareLinks.length === 0 && <div className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-label text-muted">还没有分享链接。</div>}
              </div>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
