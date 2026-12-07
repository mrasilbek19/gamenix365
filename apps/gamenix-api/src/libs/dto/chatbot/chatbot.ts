import { Field, Float, InputType, ObjectType } from '@nestjs/graphql';

@InputType()
export class ChatbotMessageInput {
	@Field(() => String)
	role: 'user' | 'assistant';

	@Field(() => String)
	content: string;
}

@ObjectType()
export class ChatbotProduct {
	@Field(() => String)
	id: string;

	@Field(() => String)
	name: string;

	@Field(() => Float)
	price: number;
}

@ObjectType()
export class ChatbotReply {
	@Field(() => String)
	reply: string;

	@Field(() => [ChatbotProduct])
	products: ChatbotProduct[];
}
