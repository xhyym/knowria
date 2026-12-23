import { AnimatePresence, motion } from 'framer-motion';
import { Check, ClipboardPaste, Loader2, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { DRAWER_RIGHT_VARIANTS, MODAL_BACKDROP_VARIANTS } from '../../lib/motion';
import type { McpServerRecord } from '../../types/workspace';
import { AdminModuleIcon } from '../icons/AdminIcons';
import {
  parsePastedMcpConfig,
  toCreateMcpServerRequest,
  type ParsedImportedMcpServer,
} from './mcp-config-importer';
import { DOMAIN_MAP } from './mcp-connector-catalog';

interface McpImportDrawerProps {
  open: boolean;
  onClose: () => void;
  onEditSingle: (parsed: ParsedImportedMcpServer) => void;
  onImported: (created: McpServerRecord[]) => void;
  onNotify?: (message: string) => void;
}

const EXAMPLE_SNIPPETS: Array<{ label: string; text: string }> = [
  {
    label: 'JSON 配置示例',
    text: JSON.stringify(
      {
        mcpServers: {
          tavily: {
            command: 'npx',
            args: ['-y', 'tavily-mcp@latest'],
            env: { TAVILY_API_KEY: 'tvly-你的密钥' },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    label: '命令示例',
    text: 'npx -y @playwright/mcp@latest',
  },
  {
    label: '远程地址示例',
    text: 'https://mcp.exa.ai/mcp',
  },
];

export function McpImportDrawer({
  open,
  onClose,
  onEditSingle,
  onImported,
  onNotify,
}: McpImportDrawerProps) {
  const [rawText, setRawText] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const parseState = useMemo(() => {
    if (!rawText.trim()) return { items: [] as ParsedImportedMcpServer[], error: null as string | null };
    try {
      const items = parsePastedMcpConfig(rawText);
      if (items.length === 0) {
        return { items: [], error: '未识别到有效的 MCP 地址或启动命令，请检查格式' };
      }
      return { items, error: null };
    } catch (err) {
      return { items: [], error: err instanceof Error ? err.message : '解析失败' };
    }
  }, [rawText]);

  const handleBatchImport = async () => {
    if (parseState.items.length === 0) return;
    setSubmitError(null);
    setIsImporting(true);
    try {
      const created: McpServerRecord[] = [];
      for (const item of parseState.items) {
        const record = await api.createMcpServer(toCreateMcpServerRequest(item));
        created.push(record);
      }
      onImported(created);
      onNotify?.(`成功导入 ${created.length} 个 MCP 扩展`);
      setRawText('');
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '导入失败，请检查配置');
    } finally {
      setIsImporting(false);
    }
  };

  if (typeof window === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="mcp-import-backdrop"
          variants={MODAL_BACKDROP_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="fixed inset-0 z-[90] flex justify-end bg-black/30 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.aside
            variants={DRAWER_RIGHT_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            role="dialog"
            aria-modal="true"
            aria-label="粘贴 JSON 或命令导入 MCP"
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-[500px] flex-col border-l border-line bg-canvas shadow-2xl"
          >
            <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas text-ink">
                  <ClipboardPaste size={17} strokeWidth={1.8} />
                </div>
                <div>
                  <h2 className="text-body-lg font-semibold text-ink">粘贴 JSON / 命令一键导入</h2>
                  <p className="mt-0.5 text-caption text-muted">
                    直接粘贴 Cursor / Claude 配置 JSON、npx/uvx 命令或远程 MCP 地址
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭导入抽屉"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"
              >
                <X size={16} />
              </button>
            </header>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-micro text-muted">快速填入示例：</span>
                {EXAMPLE_SNIPPETS.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      setRawText(ex.text);
                      setSubmitError(null);
                    }}
                    className="rounded-md border border-line bg-surface px-2 py-0.5 text-micro text-secondary transition-colors hover:border-line-strong hover:text-ink"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={9}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setSubmitError(null);
                }}
                placeholder={`支持粘贴以下任意格式（可一次批量粘贴多个 mcpServers）：\n\n1) { "mcpServers": { "name": { "command": "npx", "args": ["-y", "..."] } } }\n2) TAVILY_API_KEY=xxx npx -y tavily-mcp@latest\n3) https://mcp.example.com/mcp`}
                className="w-full rounded-xl border border-line bg-surface p-3.5 font-mono text-caption leading-5 text-ink outline-none placeholder:text-muted focus:border-brand"
              />

              {(parseState.error || submitError) && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 px-3.5 py-2.5 text-caption text-rose-700 dark:text-rose-300">
                  {submitError || parseState.error}
                </div>
              )}

              {parseState.items.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-caption font-medium text-emerald-700 dark:text-emerald-300">
                    <Check size={13.5} strokeWidth={2.2} />
                    <span>已识别 {parseState.items.length} 个 MCP 服务</span>
                  </div>
                  <div className="space-y-2">
                    {parseState.items.map((item, idx) => {
                      const envCount = Object.keys(item.env).length;
                      const headerCount = Object.keys(item.headers).length;
                      return (
                        <div
                          key={`${item.name}-${idx}`}
                          className="rounded-xl border border-line bg-surface p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <AdminModuleIcon kind={DOMAIN_MAP[item.category].iconKind} size={30} />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-label font-semibold text-ink">{item.name}</span>
                                  <span className="rounded bg-active px-1.5 py-0.5 text-micro text-secondary">
                                    {DOMAIN_MAP[item.category].label}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate font-mono text-micro text-muted">
                                  {item.transport === 'http'
                                    ? item.endpointUrl
                                    : `${item.command} ${item.args.join(' ')}`}
                                </div>
                              </div>
                            </div>
                            <span
                              className={cn(
                                'shrink-0 rounded-md px-1.5 py-0.5 text-micro font-medium',
                                item.authType === 'oauth'
                                  ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                                  : item.authType === 'none'
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-hover text-secondary',
                              )}
                            >
                              {item.authType === 'oauth' ? '账号登录' : item.authType === 'none' ? '免密直连' : '密钥接入'}
                            </span>
                          </div>
                          {(envCount > 0 || headerCount > 0) && (
                            <div className="mt-2 flex flex-wrap gap-1.5 border-t border-line/60 pt-2 text-micro text-muted">
                              {Object.keys(item.env).map((key) => (
                                <span key={key} className="rounded bg-canvas px-1.5 py-0.5 font-mono">
                                  ENV: {key}
                                </span>
                              ))}
                              {Object.keys(item.headers).map((key) => (
                                <span key={key} className="rounded bg-canvas px-1.5 py-0.5 font-mono">
                                  Header: {key}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>

            <footer className="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3.5">
              <button
                type="button"
                onClick={onClose}
                className="h-9 rounded-lg border border-line bg-canvas px-3.5 text-label text-secondary hover:text-ink"
              >
                取消
              </button>
              {parseState.items.length === 1 && (
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => {
                    onEditSingle(parseState.items[0]!);
                    setRawText('');
                    onClose();
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-canvas px-3.5 text-label font-medium text-ink hover:bg-hover disabled:opacity-50"
                >
                  <Sparkles size={13.5} />
                  <span>填入并微调</span>
                </button>
              )}
              <button
                type="button"
                disabled={isImporting || parseState.items.length === 0}
                onClick={() => void handleBatchImport()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {isImporting && <Loader2 size={13.5} className="animate-spin" />}
                <span>
                  {parseState.items.length > 1
                    ? `一键导入全部 ${parseState.items.length} 个`
                    : '确认导入'}
                </span>
              </button>
            </footer>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>,
    window.document.body,
  );
}
