import { BadRequestException, Module, ServiceUnavailableException } from '@nestjs/common';
import { unwrapResolverError } from '@apollo/server/errors';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule } from '@nestjs/config';
import { AppResolver } from './app.resolver';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver } from '@nestjs/apollo';
import { ComponentsModule } from './components/components.module';
import { DatabaseModule } from './database/database.module';
import { T } from './libs/types/common';
import { SocketModule } from './socket/socket.module';
import { Message } from './libs/enums/common.enum';

@Module({
  imports: [
    ConfigModule.forRoot({ ignoreEnvFile: process.env.NODE_ENV === 'test' }),
    GraphQLModule.forRoot({
      driver: ApolloDriver,
      context: ({ req, res }) => ({ req, res }),
      playground: process.env.NODE_ENV === 'development',
      introspection: process.env.NODE_ENV !== 'production',
      uploads: false,
      autoSchemaFile: true,
      formatError: (error: T, originalError: unknown) => {
        const code = error?.extensions?.code;
        const production = process.env.NODE_ENV === 'production';
        const cause = unwrapResolverError(originalError);
        const message =
          error?.extensions?.exception?.response?.message || error?.extensions?.response?.message || error?.message;
        const safeMessage = typeof message === 'string' && Object.values(Message).some((value) => value === message);
        const graphQLFormattedError = {
          code,
          message:
            production && !safeMessage && (code === 'BAD_USER_INPUT' || cause instanceof BadRequestException)
              ? 'Invalid input. Check the submitted fields.'
              : production &&
                  code === 'INTERNAL_SERVER_ERROR' &&
                  !(cause instanceof ServiceUnavailableException) &&
                  !safeMessage
                ? 'Internal server error.'
                : message,
          extensions: { code },
        };

        // Variable-coercion errors can include callback tokens before interceptors run.
        if (code === 'INTERNAL_SERVER_ERROR' && !(cause instanceof ServiceUnavailableException)) console.error('GraphQL request failed:', code);
        return graphQLFormattedError;
      },
    }),
    ComponentsModule,
    DatabaseModule,
    SocketModule,
  ],
  controllers: [AppController],
  providers: [AppService, AppResolver],
})
export class AppModule {}
