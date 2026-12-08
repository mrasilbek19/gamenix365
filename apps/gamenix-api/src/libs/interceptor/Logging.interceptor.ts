import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { GqlContextType, GqlExecutionContext } from '@nestjs/graphql';
import { Observable, tap } from 'rxjs';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
    private readonly logger = new Logger();

    public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        if (context.getType<GqlContextType>() !== 'graphql') return next.handle();

        const startedAt = Date.now();
        const fieldName = GqlExecutionContext.create(context).getInfo()?.fieldName ?? 'unknown';
        this.logger.log(fieldName, 'REQUEST');

        return next.handle().pipe(
            tap({
                next: () => this.logger.log(`${fieldName} completed in ${Date.now() - startedAt}ms`, 'RESPONSE'),
                error: () => this.logger.log(`${fieldName} failed in ${Date.now() - startedAt}ms`, 'RESPONSE'),
            }),
        );
    }
}
