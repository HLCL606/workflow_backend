import { ApiProperty } from '@nestjs/swagger';

/** 发给前端的 Post Policy 上传票。不含 AccessKey Secret */
export class AvatarUploadTicketResponseDto {
  @ApiProperty({ example: 'https://workflow-learn-leon.oss-cn-shenzhen.aliyuncs.com' })
  host!: string;

  @ApiProperty({ example: 'avatars/user-id/uuid.png' })
  key!: string;

  @ApiProperty({ description: 'Base64 后的 Policy' })
  policy!: string;

  @ApiProperty({ example: 'OSS4-HMAC-SHA256' })
  xOssSignatureVersion!: string;

  @ApiProperty()
  xOssCredential!: string;

  @ApiProperty({ example: '20261221T072000Z' })
  xOssDate!: string;

  @ApiProperty({ description: 'V4 签名，表单字段名是 x-oss-signature' })
  xOssSignature!: string;

  @ApiProperty({ example: '200' })
  successActionStatus!: string;

  @ApiProperty({ example: 'image/png' })
  contentType!: string;
}
