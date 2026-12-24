import { z } from 'zod';

export const graphNodeTypeSchema = z.enum(['start', 'template', 'end']);
export type GraphNodeType = z.infer<typeof graphNodeTypeSchema>;

export const graphPositionSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const graphNodeDataSchema = z.object({
  title: z.string().trim().min(1, '节点标题不能为空').max(50, '节点标题最多 50 字'),
  template: z.string().max(2000, '模板最多 2000 字').optional(),
});

export const graphNodeSchema = z.object({
  id: z.string().trim().min(1, '节点 id 不能为空'),
  type: graphNodeTypeSchema,
  position: graphPositionSchema,
  data: graphNodeDataSchema,
});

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
