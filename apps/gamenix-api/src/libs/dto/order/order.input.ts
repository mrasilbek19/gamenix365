import { Field, InputType, Int } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
    Allow,
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsEnum,
    IsInt,
    IsOptional,
    IsString,
    Max,
    Min,
    ValidateNested,
    Matches,
    ValidateIf,
    IsUUID,
    MaxLength,
} from 'class-validator';
import { PaymentStatus } from '../../enums/payment.enum';
import { FulfillmentStatus, OrderDeliveryType, OrderStatus } from '../../enums/order.enum';
import { OrderItemInput } from '../order-item/order-item.input';

@InputType()
export class OrderQuoteInput {
    @IsOptional()
    @IsEnum(OrderDeliveryType)
    @Field(() => OrderDeliveryType, { nullable: true, defaultValue: OrderDeliveryType.DELIVERY })
    orderDeliveryType?: OrderDeliveryType;

    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(100)
    @ValidateNested({ each: true })
    @Type(() => OrderItemInput)
    @Field(() => [OrderItemInput])
    orderItems: OrderItemInput[];
}

@InputType()
export class OrderInput extends OrderQuoteInput {
    @IsOptional()
    @IsUUID('4')
    @Field(() => String, { nullable: true })
    checkoutKey?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Field(() => String, { nullable: true })
    recipientName?: string;

    @IsOptional()
    @IsString()
    @MaxLength(40)
    @Field(() => String, { nullable: true })
    recipientPhone?: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    @Field(() => String, { nullable: true })
    deliveryInstructions?: string;

    @ValidateIf(
        (input: OrderInput) =>
            (input.orderDeliveryType ?? OrderDeliveryType.DELIVERY) === OrderDeliveryType.DELIVERY ||
            input.orderAddress != null,
    )
    @IsString()
    @MaxLength(500)
    @Matches(/\S/, { message: 'Delivery address must not be empty' })
    @Field(() => String, { nullable: true })
    orderAddress?: string;
}

@InputType()
export class OrdersInquiry {
    @IsInt()
    @Min(1)
    @Field(() => Int)
    page: number;

    @IsInt()
    @Min(1)
    @Max(100)
    @Field(() => Int)
    limit: number;

    @IsOptional()
    @IsEnum(OrderStatus)
    @Field(() => OrderStatus, { nullable: true })
    orderStatus?: OrderStatus;
}

@InputType()
export class ManagedOrdersInquiry extends OrdersInquiry {
    @IsOptional()
    @IsString()
    @MaxLength(60)
    @Field(() => String, { nullable: true })
    orderNumber?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Field(() => String, { nullable: true })
    customer?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Field(() => String, { nullable: true })
    shop?: string;

    @Allow()
    @Field(() => PaymentStatus, { nullable: true })
    paymentStatus?: PaymentStatus;

    @Allow()
    @Field(() => FulfillmentStatus, { nullable: true })
    fulfillmentStatus?: FulfillmentStatus;

    @Allow()
    @Field(() => OrderDeliveryType, { nullable: true })
    orderDeliveryType?: OrderDeliveryType;

    @Allow()
    @Field(() => Date, { nullable: true })
    from?: Date;

    @Allow()
    @Field(() => Date, { nullable: true })
    to?: Date;

    @Allow()
    @Field(() => String, { nullable: true })
    view?: string;
}

@InputType()
export class FulfillmentUpdate {
    @IsString()
    @Field(() => String)
    orderId: string;

    @IsEnum(FulfillmentStatus)
    @Field(() => FulfillmentStatus)
    status: FulfillmentStatus;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Field(() => String, { nullable: true })
    carrierName?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    @Field(() => String, { nullable: true })
    trackingNumber?: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    @Field(() => String, { nullable: true })
    trackingUrl?: string;

    @Allow()
    @Field(() => Date, { nullable: true })
    estimatedDeliveryAt?: Date;
}
