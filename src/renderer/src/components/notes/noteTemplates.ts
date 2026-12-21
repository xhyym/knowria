export interface NoteTemplate {
  id: string;
  name: string;
  description: string;
  defaultTitle: string;
  content: string;
}

export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    id: 'meeting',
    name: '会议纪要',
    description: '议题记录、决策结论与可勾选行动项',
    defaultTitle: '项目周会纪要',
    content: `## 会议信息

| 项目 | 内容 |
| --- | --- |
| 日期 | ${new Date().toISOString().slice(0, 10)} |
| 参会人 |  |
| 会议主题 |  |

## 核心讨论与结论

- 议题一：
- 议题二：

## 行动项（Action Items）

- [ ] 确认排期与负责人
- [ ] 同步设计评审文档
- [ ] 跟进风险项闭环
`,
  },
  {
    id: 'rfc',
    name: '技术方案 RFC',
    description: '背景目标、架构设计与风险回滚清单',
    defaultTitle: '技术方案设计',
    content: `## 1. 背景与目标

> 简述当前痛点与本次改造要达成的核心指标。

## 2. 核心设计方案

### 2.1 架构与数据流

- 输入边界：
- 核心处理链路：
- 数据持久化：

### 2.2 接口与数据模型

\`\`\`ts
// 在此补充关键接口定义或伪代码
\`\`\`

## 3. 风险评估与回滚预案

- [ ] 兼容性检查（历史数据迁移）
- [ ] 性能与容量压测
- [ ] 灰度开关与快速回滚步骤
`,
  },
  {
    id: 'reading',
    name: '深度阅读笔记',
    description: '核心论点、原文摘录与行动启发',
    defaultTitle: '阅读笔记',
    content: `## 一句话核心观点

> 用自己的话概括这篇资料/书籍最值得记住的洞察。

## 关键拆解

1. **核心论点一**：
2. **核心论点二**：
3. **关键数据 / 案例**：

## 延伸思考与落地

- 对当前项目的启发：
- [ ] 下一步实践验证项
`,
  },
  {
    id: 'weekly',
    name: '工作周报复盘',
    description: '本周产出、卡点复盘与下周优先级',
    defaultTitle: `工作周报（${new Date().toISOString().slice(0, 10)}）`,
    content: `## 本周核心产出

- **重点项目推进**：
- **问题排查与优化**：

## 复盘与待解决卡点

- 卡点描述与影响面：
- 需要协调的支持：

## 下周计划

- [ ] P0：
- [ ] P1：
- [ ] P2：
`,
  },
] as const;
