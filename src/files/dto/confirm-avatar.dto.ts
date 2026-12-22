import { ApiProperty } from '@nestjs/swagger';

/** 前端直传成功后，把票里的 key 交回 Nest 确认 */
export class ConfirmAvatarDto {
  @ApiProperty({ example: 'avatars/user-id/uuid.png' })
  key!: string;
}
