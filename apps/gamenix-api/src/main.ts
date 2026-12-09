import { NestFactory } from '@nestjs/core';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { LoggingInterceptor } from './libs/interceptor/Logging.interceptor';
import { graphqlUploadExpress } from 'graphql-upload';
import * as express from 'express';
import { WsAdapter } from '@nestjs/platform-ws';
import { jwtSettings } from './components/auth/auth.config';
import { browserOrigins } from './libs/browser-origins';
import { uploadDirectory, uploadMaxBytes, uploadMaxFiles } from './libs/uploads';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const origins = browserOrigins();
  const directory = uploadDirectory();
  jwtSettings();
  if (process.env.NODE_ENV === 'production') await access(directory, constants.R_OK | constants.W_OK);

  app.useGlobalPipes(new ValidationPipe());
  app.useGlobalInterceptors(new LoggingInterceptor());
  app.enableCors({ origin: origins, credentials: true });

  app.use(graphqlUploadExpress({ maxFileSize: uploadMaxBytes, maxFiles: uploadMaxFiles }));
  app.use(
    '/uploads',
    express.static(directory, {
      setHeaders: (response) => {
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    }),
  );

  app.enableShutdownHooks();
  app.useWebSocketAdapter(new WsAdapter(app));
  await app.listen(Number(process.env.PORT ?? process.env.PORT_API ?? 3007), process.env.HOST_API || '127.0.0.1');
}
bootstrap();
