import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * 注册接口的请求体结构。
 *
 * 这些装饰器不是给 TypeScript 看的（TS 类型运行时会被擦掉），而是给
 * main.ts 里那个全局 ValidationPipe 看的：它读到 whitelist / forbidNonWhitelisted，
 * 会在请求进 controller 之前先校验一遍，不合格直接返回 400，
 * 顺便把多余字段扔掉。所以 service 里不需要再判断字段空不空、长度够不够。
 */
export class RegisterDto {
  // 末尾的 ! 是给 strict 模式的 TS 看的：声明"这个值运行时会被框架填进来"，
  // 不用在构造函数里初始化，否则 strictPropertyInitialization 会报错。
  // 用户名是否重名没法在这里校验（要查库），放到 service 里做。
  @IsString()
  @IsNotEmpty({ message: 'username 不能为空' })
  @MaxLength(30)
  username!: string;

  // 密码只在请求体的这一瞬间是明文，入库前会被 scrypt 哈希掉。
  // 上限 64 是为了防止有人传一个超长字符串来拖慢哈希计算（scrypt 本身很耗 CPU）。
  @IsString()
  @MinLength(6, { message: '密码至少 6 位' })
  @MaxLength(64)
  password!: string;
}
