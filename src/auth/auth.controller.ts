import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { LoginResponseDto } from './dto/login-response.dto.js';
import { LogoutDto } from './dto/logout.dto.js';
import { LogoutResponseDto } from './dto/logout-response.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { RegisterResponseDto } from './dto/register-response.dto.js';

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: '登录' })
  @ApiOkResponse({ type: LoginResponseDto })
  @ApiBadRequestResponse({ description: 'email 或 password 为空' })
  @ApiUnauthorizedResponse({ description: '账号或密码错误' })
  login(@Body() body: LoginDto): Promise<LoginResponseDto> {
    return this.authService.login(body.email, body.password);
  }

  @Public()
  @Post('register')
  @HttpCode(200)
  @ApiOperation({ summary: '注册' })
  @ApiOkResponse({ type: RegisterResponseDto })
  @ApiBadRequestResponse({ description: 'email 或 password 为空' })
  @ApiConflictResponse({ description: '邮箱已被注册' })
  register(@Body() body: RegisterDto): Promise<RegisterResponseDto> {
    return this.authService.register(body.email, body.password);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: '退出登录（模拟）' })
  @ApiOkResponse({ type: LogoutResponseDto })
  logout(@Body() body: LogoutDto): LogoutResponseDto {
    return this.authService.logout(body.email);
  }

  @Get('me')
  @ApiOperation({ summary: '当前用户' })
  @ApiBearerAuth()
  me(@Req() req: { user: { userId: string } }) {
    return this.authService.me(req.user.userId);
  }
}
