import { ApiProperty } from '@nestjs/swagger';

export class ConfirmAvatarResponseDto {
  @ApiProperty({ example: 'avatars/user-id/uuid.png' })
  avatarKey!: string;
}
