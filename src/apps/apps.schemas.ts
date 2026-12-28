import { z } from 'zod';
import { graphSchema, type Graph } from './graph.schemas.js';

export const appIdSchema = z.uuid('应用 id 格式不正确');
//z.uuid(...)：路径参数必须是 uuid。乱写的 id 会先 400，不会拿去查库。
export type AppId = z.infer<typeof appIdSchema>;

export const runIdSchema = z.uuid('运行 id 格式不正确');
export const versionIdSchema = z.uuid('版本 id 格式不正确');
// 路径里的 versionId 必须是 uuid。乱写会先 400，不会拿去查库。
export type VersionId = z.infer<typeof versionIdSchema>;
// VersionId 只在编译期存在，运行时会被擦掉。它表示「通过 versionIdSchema 校验后的字符串」。
export type RunId = z.infer<typeof runIdSchema>;

export const createAppSchema = z.object({
  name: z.string().trim().min(1, '应用名不能为空').max(50, '应用名最多 50 字'),
  description: z.string().trim().max(200, '描述最多 200 字').optional(),
});
export type CreateAppInput = z.infer<typeof createAppSchema>;

export const updateAppSchema = z
  .object({
    name: z.string().trim().min(1, '应用名不能为空').max(50, '应用名最多 50 字').optional(), //.optional()：这个字段可以不传。
    description: z.string().trim().max(200, '描述最多 200 字').nullable().optional(), //.nullable()：描述可以显式传 null，表示清空
  })
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: '至少修改一个字段',
  });
//.refine(...)：自定义校验。如果 name 或 description 不为 undefined，则至少修改一个字段。
export type UpdateAppInput = z.infer<typeof updateAppSchema>;

export const saveDraftSchema = z.object({
  revision: z.number().int().positive('revision 必须是正整数'),
  graph: graphSchema,
});
export type SaveDraftInput = z.infer<typeof saveDraftSchema>;

export const createRunSchema = z
  .object({
    input: z.record(z.string(), z.unknown()).optional().default({}),
  })
  .default({ input: {} });
export type CreateRunInput = z.infer<typeof createRunSchema>;

export const listRunsQuerySchema = z.object({
  // 查询串里的数字一开始是字符串，coerce 会先转成数字再校验
  page: z.coerce.number().int().min(1, 'page 必须是正整数').default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1, 'pageSize 必须是正整数')
    .max(50, 'pageSize 最多 50')
    .default(20),
  // all：全部；draft：草稿试运行；published：已发布运行
  source: z.enum(['all', 'draft', 'published']).default('all'),
});
// ListRunsQuery 只在编译期存在，表示校验通过后的查询对象
export type ListRunsQuery = z.infer<typeof listRunsQuerySchema>;
