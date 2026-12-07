import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { AuthModule } from '../auth/auth.module';
import { ProductModule } from '../product/product.module';
import { ChatbotResolver } from './chatbot.resolver';
import { ChatbotService } from './chatbot.service';

@Module({
  imports: [HttpModule, AuthModule, ProductModule],
  providers: [ChatbotResolver, ChatbotService],
})
export class ChatbotModule {}
