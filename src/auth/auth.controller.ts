import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { Public } from './public.decorator.js';

/**
 * 控制器只做 HTTP 层的翻译：把请求体变成函数入参，把返回值变成 JSON。
 * 业务判断（查重、哈希）一律不放在这里，那是 AuthService 的事。
 *
 * @Controller('auth') 是路由前缀。配合 main.ts 里的 setGlobalPrefix('api')，
 * 下面这个方法的最终地址是 POST /api/auth/register。
 */
@Controller('auth')
export class AuthController {
  // 构造函数注入：Nest 启动时会自己 new 出 AuthService 的单例并塞进来。
  // 不要手动 new，否则会得到一个没有 UsersService 依赖的残缺对象。
  constructor(private readonly authService: AuthService) {}

  /**
   * @Post('register') 声明"这是 POST 方法"，去掉它 Nest 就不会注册这条路由。
   * @Body() 把整个 JSON 请求体按 RegisterDto 的形状取出来，
   * 同时触发 RegisterDto 上那些装饰器定义的校验。
   *
   * 这里没有 return 状态码，Nest 会自动序列化返回值并给 POST 默认的 201。
   */
  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }
}
