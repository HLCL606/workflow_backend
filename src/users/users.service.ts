import { Injectable } from '@nestjs/common';
// import type 只在编译期存在，产出的 JS 里这行会被完全擦掉。
// 用它拿 Prisma 生成的 User 类型做返回值标注，不会真的加载那个模块。
import type { User } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * 用户数据的读写入口。
 *
 * 这个模块故意没有 controller：它不对外暴露 HTTP 接口，
 * 只是把 "查用户" 和 "建用户" 两个能力 export 给 AuthModule 用。
 * 数据怎么存、存哪，全都收在这一个文件里，auth 那边不关心细节。
 */
@Injectable()
export class UsersService {
  // PrismaModule 上标了 @Global()，所以 UsersModule 的 imports 里不用写它，
  // 这里直接注入就能拿到。注意 @Global 只在真实应用里生效，
  // 单元测试的 TestingModule 里必须显式 provide。
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 按用户名查用户。找不到时返回 null（findUnique 的语义，不是抛异常）。
   *
   * 返回的是完整 User 对象，里面带着 password 哈希 ——
   * 脱敏是调用方的责任，所以 auth.service 拿到后会自己重组返回值。
   */
  findOne(username: string): Promise<User | null> {
    // 能直接按 username 查，是因为 schema 里给它加了 @unique
    return this.prisma.user.findUnique({ where: { username } });
  }

  /**
   * 建用户。
   * 这里收到的 password 必须已经是哈希后的字符串 —— 明文转哈希是
   * auth.service 的职责，本方法刻意不做任何加工，只管落库。
   */
  create(data: { username: string; password: string }): Promise<User> {
    return this.prisma.user.create({ data });
  }
}
