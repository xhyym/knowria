import type { ModelEndpointCapability } from './contracts.ts';

export type ModelPresetCategory = 'china' | 'global' | 'embedding' | 'local';

export interface ModelProviderPreset {
  id: string;
  /** 展示名称（中文为主，括号内放英文原名） */
  name: string;
  /** 预填的 Base URL（标准 OpenAI 兼容前缀） */
  baseUrl: string;
  /** 厂商官方说明/定位（一句话） */
  desc: string;
  /** 分类：国内主流 / 国际主流 / 向量与重排专用 / 本地推理 */
  category: ModelPresetCategory;
  /** 官方申请 Key 页面 */
  keyUrl: string;
  /** 该端点真实支持的能力（严格按 OpenAI 兼容接口判断，不虚标 rerank） */
  capabilities: ModelEndpointCapability[];
  /** 推荐模型列表：拉取 /models 失败或未覆盖时的兜底，拉取成功时合并 */
  recommendedModels: string[];
  /** 拉取模型成功后，优先把这些推荐项排到最前 */
  preferredOrder: string[];
  /** 品牌主题色（用于首字母/字标徽标的背景与文字） */
  brandColor: string;
  brandBg: string;
  brandBgDark: string;
  /** 接入提示（例如火山方舟需要推理接入点 ep-xxx） */
  hint?: string;
  /** 默认 API Key 占位提示 */
  keyPlaceholder: string;
}

export const MODEL_PRESET_CATEGORY_LABELS: Record<ModelPresetCategory, string> = {
  china: '国内主流模型服务',
  global: '国际主流与聚合平台',
  embedding: '向量与重排专用服务',
  local: '本地推理引擎（离线免密）',
};

const CHAT_CAPS: ModelEndpointCapability[] = ['chat', 'model-list'];
const CHAT_EMBED_CAPS: ModelEndpointCapability[] = ['chat', 'model-list', 'embedding'];
const FULL_CAPS: ModelEndpointCapability[] = ['chat', 'model-list', 'embedding', 'reranker', 'image-understanding', 'audio-transcription', 'audio-speech'];

