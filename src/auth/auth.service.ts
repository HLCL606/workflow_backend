import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { UsersService } from '../users/users.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { JwtService } from '@nestjs/jwt';

// node:crypto 里的 scrypt 是回调风格的 (err, result) => {}。
// promisify 把它包成返回 Promise 的函数，这样下面才能用 await。
// 重命名成 scryptCallback 是为了给包装后的版本腾出 scrypt 这个名字。
const scrypt = promisify(scryptCallback);

/**
 * 把明文密码变成 "盐:哈希" 形式的字符串，准备入库。
 *
 * 为什么要加盐：如果直接哈希，同样的密码永远得到同样的哈希，
 * 攻击者可以拿预先算好的彩虹表批量反查。每次随机一个盐，
 * 同一个密码两次注册就会得到完全不同的结果，彩虹表就失效了。
 */
async function hashPassword(password: string): Promise<string> {
  // 16 字节随机盐，转成十六进制字符串
  const salt = randomBytes(16).toString('hex');
  // scrypt(密码, 盐, 输出字节数)：计算密集，故意做得慢，
  // 让暴力破解在时间成本上不划算。64 是派生结果的字节长度。
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  // 盐必须和哈希一起存，否则以后没法验证
  return `${salt}:${derived.toString('hex')}`;
}

/**
 * 校验明文密码是否匹配库里存的 "盐:哈希"。
 * 注意比的是哈希，不是明文，所以库泄漏也拿不到原始密码。
 */
async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  // 存进去时用冒号拼的，取出来按同样的规则切开
  const [salt, key] = stored.split(':');
  if (!salt || !key) {
    // 兼容脏数据：格式不对直接判失败，别让它抛异常变成 500
    return false;
  }
  // 用同一个盐把用户输入的密码重新算一遍
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  // 把库里的十六进制字符串还原成字节，准备逐字节比较
  const expected = Buffer.from(key, 'hex');
  // 两个细节：
  // 1. 先比长度，因为 timingSafeEqual 长度不等会直接抛错
  // 2. 用 timingSafeEqual 而不是 ===，是为了让比较耗时恒定。
  //    普通 === 会在第一个不同的字节就返回，攻击者能靠"响应快慢"
  //    猜出正确哈希的前几位，这叫时序攻击。
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService
  ) {}

  /**
   * 账号密码登录 => 判断是否有当前账号 => 
   * TODO: 生成 JWT 并返回，payload 放 user.id
   */
  async login(dto: LoginDto) {
    const user = await this.validateUser(dto.username, dto.password)
    if (!user) throw new UnauthorizedException();
    const payload = { sub: user.id, username: user.username };
    return {
      access_token: await this.jwtService.signAsync(payload),
    };
  }

  /**
   * 注册：查重 → 哈希密码 → 落库 → 返回脱敏结果。
   * 字段格式的校验 ValidationPipe 已经做过了，这里只处理业务规则。
   */
  async register(dto: RegisterDto) {
    // 先查重。这里有个并发窗口：两个请求同时查到"不存在"会一起走到 create。
    // 真正挡住重复的是 schema 里 username 的 @unique 约束，
    // 第二个请求会撞上数据库唯一键冲突。那个异常现在会变成 500，
    // 想做得更严谨可以捕获 Prisma 的 P2002 错误再转成 409。
    const exists = await this.usersService.findOne(dto.username);
    if (exists) {
      // ConflictException 是 Nest 内置的异常，自动映射成 409
      throw new ConflictException('用户名已被占用');
    }

    // 明文密码到这里为止，下面任何地方都不该再出现它
    const password = await hashPassword(dto.password);
    const user = await this.usersService.create({
      username: dto.username,
      password,
    });

    // 不能直接 return user —— 它带着 password 哈希。
    // 这里显式列出三个字段，而不是"解构掉 password、剩下全返回"，
    // 是因为以后 schema 加了新字段（比如 role），显式写法不会意外泄漏出去。
    return { id: user.id, username: user.username, createdAt: user.createdAt };
  }

  /**
   * 给 LocalStrategy 用的身份校验：只验证"你是谁"，不负责发凭证（token）。
   * 返回 null 表示校验失败。
   *
   * TODO: 用户不存在时也跑一次哈希校验，避免响应时间泄漏用户名是否存在
   * TODO: 返回类型 any 改成明确类型
   */
  async validateUser(username: string, pass: string): Promise<any> {
    const user = await this.usersService.findOne(username);
    if (!user) {
      // 用户不存在
      return null;
    }

    const matched = await verifyPassword(pass, user.password);
    if (!matched) {
      // 密码不对
      return null;
    }

    // 同样要把 password 摘掉再往下传
    return { id: user.id, username: user.username, createdAt: user.createdAt };
  }
}
