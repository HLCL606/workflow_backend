import { ApiProperty } from '@nestjs/swagger';

/** 登录请求体：字段说明放在 DTO，不堆在 Controller 里 */
export class LoginDto {
  @ApiProperty({ example: 'demo@example.com', description: '邮箱' })
  email!: string;

  @ApiProperty({ example: '123456', description: '密码' })
  password!: string;
}
