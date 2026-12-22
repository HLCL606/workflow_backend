import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OSS from 'ali-oss';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';

// 允许上传的图片类型
const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

// 只能传入 ALLOWED_TYPES 中的类型
type AllowedContentType = keyof typeof ALLOWED_TYPES;

/** @types/ali-oss 尚未声明 V4 方法，运行时 ali-oss 里是有的 */
type OssClient = OSS & {
  signPostObjectPolicyV4(policy: object, date: Date): string;
  head(name: string): Promise<{
    res: { status: number; headers: Record<string, string | string[] | undefined> };
  }>;
};

@Injectable()
export class FilesService {
  private readonly client: OssClient; // 阿里云 OSS 客户端
  private readonly bucket: string; // 存储桶名称
  private readonly region: string; // 区域
  private readonly endpoint: string; // 域名
  private readonly accessKeyId: string; // 访问密钥 ID
  // 构造函数
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService, // 数据库服务
  ) {
    // 初始化配置
    this.bucket = this.required('OSS_BUCKET');
    this.region = this.required('OSS_REGION');
    this.endpoint = this.required('OSS_ENDPOINT');
    this.accessKeyId = this.required('OSS_ACCESS_KEY_ID');

    // 创建阿里云 OSS 客户端
    this.client = new (OSS as any)({
      region: `oss-${this.region}`, // SDK 要 oss-cn-shenzhen
      endpoint: this.endpoint,
      bucket: this.bucket,
      accessKeyId: this.accessKeyId,
      accessKeySecret: this.required('OSS_ACCESS_KEY_SECRET'),
      secure: true,
    });
  }

  // 创建头像上传票
  createAvatarUploadTicket(userId: string, contentType: string) {
    // 获取文件扩展名
    const ext = ALLOWED_TYPES[contentType as AllowedContentType];
    if (!ext) {
      throw new AppException(400, ErrorCode.FILE_CONTENT_TYPE_INVALID, '只支持 jpeg / png / webp');
    }

    const key = `avatars/${userId}/${randomUUID()}.${ext}`; // 头像路径
    // randomUUID 作用：生成一个唯一的文件名
    const now = new Date();
    const expireAt = new Date(now.getTime() + 10 * 60 * 1000); // 过期时间 10分钟
    const xOssDate = this.formatUtc(now); // 日期
    const credential = `${this.accessKeyId}/${xOssDate.slice(0, 8)}/${this.region}/oss/aliyun_v4_request`; // 凭证

    const policy = {
      // 策略
      expiration: expireAt.toISOString(),
      conditions: [
        { bucket: this.bucket }, // 存储桶
        { 'x-oss-signature-version': 'OSS4-HMAC-SHA256' }, // 签名版本
        { 'x-oss-credential': credential }, // 凭证
        { 'x-oss-date': xOssDate },
        ['content-length-range', 1, 2 * 1024 * 1024], // 内容长度范围
        ['eq', '$key', key], // 文件名
        ['eq', '$Content-Type', contentType], // 内容类型
        ['eq', '$success_action_status', '200'], // 成功状态
      ],
    };

    return {
      // 返回结果
      host: `https://${this.bucket}.${this.endpoint}`,
      key, // 文件名
      policy: Buffer.from(JSON.stringify(policy), 'utf8').toString('base64'), // 策略
      xOssSignatureVersion: 'OSS4-HMAC-SHA256', // 签名版本
      xOssCredential: credential, // 凭证
      xOssDate, // 日期
      xOssSignature: this.client.signPostObjectPolicyV4(policy, now), // 签名
      successActionStatus: '200', // 成功状态
      contentType, // 内容类型
    };
  }

  // 确认头像已上传到 OSS，并更新当前用户
  async confirmAvatar(userId: string, key: string) {
    const normalizedKey = key?.trim() ?? ''; // 规范化文件名
    // 只允许当前用户自己的头像目录，且文件名必须是发票时那种 uuid.ext
    const expected = new RegExp(
      `^avatars/${userId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(png|jpg|webp)$`,
    );
    // 如果文件名不符合预期，抛出错误
    if (!expected.test(normalizedKey)) {
      throw new AppException(403, ErrorCode.FILE_KEY_FORBIDDEN, '无权使用该头像');
    }

    try {
      const result = await this.client.head(normalizedKey); // 只问 OSS「对象在不在、多大、什么类型」，不把文件下载回 Nest，因为下载下来性能开销太大
      const headers = result.res.headers; // 文件头信息
      const contentType = String(
        (headers as Record<string, string | string[] | undefined>)['content-type'] ?? '',
      ); // 内容类型
      const contentLength = Number(
        (headers as Record<string, string | string[] | undefined>)['content-length'] ?? 0,
      ); // 内容长度

      if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
        throw new AppException(400, ErrorCode.FILE_CONTENT_TYPE_INVALID, '头像类型不被允许'); // 抛出错误
      }
      if (contentLength < 1 || contentLength > 2 * 1024 * 1024) {
        throw new AppException(400, ErrorCode.FILE_OBJECT_INVALID, '头像大小不被允许'); // 抛出错误
      }
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw new AppException(400, ErrorCode.FILE_OBJECT_INVALID, '头像对象不存在或无法读取');
    }

    // 更新用户头像
    await this.prisma.user.update({
      where: { id: userId },
      data: { avatarKey: normalizedKey },
    });

    return { avatarKey: normalizedKey }; // 返回用户头像
  }

  /** 把库里的 avatarKey 换成短时可读 URL。没有头像就返回 null */
  async getAvatarReadUrl(avatarKey: string | null) {
    if (!avatarKey) return null; // 没有头像就返回 null
    return this.client.signatureUrlV4('GET', 600, undefined, avatarKey); // 换成短时可读 URL
  }

  // 获取配置
  private required(name: string): string {
    // 获取配置
    const value = this.config.get<string>(name);
    if (!value) {
      throw new Error(`${name} is not set`); // 配置不存在
    }
    return value; // 返回配置
  }

  // 格式化日期
  private formatUtc(date: Date): string {
    // 格式化日期
    const pad = (n: number) => n.toString().padStart(2, '0');
    return (
      `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
      `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
    );
  }
}
