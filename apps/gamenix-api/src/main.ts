import { NestFactory } from '@nestjs/core';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { graphqlUploadExpress } from 'graphql-upload';
import * as express from 'express';
import { WsAdapter } from '@nestjs/platform-ws';
import { browserOrigins } from './libs/browser-origins';
import { uploadDirectory, uploadMaxBytes, uploadMaxFiles } from './libs/uploads';

async function bootstrap() {
  const directory = uploadDirectory();
  if (process.env.NODE_ENV === 'production') {
    if ((process.env.SECRET_TOKEN?.trim().length ?? 0) < 32) {
      throw new Error('Set a unique SECRET_TOKEN of at least 32 characters in production.');
    }
    await access(directory, constants.R_OK | constants.W_OK);
  }
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.useGlobalPipes(new ValidationPipe());
  app.enableCors({ origin: browserOrigins() });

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
  await app.listen(Number(process.env.PORT_API || 3007), process.env.HOST_API || '127.0.0.1');
}
bootstrap();
