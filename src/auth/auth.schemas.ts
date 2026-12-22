import { z } from 'zod';

export const loginSchema = z.object({
  //z.object({...})：规定 body 必须是对象，并且默认丢掉未声明字段。
  email: z.string().trim().email('email 格式不正确'),
  //z.string().trim()：规定 email 必须是字符串，并且去掉前后空格
  //z.string().email('email 格式不正确')：规定 email 必须是邮箱格式

  password: z.string().min(8, 'password 至少 8 位'),
  //z.string().min(8, 'password 至少 8 位')：规定 password 必须是字符串，并且至少 8 位
});
export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = loginSchema;
//registerSchema：注册 schema，与 loginSchema 相同

export type RegisterInput = z.infer<typeof registerSchema>;
// z.infer<typeof registerSchema>：从 schema 推出 TypeScript 类型，Controller 不用再手写一份。
