import { Field, ObjectType } from '@nestjs/graphql';
import { OrderQuote } from './order';

@ObjectType()
export class ShippingPolicy {
    @Field(() => OrderQuote, { nullable: true })
    quote?: OrderQuote;

    @Field(() => String)
    currency: string;

    @Field(() => Number)
    freeDeliveryThreshold: number;

    @Field(() => Number)
    standardDeliveryFee: number;

    @Field(() => Number)
    furnitureDeliveryFee: number;
}
