import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { VietnamTime } from '../utils/vietnam-time.util';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: any = 'Đã có lỗi nội bộ xảy ra trên máy chủ';
    let errors: any = null;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'object' && res !== null) {
        message = (res as any).message || exception.message;
        errors = (res as any).error || null;
      } else {
        message = res;
      }
    } else {
      const prismaCode = (exception as any)?.code;
      if (prismaCode === 'P2002') {
        status = HttpStatus.CONFLICT;
        errors = 'Conflict';
        message = String((exception as any)?.message || '').includes('UQ_Ticket_Showtime_Seat')
          ? 'Một hoặc nhiều ghế bạn chọn vừa có người khác giữ hoặc đặt trước. Vui lòng chọn ghế khác.'
          : 'Dữ liệu bị trùng lặp với bản ghi đã tồn tại.';
      } else if (prismaCode === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        errors = 'Not Found';
        message = 'Không tìm thấy bản ghi dữ liệu yêu cầu.';
      } else if (prismaCode === 'P2003') {
        status = HttpStatus.BAD_REQUEST;
        errors = 'Bad Request';
        message = 'Dữ liệu tham chiếu không tồn tại hoặc không hợp lệ.';
      } else if (exception instanceof Error) {
        this.logger.error(`Unhandled Exception: ${exception.message}`, exception.stack);
        if (process.env.NODE_ENV !== 'production') {
          message = exception.message;
        }
      }
    }

    response.status(status).json({
      success: false,
      statusCode: status,
      message,
      errors,
      path: request.url,
      timestamp: VietnamTime.toVietnamIso(),
    });
  }
}