export const BUILT_IN_MODEL_PRESETS: ModelProviderPreset[] = [
  /* ---------------- 国内主流 ---------------- */
  {
    id: 'deepseek',
    name: 'DeepSeek（深度求索）',
    baseUrl: 'https://api.deepseek.com/v1',
    desc: '高性价比推理与代码模型',
    category: 'china',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    capabilities: CHAT_CAPS,
    recommendedModels: ['deepseek-chat', 'deepseek-reasoner'],
    preferredOrder: ['deepseek-chat', 'deepseek-reasoner'],
    brandColor: '#4d6bfe',
    brandBg: '#edf1ff',
    brandBgDark: '#1a264c',
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'siliconflow',
    name: '硅基流动（SiliconFlow）',
    baseUrl: 'https://api.siliconflow.cn/v1',
    desc: '对话、向量、重排、语音一站配齐',
    category: 'china',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    capabilities: FULL_CAPS,
    recommendedModels: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct', 'BAAI/bge-m3', 'BAAI/bge-reranker-v2-m3'],
    preferredOrder: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct', 'BAAI/bge-m3', 'BAAI/bge-reranker-v2-m3'],
    brandColor: '#6e29f6',
    brandBg: '#f4eeff',
    brandBgDark: '#281b4a',
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'dashscope',
    name: '通义千问（阿里云百炼）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    desc: 'Qwen 全系列对话、多模态与向量模型',
    category: 'china',
    keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
    capabilities: ['chat', 'model-list', 'embedding', 'image-understanding', 'audio-transcription', 'audio-speech'],
    recommendedModels: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'text-embedding-v3'],
    preferredOrder: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'text-embedding-v3'],
    brandColor: '#615ced',
    brandBg: '#f0eeff',
    brandBgDark: '#231f47',
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'moonshot',
    name: 'Kimi（Moonshot AI）',
    baseUrl: 'https://api.moonshot.cn/v1',
    desc: '超长上下文阅读与文件理解见长',
    category: 'china',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    capabilities: ['chat', 'model-list', 'image-understanding'],
    recommendedModels: ['moonshot-v1-auto', 'moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-k2-0711-preview'],
    preferredOrder: ['moonshot-v1-auto', 'kimi-k2-0711-preview'],
    brandColor: '#161616',
    brandBg: '#f2f2f3',
    brandBgDark: '#26262b',
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    desc: 'GLM 对话、视觉理解与 Embedding-3 向量',
    category: 'china',
    keyUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    capabilities: ['chat', 'model-list', 'embedding', 'image-understanding'],
    recommendedModels: ['glm-4-flash', 'glm-4-plus', 'glm-4-air', 'embedding-3'],
    preferredOrder: ['glm-4-flash', 'glm-4-plus'],
    brandColor: '#2b5cff',
    brandBg: '#eef3ff',
    brandBgDark: '#19254a',
    keyPlaceholder: 'API Key（格式：id.secret）',
  },
  {
    id: 'volcengine',
    name: '豆包 / 火山方舟',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    desc: '字节跳动豆包大模型与火山方舟推理接入点',
    category: 'china',
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['doubao-1-5-pro-32k-250115', 'doubao-1-5-lite-32k-250115', 'doubao-embedding-text-240715'],
    preferredOrder: ['doubao-1-5-pro-32k-250115'],
    brandColor: '#325dff',
    brandBg: '#edf2ff',
    brandBgDark: '#1a264c',
    keyPlaceholder: 'ARK API Key',
    hint: '火山方舟建议填写控制台的「推理接入点 ID」（ep-xxxxxxxx）作为模型名称；若已开启在线推理模型直调，也可直接填 doubao-1-5-pro-32k-250115。',
  },
  {
    id: 'qianfan',
    name: '文心一言（百度千帆 v2）',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    desc: '文心大模型与千帆平台标准 OpenAI 兼容接口',
    category: 'china',
    keyUrl: 'https://console.bce.baidu.com/qianfan/ais/console/applicationConsole/application',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['ernie-4.0-turbo-8k', 'ernie-4.0-8k', 'ernie-speed-128k'],
    preferredOrder: ['ernie-4.0-turbo-8k', 'ernie-speed-128k'],
    brandColor: '#2932e1',
    brandBg: '#eef0ff',
    brandBgDark: '#1b1e48',
    keyPlaceholder: 'bce-v3/ALTAK-...',
  },
  {
    id: 'hunyuan',
    name: '腾讯混元',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    desc: '腾讯云混元大模型 OpenAI 兼容服务',
    category: 'china',
    keyUrl: 'https://console.cloud.tencent.com/hunyuan/start',
    capabilities: CHAT_CAPS,
    recommendedModels: ['hunyuan-turbo', 'hunyuan-lite', 'hunyuan-standard'],
    preferredOrder: ['hunyuan-turbo'],
    brandColor: '#006eff',
    brandBg: '#ebf4ff',
    brandBgDark: '#16294a',
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    baseUrl: 'https://api.minimaxi.com/v1',
    desc: '海螺 AI 同源模型，高性价比长文本与对话',
    category: 'china',
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    capabilities: CHAT_CAPS,
    recommendedModels: ['MiniMax-Text-01', 'abab6.5s-chat', 'abab6.5-chat'],
    preferredOrder: ['MiniMax-Text-01', 'abab6.5s-chat'],
    brandColor: '#e04b3f',
    brandBg: '#fff0ee',
    brandBgDark: '#3b1a18',
    keyPlaceholder: 'eyJhbGciOi...',
  },
  {
    id: 'spark',
    name: '讯飞星火',
    baseUrl: 'https://spark-api-open.xf-yun.com/v1',
    desc: '科大讯飞星火认知大模型兼容接口',
    category: 'china',
    keyUrl: 'https://console.xfyun.cn/services/bm35',
    capabilities: CHAT_CAPS,
    recommendedModels: ['lite', 'generalv3.5', '4.0Ultra'],
    preferredOrder: ['lite', 'generalv3.5'],
    brandColor: '#1677ff',
    brandBg: '#eaf3ff',
    brandBgDark: '#13294a',
    keyPlaceholder: 'APIPassword（控制台创建后获取）',
  },
  {
    id: 'baichuan',
    name: '百川智能',
    baseUrl: 'https://api.baichuan-ai.com/v1',
    desc: 'Baichuan 系列中文理解与行业模型',
    category: 'china',
    keyUrl: 'https://platform.baichuan-ai.com/console/apikey',
    capabilities: CHAT_CAPS,
    recommendedModels: ['Baichuan4', 'Baichuan3-Turbo', 'Baichuan4-Air'],
    preferredOrder: ['Baichuan4-Air', 'Baichuan4'],
    brandColor: '#f06826',
    brandBg: '#fff3eb',
    brandBgDark: '#3a2215',
    keyPlaceholder: 'sk-...',
  },

  /* ---------------- 国际主流与聚合 ---------------- */
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    desc: 'GPT 对话、text-embedding 向量与 Whisper/TTS',
    category: 'global',
    keyUrl: 'https://platform.openai.com/api-keys',
    capabilities: ['chat', 'model-list', 'embedding', 'image-understanding', 'audio-transcription', 'audio-speech'],
    recommendedModels: ['gpt-4o-mini', 'gpt-4o', 'text-embedding-3-small', 'text-embedding-3-large'],
    preferredOrder: ['gpt-4o-mini', 'gpt-4o', 'text-embedding-3-small'],
    brandColor: '#0d8a6a',
    brandBg: '#e6f7f2',
    brandBgDark: '#12312b',
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    desc: '一个 Key 调用 GPT、Claude、Gemini、Llama 等 300+ 模型',
    category: 'global',
    keyUrl: 'https://openrouter.ai/keys',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet', 'google/gemini-2.0-flash-001', 'deepseek/deepseek-chat'],
    preferredOrder: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet'],
    brandColor: '#4f46e5',
    brandBg: '#eef2ff',
    brandBgDark: '#1e2548',
    keyPlaceholder: 'sk-or-v1-...',
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    desc: 'Grok 系列模型官方 OpenAI 兼容接口',
    category: 'global',
    keyUrl: 'https://console.x.ai/',
    capabilities: CHAT_CAPS,
    recommendedModels: ['grok-3-mini', 'grok-3', 'grok-2-1212'],
    preferredOrder: ['grok-3-mini', 'grok-3'],
    brandColor: '#18181b',
    brandBg: '#f0f0f2',
    brandBgDark: '#27272d',
    keyPlaceholder: 'xai-...',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    desc: 'LPU 极速推理 Llama、DeepSeek 蒸馏模型',
    category: 'global',
    keyUrl: 'https://console.groq.com/keys',
    capabilities: CHAT_CAPS,
    recommendedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    preferredOrder: ['llama-3.3-70b-versatile'],
    brandColor: '#f55036',
    brandBg: '#fff1ee',
    brandBgDark: '#3d1d19',
    keyPlaceholder: 'gsk_...',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    desc: '欧洲主流大模型 Mistral / Mixtral 与向量模型',
    category: 'global',
    keyUrl: 'https://console.mistral.ai/api-keys/',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['mistral-small-latest', 'mistral-medium-latest', 'mistral-embed'],
    preferredOrder: ['mistral-small-latest', 'mistral-medium-latest'],
    brandColor: '#ff7000',
    brandBg: '#fff2e6',
    brandBgDark: '#3a2312',
    keyPlaceholder: '...',
  },
  {
    id: 'together',
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    desc: '开源模型推理云（Llama、Qwen、DeepSeek 等）',
    category: 'global',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
    preferredOrder: ['meta-llama/Llama-3.3-70B-Instruct-Turbo'],
    brandColor: '#0f6bff',
    brandBg: '#eaf2ff',
    brandBgDark: '#122948',
    keyPlaceholder: '...',
  },
  {
    id: 'github-models',
    name: 'GitHub Models',
    baseUrl: 'https://models.github.ai/inference',
    desc: '用 GitHub Token 免费调用 GPT、Llama、Phi 等模型',
    category: 'global',
    keyUrl: 'https://github.com/settings/tokens',
    capabilities: ['chat', 'model-list', 'embedding'],
    recommendedModels: ['openai/gpt-4o-mini', 'openai/gpt-4o', 'meta/Llama-3.3-70B-Instruct'],
    preferredOrder: ['openai/gpt-4o-mini'],
    brandColor: '#24292f',
    brandBg: '#f1f2f4',
    brandBgDark: '#272a30',
    keyPlaceholder: 'ghp_... 或 github_pat_...（勾选 models:read 权限）',
    hint: 'GitHub Models 免费额度适合个人轻度使用，填入具备 models:read 权限的 GitHub Personal Access Token 即可。',
  },
  {
    id: 'cohere-compat',
    name: 'Cohere（兼容端点）',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    desc: 'Command R 系列对话与多语言向量模型',
    category: 'global',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['command-r', 'command-r-plus', 'embed-multilingual-v3.0'],
    preferredOrder: ['command-r'],
    brandColor: '#39594d',
    brandBg: '#ebf3ef',
    brandBgDark: '#192e26',
    keyPlaceholder: '...',
  },

  /* ---------------- 向量与重排专用 ---------------- */
  {
    id: 'jina',
    name: 'Jina AI',
    baseUrl: 'https://api.jina.ai/v1',
    desc: '多语言 Embedding 向量与 Reranker 重排模型',
    category: 'embedding',
    keyUrl: 'https://jina.ai/embeddings/',
    capabilities: ['embedding', 'model-list', 'reranker'],
    recommendedModels: ['jina-embeddings-v3', 'jina-reranker-v2-base-multilingual'],
    preferredOrder: ['jina-embeddings-v3', 'jina-reranker-v2-base-multilingual'],
    brandColor: '#151515',
    brandBg: '#f0f0f2',
    brandBgDark: '#26262c',
    keyPlaceholder: 'jina_...',
  },
  {
    id: 'voyageai',
    name: 'Voyage AI',
    baseUrl: 'https://api.voyageai.com/v1',
    desc: '高质量语义检索 Embedding 向量服务',
    category: 'embedding',
    keyUrl: 'https://dash.voyageai.com/api-keys',
    capabilities: ['embedding', 'model-list'],
    recommendedModels: ['voyage-3', 'voyage-3-lite', 'voyage-multilingual-2'],
    preferredOrder: ['voyage-3'],
    brandColor: '#7c3aed',
    brandBg: '#f3edff',
    brandBgDark: '#251942',
    keyPlaceholder: 'pa-...',
  },

  /* ---------------- 本地推理 ---------------- */
  {
    id: 'ollama',
    name: 'Ollama（本地）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    desc: '本机离线免费运行 Llama、DeepSeek、Qwen 等',
    category: 'local',
    keyUrl: 'https://ollama.com/',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: ['qwen2.5:7b', 'llama3.2', 'deepseek-r1:7b', 'bge-m3'],
    preferredOrder: ['qwen2.5:7b', 'llama3.2'],
    brandColor: '#1f2329',
    brandBg: '#f3f4f6',
    brandBgDark: '#2b2f38',
    keyPlaceholder: '本地运行无需密钥，可留空',
    hint: '需先在本机安装并启动 Ollama（默认端口 11434），通过 `ollama pull qwen2.5:7b` 下载模型后即可在下方选择。',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio（本地）',
    baseUrl: 'http://127.0.0.1:1234/v1',
    desc: '连接本机 LM Studio 启动的本地模型服务',
    category: 'local',
    keyUrl: 'https://lmstudio.ai/',
    capabilities: CHAT_CAPS,
    recommendedModels: [],
    preferredOrder: [],
    brandColor: '#1f2329',
    brandBg: '#f3f4f6',
    brandBgDark: '#2b2f38',
    keyPlaceholder: '本地默认免密（可留空）',
    hint: '请在 LM Studio 中进入「Local Server」标签点击 Start Server（默认端口 1234）。',
  },
  {
    id: 'vllm',
    name: 'vLLM（本地/私有）',
    baseUrl: 'http://127.0.0.1:8000/v1',
    desc: '高性能 vLLM OpenAI 兼容推理服务',
    category: 'local',
    keyUrl: 'https://docs.vllm.ai/',
    capabilities: CHAT_EMBED_CAPS,
    recommendedModels: [],
    preferredOrder: [],
    brandColor: '#2563eb',
    brandBg: '#ebf2ff',
    brandBgDark: '#172d52',
    keyPlaceholder: '未设 API Key 可留空',
    hint: '默认连接 127.0.0.1:8000，若部署在远端服务器请把 Base URL 改为服务器地址。',
  },
  {
    id: 'xinference',
    name: 'Xinference（本地/私有）',
    baseUrl: 'http://127.0.0.1:9997/v1',
    desc: 'Xorbits 推理框架，支持对话、Embedding 与 Rerank',
    category: 'local',
    keyUrl: 'https://inference.readthedocs.io/',
    capabilities: ['chat', 'model-list', 'embedding', 'reranker'],
    recommendedModels: [],
    preferredOrder: [],
    brandColor: '#0ea5e9',
    brandBg: '#e8f6fe',
    brandBgDark: '#152f40',
    keyPlaceholder: '未设 Key 可留空',
  },
];

export function findModelPresetByBaseUrl(baseUrl: string, name = ''): ModelProviderPreset | undefined {
  const cleanUrl = baseUrl.trim().replace(/\/+$/u, '').toLowerCase();
  if (!cleanUrl) return undefined;
  // 优先精确匹配 baseUrl，其次忽略末尾 /v1 差异匹配 host+base
  const exact = BUILT_IN_MODEL_PRESETS.find(p => p.baseUrl.toLowerCase().replace(/\/+$/u, '') === cleanUrl);
  if (exact) return exact;

  const stripV1 = (u: string) => u.replace(/\/v1$/u, '');
  const byRoot = BUILT_IN_MODEL_PRESETS.find(p => stripV1(p.baseUrl.toLowerCase().replace(/\/+$/u, '')) === stripV1(cleanUrl));
  if (byRoot) return byRoot;

  // 自建网关按名称或模型名匹配（如自建 DeepSeek 代理）
  const lowerName = name.toLowerCase();
  return BUILT_IN_MODEL_PRESETS.find(p => lowerName && lowerName.includes(p.id));
}
