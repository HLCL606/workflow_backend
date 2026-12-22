import { HttpException } from '@nestjs/common';
import type { ErrorCode } from './error-code.js';

export class AppException extends HttpException {
  //constructor：构造函数，用于创建异常实例
  //status：HTTP 状态码
  //errorCode：错误码
  //message：错误消息
  constructor(status: number, errorCode: ErrorCode, message: string) {
    //super：调用父类构造函数
    super({ message, errorCode }, status);
  }
}
