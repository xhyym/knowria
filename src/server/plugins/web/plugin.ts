import { parseContent } from '../../parsers/registry.ts';
import type { HarnessToolRegistration } from '../../harness/tools.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, type RequestContext } from '../../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { enqueueDocumentImport } from '../../application/task-service.ts';
import type { KnowriaPluginDefinition } from '../types.ts';

export function createWebReaderPlugin(): KnowriaPluginDefinition {
  const readUrlTool: HarnessToolRegistration = {
    definition: {
      name: 'web_read_url',
      description: '抓取并解析一个公开网页文章链接的正文内容（自动过滤导航、广告和脚本，带 SSRF 内网防护），返回标题与正文文本供 AI 总结或回答。超长正文自动截断返回前 20,000 字。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '要阅读的公开网页 URL（http:// 或 https://）' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const url = String(input.url || '').trim();
      if (!/^https?:\/\//iu.test(url) || url.length > 2048) throw new Error('请输入有效的 HTTP/HTTPS 网页地址');
      const parsed = await parseContent(url, 'text/uri-list', undefined, { signal: context.signal });
      const content = parsed.content.slice(0, 20_000);
      return {
        content: JSON.stringify({
          title: parsed.title || url,
          sourceUrl: url,
          charLength: parsed.content.length,
          truncated: parsed.content.length > 20_000,
          content,
        }),
        summary: `已抓取网页《${(parsed.title || url).slice(0, 40)}》`,
      };
    },
  };

  const clipToKbTool: HarnessToolRegistration = {
    definition: {
      name: 'web_save_to_kb',
      description: '把一个公开网页链接保存到指定知识库（后台自动抓取正文、切片并建立全文/语义索引），方便以后在知识库问答中检索引用。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '公开网页 URL' },
          knowledgeBaseId: { type: 'string', description: '目标知识库 ID（可先用 list_knowledge_bases 查询）' },
          title: { type: 'string', description: '可选：自定义资料标题' },
        },
        required: ['url', 'knowledgeBaseId'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const url = String(input.url || '').trim();
      const kbId = String(input.knowledgeBaseId || '').trim();
      if (!/^https?:\/\//iu.test(url) || url.length > 2048) throw new Error('请输入有效的 HTTP/HTTPS 网页地址');
      const reqCtx: RequestContext = { userId: context.userId, workspaceId: context.workspaceId, role: context.role, isInstanceAdmin: Boolean(context.isInstanceAdmin) };
      await assertKnowledgeBaseAccess(reqCtx, kbId, 'write');
      const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 200) : url.slice(0, 80);
      const task = await enqueueDocumentImport({
        knowledgeBaseId: kbId,
        title,
        url,
        sourceType: 'url',
        mimeType: 'text/uri-list',
      }, reqCtx);
      return {
        content: JSON.stringify({ taskId: task.id, status: 'queued', message: '网页剪藏任务已提交，正在后台抓取并索引到知识库。' }),
        summary: `已提交网页剪藏入库任务`,
      };
    },
  };

  return {
    manifest: {
      id: 'web-reader',
      name: '网页阅读',
      tagline: '读取网页正文总结，一键剪藏进知识库',
      description: '你丢一个网页链接过来，AI 能直接抓取正文阅读、提炼重点（无需手动复制粘贴）；也可以一句话让它把网页保存进指定知识库长期检索。',
      icon: 'globe',
      version: '1.0.0',
      builtin: true,
      toolNames: [readUrlTool.definition.name, clipToKbTool.definition.name],
    },
    tools: [readUrlTool, clipToKbTool],
    getPromptHints() {
      return '【网页阅读插件】用户发来文章链接要求阅读/总结时用 web_read_url；用户明确要求把网页存进知识库时用 web_save_to_kb（存入后任务后台执行，告知用户稍后可在知识库检索）。';
    },
  };
}
