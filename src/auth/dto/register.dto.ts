import { ApiProperty } from '@nestjs/swagger';

/** 注册请求体 */
export class RegisterDto {
  @ApiProperty({ example: 'demo@example.com', description: '邮箱' })
  email!: string;

  @ApiProperty({ example: '123456', description: '密码' })
  password!: string;
}
