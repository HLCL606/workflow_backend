import { ApiProperty } from '@nestjs/swagger';

/** 退出登录请求体 */
export class LogoutDto {
  @ApiProperty({ example: 'demo@example.com', description: '邮箱' })
  email!: string;
}
