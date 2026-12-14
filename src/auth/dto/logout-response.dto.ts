import { ApiProperty } from '@nestjs/swagger';

/** 退出登录成功响应（当前仍是模拟数据） */
export class LogoutResponseDto {
  @ApiProperty({ example: '退出登录成功' })
  message!: string;
}
