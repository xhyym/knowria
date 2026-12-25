import { Check, Copy } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import type { CitationItem } from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';

interface MarkdownRendererProps {
  content: string;
  citations?: CitationItem[];
  isStreaming?: boolean;
  onCitationClick?: (index: number) => void;
}

function InlineCitationBadge({
  citation,
  onClick,
}: {
  citation: CitationItem;
  onClick: (index: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const scorePct = Math.round(Math.max(0, Math.min(100, citation.score * 100)));

  return (
    <span
      className="relative mx-0.5 inline-block align-baseline"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={() => onClick(citation.index)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        aria-label={`查看引用来源 [${citation.index}] ${citation.documentTitle}`}
        className="inline-flex h-[18px] min-w-[18px] -translate-y-[1px] cursor-pointer items-center justify-center rounded-md bg-brand-soft px-1 text-caption font-semibold text-brand-fg transition-colors hover:bg-brand hover:text-white"
      >
        {citation.index}
      </button>

      {hovered && (
        <span
          role="tooltip"
          className="popover-shadow pointer-events-none absolute bottom-full left-1/2 z-40 mb-2 block w-[290px] -translate-x-1/2 rounded-2xl border border-line bg-elevated p-3 text-left"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <FileTypeIcon title={citation.documentTitle} size={18} />
              <span className="truncate text-body-sm font-medium text-ink">
                {citation.documentTitle}
              </span>
            </span>
            <span className="shrink-0 rounded-md bg-brand-soft px-1.5 py-0.5 text-micro font-medium tabular-nums text-brand-fg">
              {scorePct}%
            </span>
          </span>
          <span className="mt-2 line-clamp-3 block text-label leading-relaxed font-normal text-secondary">
            {citation.content}
          </span>
          {citation.knowledgeBaseName && (
            <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5 text-micro font-medium text-secondary">
              来源库：{citation.knowledgeBaseName}
            </span>
          )}
          <span className="mt-2 flex items-center justify-between border-t border-line/80 pt-1.5 text-caption text-muted">
            <span>片段 #{citation.chunkIndex + 1}</span>
            <span className="text-brand-fg">点击展开完整原文 →</span>
          </span>
        </span>
      )}
    </span>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-2xl border border-line bg-subtle/80">
      <div className="flex items-center justify-between border-b border-line px-4 py-2 text-label text-muted">
        <span className="font-mono lowercase">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-label text-secondary transition-colors hover:bg-hover hover:text-ink"
        >
          {copied ? (
            <>
              <Check size={12.5} className="text-status" />
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy size={12.5} />
              <span>复制代码</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-body-sm leading-6 text-ink/95">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(
  text: string,
  citationMap: Map<number, CitationItem>,
  onCitationClick?: (index: number) => void,
): ReactNode[] {
  const tokenRegex =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\[(\d{1,2})\])/g;
  const result: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    keyCounter += 1;

    if (token.startsWith('`') && token.endsWith('`')) {
      result.push(
        <code key={`code-${keyCounter}`} className="inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      result.push(
        <strong key={`b-${keyCounter}`} className="font-semibold text-ink">
          {renderInline(token.slice(2, -2), citationMap, onCitationClick)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      result.push(
        <em key={`i-${keyCounter}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      result.push(
        <del key={`s-${keyCounter}`} className="text-muted line-through">
          {token.slice(2, -2)}
        </del>,
      );
    } else if (match[2] && match[3]) {
      result.push(
        <a
          key={`a-${keyCounter}`}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
        >
          {match[2]}
        </a>,
      );
    } else if (match[4]) {
      const idx = Number(match[4]);
      const citation = citationMap.get(idx);
      if (citation && onCitationClick) {
        result.push(
          <InlineCitationBadge
            key={`cit-${keyCounter}`}
            citation={citation}
            onClick={onCitationClick}
          />,
        );
      } else {
        result.push(token);
      }
    } else {
      result.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    result.push(text.slice(lastIndex));
  }

  return result;
}

type BlockNode =
  | { type: 'code'; language: string; code: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'paragraph'; lines: string[] };

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function parseBlocks(markdown: string): BlockNode[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const language = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1]!.length,
        text: headingMatch[2]!,
      });
      i += 1;
      continue;
    }

    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1] ?? '')
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        (lines[i] ?? '').includes('|') &&
        (lines[i] ?? '').trim()
      ) {
        rows.push(splitTableRow(lines[i] ?? ''));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !(lines[i] ?? '').trim().startsWith('```') &&
      !/^(#{1,4})\s+/.test((lines[i] ?? '').trim()) &&
      !(lines[i] ?? '').trim().startsWith('>') &&
      !/^\s*[-*+]\s+/.test(lines[i] ?? '') &&
      !/^\s*\d+\.\s+/.test(lines[i] ?? '') &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test((lines[i] ?? '').trim())
    ) {
      paragraphLines.push(lines[i] ?? '');
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paragraphLines });
  }

  return blocks;
}

export function MarkdownRenderer({
  content,
  citations,
  isStreaming = false,
  onCitationClick,
}: MarkdownRendererProps) {
  const citationMap = new Map<number, CitationItem>(
    (citations ?? []).map((item) => [item.index, item]),
  );
  const blocks = parseBlocks(content);

  return (
    <div className="knowria-prose">
      {blocks.map((block, index) => {
        const isLastBlock = index === blocks.length - 1;
        const cursor =
          isStreaming && isLastBlock ? (
            <span className="ml-0.5 inline-block h-[16px] w-[2px] animate-pulse rounded-full bg-brand align-middle" />
          ) : null;

        if (block.type === 'code') {
          return (
            <CodeBlock
              key={`code-${index}`}
              language={block.language}
              code={block.code}
            />
          );
        }

        if (block.type === 'hr') return <hr key={`hr-${index}`} />;

        if (block.type === 'heading') {
          const children = renderInline(block.text, citationMap, onCitationClick);
          if (block.level === 1) return <h1 key={`h-${index}`}>{children}{cursor}</h1>;
          if (block.level === 2) return <h2 key={`h-${index}`}>{children}{cursor}</h2>;
          if (block.level === 3) return <h3 key={`h-${index}`}>{children}{cursor}</h3>;
          return <h4 key={`h-${index}`}>{children}{cursor}</h4>;
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote key={`bq-${index}`}>
              {block.lines.map((line, idx) => (
                <p key={idx}>
                  {renderInline(line, citationMap, onCitationClick)}
                  {idx === block.lines.length - 1 ? cursor : null}
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.type === 'ul') {
          return (
            <ul key={`ul-${index}`}>
              {block.items.map((item, idx) => (
                <li key={idx}>
                  {renderInline(item, citationMap, onCitationClick)}
                  {idx === block.items.length - 1 ? cursor : null}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'ol') {
          return (
            <ol key={`ol-${index}`}>
              {block.items.map((item, idx) => (
                <li key={idx}>
                  {renderInline(item, citationMap, onCitationClick)}
                  {idx === block.items.length - 1 ? cursor : null}
                </li>
              ))}
            </ol>
          );
        }

        if (block.type === 'table') {
          return (
            <div key={`tbl-${index}`} className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    {block.headers.map((header, idx) => (
                      <th key={idx}>
                        {renderInline(header, citationMap, onCitationClick)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIdx) => (
                    <tr key={rowIdx}>
                      {row.map((cell, cellIdx) => (
                        <td key={cellIdx}>
                          {renderInline(cell, citationMap, onCitationClick)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        return (
          <p key={`p-${index}`}>
            {block.lines.map((line, idx) => (
              <Fragment key={idx}>
                {idx > 0 && <br />}
                {renderInline(line, citationMap, onCitationClick)}
              </Fragment>
            ))}
            {cursor}
          </p>
        );
      })}
    </div>
  );
}
