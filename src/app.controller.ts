import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { Public } from './common/decorators/public.decorator.js';
import { SkipThrottle } from '@nestjs/throttler';
import { Body, Post } from '@nestjs/common';

@ApiTags('demo')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Public()
  @SkipThrottle()
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Public()
  @SkipThrottle()
  @Get('demo/first-user')
  @ApiOperation({ summary: '用 PrismaService 查一条 User（2.2 练习）' })
  @ApiOkResponse({ description: '库里的第一条用户（没有则先写入演示数据）' })
  getFirstUser() {
    return this.appService.getFirstUser();
  }

  @Public()
  @Get('demo/redis')
  getRedis() {
    return this.appService.getDemo();
  }

  @Public()
  @Post('demo/redis')
  setRedis(@Body() body: { value: string }) {
    return this.appService.setDemo(body.value);
  }
}
