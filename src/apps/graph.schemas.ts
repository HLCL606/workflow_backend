import { z } from 'zod';

// 节点 id、坐标这些，每种节点都一样
const graphNodeIdSchema = z.string().trim().min(1, '节点 id 不能为空');
const graphNodeTitleSchema = z
  .string()
  .trim()
  .min(1, '节点标题不能为空')
  .max(50, '节点标题最多 50 字');

export const graphPositionSchema = z.object({
  x: z.number(),
  y: z.number(),
});

// 开始节点：只负责把试运行输入传下去
const startNodeSchema = z.object({
  id: graphNodeIdSchema,
  type: z.literal('start'), // 必须正好是 start
  position: graphPositionSchema,
  data: z.object({
    title: graphNodeTitleSchema,
  }),
});

// 模板节点：可以把 {{start-1.query}} 这类变量填进一段文本
const templateNodeSchema = z.object({
  id: graphNodeIdSchema,
  type: z.literal('template'),
  position: graphPositionSchema,
  data: z.object({
    title: graphNodeTitleSchema,
    template: z.string().max(2000, '模板最多 2000 字').optional(), // 保存时允许先空着
  }),
});

// LLM 节点：画布 JSON 只记用哪家、哪个模型、写了什么 prompt，不存 API Key
const llmNodeSchema = z.object({
  id: graphNodeIdSchema,
  type: z.literal('llm'),
  position: graphPositionSchema,
  data: z.object({
    title: graphNodeTitleSchema,
    provider: z.string().trim().min(1, '供应商标识不能为空').optional(), // 没配完也可以先保存
    model: z.string().trim().min(1, '模型标识不能为空').optional(),
    prompt: z.string().max(8000, '提示词最多 8000 字').optional(),
    thinking: z.boolean().optional(), // 这个节点要不要打开思考。不传或 false 都表示关闭
  }),
});

// 结束节点：把上游结果作为这次运行的输出
const endNodeSchema = z.object({
  id: graphNodeIdSchema,
  type: z.literal('end'),
  position: graphPositionSchema,
  data: z.object({
    title: graphNodeTitleSchema,
  }),
});

// 先看 type，再选用上面其中一份规则
export const graphNodeSchema = z.discriminatedUnion('type', [
  startNodeSchema,
  templateNodeSchema,
  llmNodeSchema,
  endNodeSchema,
]);

export const graphNodeTypeSchema = z.enum(['start', 'template', 'llm', 'end']);
export type GraphNodeType = z.infer<typeof graphNodeTypeSchema>;

export const graphEdgeSchema = z.object({
  id: z.string().trim().min(1, '连线 id 不能为空'),
  source: z.string().trim().min(1, '连线起点不能为空'),
  target: z.string().trim().min(1, '连线终点不能为空'),
  sourceHandle: z.string().trim().min(1).nullable().optional(),
  targetHandle: z.string().trim().min(1).nullable().optional(),
});

export const graphViewportSchema = z.object({
  x: z.number(),
  y: z.number(),
  zoom: z.number().positive('缩放必须大于 0'),
});

export const graphSchema = z.object({
  nodes: z.array(graphNodeSchema),
  edges: z.array(graphEdgeSchema),
  viewport: graphViewportSchema,
});
export type Graph = z.infer<typeof graphSchema>;
