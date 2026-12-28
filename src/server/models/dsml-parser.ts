import { randomUUID } from 'node:crypto';
import type { ModelToolCall } from './types.ts';

const DSML_OPEN = '<｜DSML｜';
const DSML_ASCII_OPEN = '<|DSML|';
const TOOL_CALL_OPEN = '<tool_call>';
const PARTIAL_TAG_MARKERS = ['<｜', '<|', '<t', '<to', '<too', '<tool', '<tool_', '<tool_c', '<tool_ca', '<tool_cal', '<tool_call'];

/** 安全解码 XML 实体 */
function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** 从一段完整的 DSML 文本块中解析所有 invoke 调用 */
export function parseDsmlToolCalls(block: string): ModelToolCall[] {
  const normalized = block.replace(/<\|DSML\|/g, '<｜DSML｜').replace(/<\s*\/\s*｜DSML｜\s*([^>]+)>/g, '</｜DSML｜ $1>');
  const out: ModelToolCall[] = [];
  const invokeRe = /<｜DSML｜\s*invoke\b([^>]*)>([\s\S]*?)(?:<\/｜DSML｜\s*invoke\s*>|$)/g;
  let m: RegExpExecArray | null;
  while ((m = invokeRe.exec(normalized)) !== null) {
    const attrsRaw = m[1] || '';
    const body = m[2] || '';
    const nameMatch = /name\s*=\s*"([^"]+)"|name\s*=\s*'([^']+)'/u.exec(attrsRaw);
    const name = (nameMatch?.[1] || nameMatch?.[2] || '').trim();
    if (!name) continue;
    const args: Record<string, unknown> = {};
    const paramRe = /<｜DSML｜\s*parameter\b([^>]*)>([\s\S]*?)(?:<\/｜DSML｜\s*parameter\s*>|$)/g;
    let pm: RegExpExecArray | null;
    while ((pm = paramRe.exec(body)) !== null) {
      const pAttrs = pm[1] || '';
      let pVal = (pm[2] || '').replace(/\r?\n$/u, '');
      const pName = /name\s*=\s*"([^"]+)"|name\s*=\s*'([^']+)'/u.exec(pAttrs);
      const key = (pName?.[1] || pName?.[2] || '').trim();
      if (!key) continue;
      const strFlag = /string\s*=\s*"true"/iu.test(pAttrs) || /string\s*=\s*'true'/iu.test(pAttrs);
      pVal = decodeXmlEntities(pVal);
      if (strFlag) {
        args[key] = pVal;
      } else {
        const trimmed = pVal.trim();
        if (trimmed === '') { args[key] = ''; continue; }
        try { args[key] = JSON.parse(trimmed); } catch { args[key] = pVal; }
      }
    }
    // 兼容纯 JSON body 形式（少数模型在 invoke 内直接写 JSON 对象）
    if (Object.keys(args).length === 0) {
      const trimmed = decodeXmlEntities(body.trim());
      if (trimmed.startsWith('{')) {
        try { Object.assign(args, JSON.parse(trimmed)); } catch { /* ignore */ }
      }
    }
    out.push({
      id: `dsml-${randomUUID().replace(/-/gu, '').slice(0, 20)}`,
      name,
      arguments: JSON.stringify(args),
    });
  }
  return out;
}

