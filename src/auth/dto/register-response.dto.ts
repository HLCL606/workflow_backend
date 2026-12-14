import { ApiProperty } from '@nestjs/swagger';

/** 注册成功响应（当前仍是模拟数据） */
export class RegisterResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-...' })
  id!: string;

  @ApiProperty({ example: 'demo@example.com' })
  email!: string;

  @ApiProperty({ example: '2026-12-01T02:00:00.000Z' })
  createdAt!: string;
}
