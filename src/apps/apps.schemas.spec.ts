import { listRunsQuerySchema } from './apps.schemas.js';

describe('listRunsQuerySchema', () => {
  it('不传查询参数时使用默认分页和全部来源', () => {
    expect(listRunsQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      source: 'all',
    });
  });

  it('查询串里的页码会转成数字', () => {
    expect(
      listRunsQuerySchema.parse({ page: '2', pageSize: '1', source: 'draft' }),
    ).toEqual({
      page: 2,
      pageSize: 1,
      source: 'draft',
    });
  });

  it('page 为 0 时校验失败', () => {
    expect(listRunsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
  });
});
