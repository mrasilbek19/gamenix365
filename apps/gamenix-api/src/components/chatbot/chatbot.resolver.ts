import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { ObjectId } from 'mongoose';
import { ChatbotMessageInput, ChatbotReply } from '../../libs/dto/chatbot/chatbot';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { AuthGuard } from '../auth/guards/auth.guard';
import { ChatbotService } from './chatbot.service';

@Resolver()
export class ChatbotResolver {
    constructor(private readonly chatbotService: ChatbotService) {}

    @UseGuards(AuthGuard)
    @Mutation(() => ChatbotReply)
    public askChatbot(
        @AuthMember('_id') memberId: ObjectId,
        @Args('messages', { type: () => [ChatbotMessageInput] }) messages: ChatbotMessageInput[],
    ): Promise<ChatbotReply> {
        return this.chatbotService.ask(String(memberId), messages);
    }
}
