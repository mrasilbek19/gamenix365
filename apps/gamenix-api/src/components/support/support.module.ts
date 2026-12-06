import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import SupportSchema from '../../libs/schemas/Support.model';
import { SupportService } from './support.service';
import { SupportResolver } from './support.resolver';

@Module({
  imports: [AuthModule, MongooseModule.forFeature([{ name: 'SupportEntry', schema: SupportSchema }])],
  providers: [SupportService, SupportResolver],
})
export class SupportModule {}
