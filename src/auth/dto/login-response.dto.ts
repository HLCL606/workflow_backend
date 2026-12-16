import { ApiProperty } from '@nestjs/swagger';

class LoginUserDto {
  @ApiProperty({ example: 'demo@example.com' })
  email!: string;
}

/** 登录 / 刷新成功：access 在 JSON；refresh 在 HttpOnly Cookie */
export class LoginResponseDto {
  @ApiProperty({ example: 'eyJhbGciOi...' })
  accessToken!: string;

  @ApiProperty({ type: LoginUserDto })
  user!: LoginUserDto;
}
