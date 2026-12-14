import { ApiProperty } from '@nestjs/swagger';

class LoginUserDto {
  @ApiProperty({ example: 'demo@example.com' })
  email!: string;
}

/** 登录成功响应（当前仍是模拟数据） */
export class LoginResponseDto {
  @ApiProperty({ example: 'mock-token-for-learning' })
  accessToken!: string;

  @ApiProperty({ type: LoginUserDto })
  user!: LoginUserDto;
}