export function parseJsonToolCallsBlock(body: string): ModelToolCall[] {
  const trimmed = decodeXmlEntities(body).trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const out: ModelToolCall[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const name = typeof (item as Record<string, unknown>).name === 'string'
        ? String((item as Record<string, unknown>).name)
        : (typeof ((item as Record<string, unknown>).function as Record<string, unknown>)?.name === 'string'
          ? String(((item as Record<string, unknown>).function as Record<string, unknown>).name) : '');
      const rawArgs = (item as Record<string, unknown>).arguments ?? ((item as Record<string, unknown>).function as Record<string, unknown>)?.arguments ?? (item as Record<string, unknown>).parameters ?? {};
      if (!name) continue;
      out.push({
        id: `tc-${randomUUID().replace(/-/gu, '').slice(0, 20)}`,
        name,
        arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 流式文本工具标记过滤器：
 * - 实时截获 <｜DSML｜ ... > 与 <tool_call> 标签块，不把它们裸露到用户正文里；
 * - parseEnabled=true 时把完整块转成 ModelToolCall 输出；parseEnabled=false（如工具预算耗尽/无工具模式）时直接吞掉标签块不执行。
 */
export class InlineToolMarkupFilter {
  private buffer = '';
  private mode: 'text' | 'dsml' | 'tool_call' = 'text';
  readonly allowParsing: boolean;

  constructor(allowParsing: boolean) {
    this.allowParsing = allowParsing;
  }

  push(text: string, flush = false): Array<{ type: 'text'; text: string } | { type: 'tool_call'; toolCall: ModelToolCall }> {
    this.buffer += text;
    const out: Array<{ type: 'text'; text: string } | { type: 'tool_call'; toolCall: ModelToolCall }> = [];

    let guard = 0;
    while (guard++ < 200) {
      if (this.mode === 'text') {
        // 查找 DSML 或 <tool_call> 起始位置（全角/半角管道都认）
        const dsmlIdx1 = this.buffer.indexOf(DSML_OPEN);
        const dsmlIdx2 = this.buffer.indexOf(DSML_ASCII_OPEN);
        const tcIdx = this.buffer.indexOf(TOOL_CALL_OPEN);
        const candidates = [dsmlIdx1, dsmlIdx2].filter(i => i >= 0);
        const dsmlIdx = candidates.length ? Math.min(...candidates) : -1;

        let nextIdx = -1;
        let nextMode: 'dsml' | 'tool_call' | null = null;
        if (dsmlIdx >= 0 && (tcIdx < 0 || dsmlIdx < tcIdx)) { nextIdx = dsmlIdx; nextMode = 'dsml'; }
        else if (tcIdx >= 0) { nextIdx = tcIdx; nextMode = 'tool_call'; }

        if (nextIdx >= 0) {
          if (nextIdx > 0) out.push({ type: 'text', text: this.buffer.slice(0, nextIdx) });
          this.buffer = this.buffer.slice(nextIdx);
          this.mode = nextMode!;
          continue;
        }

        // 没有完整标签，但尾部可能是标签前缀（如 "<｜D" 或 "<tool_c"），先留住尾巴
        let holdFrom = -1;
        if (!flush) {
          const lastLt = this.buffer.lastIndexOf('<');
          if (lastLt >= 0 && this.buffer.length - lastLt <= 12) {
            const tail = this.buffer.slice(lastLt);
            const markers = [...PARTIAL_TAG_MARKERS, DSML_OPEN.slice(0, tail.length), DSML_ASCII_OPEN.slice(0, tail.length)];
            if (DSML_OPEN.startsWith(tail) || DSML_ASCII_OPEN.startsWith(tail) || TOOL_CALL_OPEN.startsWith(tail) || markers.some(m => m.startsWith(tail) || tail.startsWith(m))) {
              holdFrom = lastLt;
            }
          }
        }
        const emitLen = holdFrom >= 0 ? holdFrom : this.buffer.length;
        if (emitLen > 0) out.push({ type: 'text', text: this.buffer.slice(0, emitLen) });
        this.buffer = this.buffer.slice(emitLen);
        break;
      }

      if (this.mode === 'dsml') {
        // 结束标记可能是 </｜DSML｜ calls>、</|DSML| calls> 或 </｜DSML｜calls>；
        // 若模型没写外层 calls 包裹直接写 invoke，则在最后一个 </invoke> 且后面不紧跟新 invoke 时结束
        const endRe = /<\s*\/\s*[｜|]\s*DSML\s*[｜|]\s*calls\s*>/iu;
        const em = endRe.exec(this.buffer);
        if (em && em.index !== undefined) {
          const block = this.buffer.slice(0, em.index + em[0].length);
          this.buffer = this.buffer.slice(em.index + em[0].length);
          if (this.allowParsing) {
            for (const tc of parseDsmlToolCalls(block)) out.push({ type: 'tool_call', toolCall: tc });
          }
          this.mode = 'text';
          continue;
        }
        const firstOpenGt = this.buffer.indexOf('>');
        const hasOuterCalls = firstOpenGt >= 0 && /calls/i.test(this.buffer.slice(0, firstOpenGt));
        if (!hasOuterCalls && firstOpenGt >= 0) {
          const invEndRe = /<\s*\/\s*[｜|]\s*DSML\s*[｜|]\s*invoke\s*>/giu;
          let lastInvEnd = -1, lastLen = 0, im: RegExpExecArray | null;
          while ((im = invEndRe.exec(this.buffer)) !== null) { lastInvEnd = im.index; lastLen = im[0].length; }
          if (lastInvEnd >= 0) {
            const after = this.buffer.slice(lastInvEnd + lastLen).trimStart();
            if (after === '' || (!after.startsWith('<｜DSML｜') && !after.startsWith('<|DSML|'))) {
              const block = this.buffer.slice(0, lastInvEnd + lastLen);
              this.buffer = this.buffer.slice(lastInvEnd + lastLen);
              this.mode = 'text';
              if (this.allowParsing) for (const tc of parseDsmlToolCalls(block)) out.push({ type: 'tool_call', toolCall: tc });
              continue;
            }
          }
        }
        // 部分模型只写 invoke 不写外层 calls 闭合，兼容遇到 </invoke> 后没有其他 invoke 的情况（由 flush 或后续判断）
        if (flush) {
          const block = this.buffer;
          this.buffer = '';
          this.mode = 'text';
          if (this.allowParsing) {
            for (const tc of parseDsmlToolCalls(block)) out.push({ type: 'tool_call', toolCall: tc });
          }
          break;
        }
        break;
      }

      // mode === 'tool_call'
      const closeIdx = this.buffer.indexOf('</tool_call>');
      if (closeIdx >= 0) {
        const body = this.buffer.slice(TOOL_CALL_OPEN.length, closeIdx);
        this.buffer = this.buffer.slice(closeIdx + '</tool_call>'.length);
        if (this.allowParsing) {
          for (const tc of parseJsonToolCallsBlock(body)) out.push({ type: 'tool_call', toolCall: tc });
        }
        this.mode = 'text';
        continue;
      }
      if (flush) {
        this.buffer = '';
        this.mode = 'text';
      }
      break;
    }

    // 防止极端情况下 buffer 无限增长：超长未闭合时只保留尾部待匹配部分（并丢弃畸形标签内容，不泄露 XML）
    if (this.mode !== 'text' && this.buffer.length > 200_000) {
      if (flush) this.buffer = '';
    }
    return out;
  }
}
