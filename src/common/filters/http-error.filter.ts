import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ErrorCode } from '../errors/error-code.js'; //错误码

/** 失败时统一成 { code, message, data }；成功响应不走这里 */
@Catch()
//@Catch()：不写参数，表示所有异常都进这个过滤器
export class HttpErrorFilter implements ExceptionFilter {
  //ExceptionFilter：Nest 规定的失败处理接口，必须实现 catch

  private readonly logger = new Logger(HttpErrorFilter.name);
  //Logger：日志记录器，用于记录异常信息

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    //switchToHttp()：获取当前请求的响应对象

    if (exception instanceof HttpException) {
      //HttpException：HTTP 异常类，用于处理 HTTP 异常
      const status = exception.getStatus();
      //getStatus()：获取异常的 HTTP 状态码

      const payload = this.readPayload(exception, status);
      //readPayload()：读取异常的响应体

      //json()：将响应对象转换为 JSON 格式
      res.status(status).json({
        code: status,
        errorCode: payload.errorCode,
        message: payload.message,
        data: payload.data,
      });
      return; //结束请求处理
    }

    this.logger.error(exception); //记录异常信息
    //INTERNAL_SERVER_ERROR：500 错误
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 500,
      errorCode: ErrorCode.INTERNAL_ERROR,
      message: '服务器开小差了，请稍后重试',
      data: null,
    });
  }

  // 处理异常对象
  private readPayload(
    exception: HttpException, //异常对象
    status: number, //HTTP 状态码
  ): { errorCode: string; message: string; data: unknown } {
    const body = exception.getResponse();
    //如果响应体是对象，则获取响应体
    if (typeof body === 'object' && body !== null) {
      //将响应体转换为对象
      const record = body as {
        message?: string | string[]; //message：错误消息
        errorCode?: string; //errorCode：错误码
        fields?: unknown; //fields：错误字段
      };
      //如果错误码存在，则返回错误码、错误消息和错误字段
      if (record.errorCode) {
        return {
          errorCode: record.errorCode,
          message: this.joinMessage(record.message) || exception.message, //错误消息
          data: record.fields ? { fields: record.fields } : null, //错误字段
        };
      }
      //如果错误码不存在，则返回默认错误码、错误消息和错误字段
      return {
        errorCode: this.fallbackCode(status), //默认错误码
        message: this.joinMessage(record.message) || exception.message, //错误消息
        data: null, //错误字段
      };
    }
    return {
      errorCode: this.fallbackCode(status), //默认错误码
      message: typeof body === 'string' ? body : exception.message, //错误消息
      data: null, //错误字段
    };
  }

  // 拼接错误消息
  private joinMessage(message: string | string[] | undefined): string {
    //如果消息是数组，则将数组中的字符串拼接成一个字符串
    if (Array.isArray(message)) {
      return message.filter((item) => typeof item === 'string').join('；');
    }
    //如果消息是字符串，则直接返回
    if (typeof message === 'string' && message.trim()) return message;
    //如果消息是空字符串，则返回空字符串
    return '';
  }

  // 返回默认错误码
  private fallbackCode(status: number): string {
    if (status === 400) return ErrorCode.BAD_REQUEST;
    if (status === 401) return ErrorCode.AUTH_UNAUTHORIZED;
    if (status === 403) return ErrorCode.FORBIDDEN;
    if (status === 404) return ErrorCode.NOT_FOUND;
    if (status === 409) return ErrorCode.CONFLICT;
    if (status === 429) return ErrorCode.RATE_LIMITED;
    return ErrorCode.INTERNAL_ERROR;
  }
}
