import { ArrowUpRight, BookOpen, ChevronDown, Loader2, LockKeyhole, Send, Sparkles } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';
import type { SharedKnowledgeAnswer, SharedKnowledgeBaseInfo } from '../../types/workspace';

interface SharedKnowledgeViewProps {
  token: string;
}

/** 持有分享链接的访客只能查看知识库说明并进行只读问答。 */
export function SharedKnowledgeView({ token }: SharedKnowledgeViewProps) {
  const [knowledgeBase, setKnowledgeBase] = useState<SharedKnowledgeBaseInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<SharedKnowledgeAnswer | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const result = await api.readSharedKnowledgeBase(token);
        if (!cancelled) setKnowledgeBase(result);
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : '分享链接无效或已过期');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [token]);

  const handleAsk = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const normalizedQuestion = question.trim();
    if (!normalizedQuestion || isAsking) return;
    const controller = new AbortController();
    setIsAsking(true);
    setError(null);
    setAnswer(null);
    try {
      const result = await api.answerSharedKnowledgeQuestion(token, normalizedQuestion, controller.signal);
      setAnswer(result);
    } catch (askError) {
      setError(askError instanceof Error ? askError.message : '提问失败，请稍后重试');
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <main className="min-h-screen bg-canvas px-4 py-8 text-ink sm:px-6 sm:py-12">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[760px] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-surface"><BookOpen size={16} /></span>
            <span className="text-body font-semibold tracking-tight">Knowria</span>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-caption text-secondary">
            <LockKeyhole size={11.5} />只读分享
          </span>
        </header>

        <section className="mx-auto flex w-full flex-1 flex-col justify-center py-8 sm:py-12">
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-body-sm text-muted"><Loader2 size={15} className="animate-spin" />正在打开知识库分享…</div>
          ) : knowledgeBase ? (
            <>
              <div className="mb-7 text-center sm:mb-9">
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-surface text-secondary"><Sparkles size={18} /></span>
                <h1 className="mt-4 text-heading-md font-semibold tracking-tight text-ink">{knowledgeBase.name}</h1>
                {knowledgeBase.description && <p className="mx-auto mt-2 max-w-[560px] text-body-sm leading-6 text-secondary">{knowledgeBase.description}</p>}
                <p className="mt-3 text-caption text-muted">基于知识库资料回答，回答会附带可查看的引用片段。</p>
              </div>

              <div className="rounded-2xl border border-line bg-surface p-3 shadow-card sm:p-4">
                <form onSubmit={event => void handleAsk(event)} className="flex flex-col gap-3">
                  <label htmlFor="shared-knowledge-question" className="sr-only">向知识库提问</label>
                  <textarea
                    id="shared-knowledge-question"
                    value={question}
                    onChange={event => setQuestion(event.target.value)}
                    maxLength={4000}
                    rows={3}
                    disabled={isAsking}
                    placeholder="你想了解什么？"
                    className="max-h-40 min-h-24 resize-y bg-transparent px-1.5 py-1 text-body leading-6 text-ink outline-none placeholder:text-muted disabled:opacity-60"
                  />
                  <div className="flex items-center justify-between border-t border-line pt-3">
                    <span className="text-caption text-muted">分享者可随时撤销此链接</span>
                    <button
                      type="submit"
                      disabled={!question.trim() || isAsking}
                      className="inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {isAsking ? <Loader2 size={14} className="animate-spin" /> : <Send size={13.5} />}
                      {isAsking ? '正在回答…' : '提问'}
                    </button>
                  </div>
                </form>
              </div>

              {error && <div role="alert" className="mt-4 rounded-xl border border-line-strong bg-surface px-4 py-3 text-body-sm text-secondary">{error}</div>}

              {answer && (
                <article className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-5">
                  <div className="mb-3 flex items-center gap-2 text-caption font-medium text-secondary"><Sparkles size={13} />知识库回答</div>
                  <div className="text-body-sm leading-7 text-ink"><MarkdownRenderer content={answer.answer} /></div>
                  {answer.citations.length > 0 && (
                    <details className="mt-5 border-t border-line pt-3">
                      <summary className="flex cursor-pointer list-none items-center justify-between text-label font-medium text-secondary">
                        <span>查看引用来源（{answer.citations.length}）</span>
                        <ChevronDown size={14} />
                      </summary>
                      <div className="mt-3 space-y-2.5">
                        {answer.citations.map(citation => (
                          <section key={`${citation.index}-${citation.documentTitle}`} className="rounded-xl border border-line bg-canvas px-3.5 py-3">
                            <h2 className="flex items-center gap-2 text-label font-medium text-ink">
                              <span className="flex h-5 w-5 items-center justify-center rounded-md bg-subtle text-caption">{citation.index}</span>
                              <span className="min-w-0 flex-1 truncate">{citation.documentTitle}</span>
                              <ArrowUpRight size={12} className="shrink-0 text-muted" />
                            </h2>
                            <p className="mt-2 whitespace-pre-wrap break-words text-label leading-6 text-secondary">{citation.content}</p>
                          </section>
                        ))}
                      </div>
                    </details>
                  )}
                </article>
              )}
            </>
          ) : (
            <div className="mx-auto max-w-[460px] rounded-2xl border border-line bg-surface px-5 py-6 text-center">
              <LockKeyhole size={19} className="mx-auto text-muted" />
              <h1 className="mt-3 text-body-lg font-semibold text-ink">链接不可用</h1>
              <p className="mt-1.5 text-body-sm leading-6 text-muted">{error || '此分享链接无效、已撤销或已过期。'}</p>
            </div>
          )}
        </section>

        <footer className="border-t border-line pt-4 text-center text-caption text-muted">Knowria · 只读知识分享</footer>
      </div>
    </main>
  );
}
