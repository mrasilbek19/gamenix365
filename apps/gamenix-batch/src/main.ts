import { NestFactory } from '@nestjs/core';
import { BatchModule } from './batch.module';

async function bootstrap() {
  const app = await NestFactory.create(BatchModule);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT_BATCH || 3008), process.env.HOST_BATCH || '127.0.0.1');
}
bootstrap();
