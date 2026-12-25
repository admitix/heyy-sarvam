import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { createContextLogger } from './logger/winston.logger';

const log = createContextLogger('ExceptionFilter');

/**
 * One JSON shape for every HTTP error. The client gets the message the code chose to show; 5xx bodies never carry
 * internal detail. The log gets method, path and status (never the request body, which can hold a learner's words).
 */
@Catch(HttpException)
export class CustomExceptionFilter implements ExceptionFilter {
    catch(exception: HttpException, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse();
        const request = ctx.getRequest();
        const status = exception.getStatus() || HttpStatus.INTERNAL_SERVER_ERROR;
        const body = exception.getResponse();
        const raw =
            typeof body === 'object' && body && 'message' in body ? (body as { message: unknown }).message : body;
        const message = status >= 500 ? 'Something went wrong. Try again.' : String(Array.isArray(raw) ? raw[0] : raw);

        if (status >= 500) log.error(`${request.method} ${request.path} ${status}`, { stack: exception.stack });
        else if (status !== 404) log.warn(`${request.method} ${request.path} ${status}`, { message });

        response
            .status(status)
            .json({ error: true, statusCode: status, messageCode: HttpStatus[status] || 'DEFAULT', message });
    }
}
