import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { getModelToken } from '@nestjs/mongoose';
import { BatchController } from '../src/batch.controller';
import { BatchService } from '../src/batch.service';

describe('BatchController (HTTP smoke test)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [BatchController],
      providers: [
        BatchService,
        { provide: getModelToken('Product'), useValue: {} },
        { provide: getModelToken('Member'), useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('serves the Gamenix welcome response', () => {
    return request(app.getHttpServer()).get('/').expect(200).expect('Welcome to Gamenix BATCH Server');
  });
});
