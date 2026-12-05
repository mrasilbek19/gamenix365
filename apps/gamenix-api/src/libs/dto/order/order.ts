import { Field, Int, ObjectType } from '@nestjs/graphql';
import { ObjectId } from 'mongoose';
import { FulfillmentStatus, OrderDeliveryType, OrderEventType, OrderStatus } from '../../enums/order.enum';
import { OrderItem } from '../order-item/order-item';
import { MemberType } from '../../enums/member.enum';
import { PaymentMethod, PaymentStatus } from '../../enums/payment.enum';
import { Product } from '../product/product';

@ObjectType()
export class OrderEvent {
    @Field(() => OrderEventType)
    type: OrderEventType;

    @Field(() => Date)
    at: Date;

    @Field(() => String, { nullable: true })
    actorId?: ObjectId;

    @Field(() => MemberType, { nullable: true })
    actorRole?: MemberType;
}

@ObjectType()
export class Order {
    @Field(() => String, { nullable: true })
    orderNumber?: string;

    @Field(() => OrderStatus, { nullable: true })
    lifecycleStatus?: OrderStatus;

    @Field(() => PaymentStatus, { nullable: true })
    paymentStatus?: PaymentStatus;

    @Field(() => FulfillmentStatus, { nullable: true })
    fulfillmentStatus?: FulfillmentStatus;

    @Field(() => [OrderEvent], { nullable: true })
    history?: OrderEvent[];

    @Field(() => String, { nullable: true })
    shopName?: string;

    @Field(() => String, { nullable: true })
    shopPhone?: string;

    @Field(() => String, { nullable: true })
    customerName?: string;

    @Field(() => String, { nullable: true })
    recipientName?: string;

    @Field(() => String, { nullable: true })
    recipientPhone?: string;

    @Field(() => String, { nullable: true })
    deliveryInstructions?: string;

    @Field(() => String, { nullable: true })
    carrierName?: string;

    @Field(() => String, { nullable: true })
    trackingNumber?: string;

    @Field(() => String, { nullable: true })
    trackingUrl?: string;

    @Field(() => Date, { nullable: true })
    estimatedDeliveryAt?: Date;

    @Field(() => Date, { nullable: true })
    paidAt?: Date;

    @Field(() => Date, { nullable: true })
    shippedAt?: Date;

    @Field(() => Date, { nullable: true })
    deliveredAt?: Date;

    @Field(() => Date, { nullable: true })
    cancelledAt?: Date;

    @Field(() => Date, { nullable: true })
    completedAt?: Date;

    @Field(() => String, { nullable: true })
    paymentReference?: string;

    @Field(() => PaymentMethod, { nullable: true })
    paymentMethod?: PaymentMethod;

    @Field(() => Boolean, { nullable: true })
    refundPending?: boolean;

    @Field(() => Boolean, { nullable: true })
    canCancel?: boolean;

    @Field(() => Boolean, { nullable: true })
    canPay?: boolean;

    @Field(() => Boolean, { nullable: true })
    canConfirmReceipt?: boolean;

    @Field(() => [FulfillmentStatus], { nullable: true })
    fulfillmentActions?: FulfillmentStatus[];

    checkoutFingerprint?: string;
    paymentOpenedAt?: Date;
    cancelRequestedAt?: Date;
    cancelRequiresRefund?: boolean;
    cancelRequestedBy?: ObjectId;
    cancelRequesterRole?: MemberType;
    confirmedEffects?: boolean;

    @Field(() => String)
    currency?: string;

    @Field(() => String)
    _id: ObjectId;

    @Field(() => Number)
    orderSubtotal?: number;

    @Field(() => Number)
    orderTotal: number;

    @Field(() => Number)
    orderDelivery: number;

    @Field(() => String, { nullable: true })
    orderAddress?: string;

    @Field(() => OrderDeliveryType)
    orderDeliveryType: OrderDeliveryType;

    @Field(() => OrderStatus)
    orderStatus: OrderStatus;

    @Field(() => String)
    memberId: ObjectId;

    @Field(() => String)
    shopId: ObjectId;

    @Field(() => Date)
    createdAt: Date;

    @Field(() => Date)
    updatedAt: Date;

    /** Available in the buyer order list. */
    @Field(() => Boolean, { nullable: true })
    canConfirmOrder?: boolean;

    /** From aggregation **/
    @Field(() => [OrderItem], { nullable: true })
    orderItems?: OrderItem[];

    @Field(() => [Product], { nullable: true })
    productData?: Product[];
}

@ObjectType()
export class ManagedOrders {
    @Field(() => [Order])
    list: Order[];

    @Field(() => Int)
    total: number;
}

@ObjectType()
export class OrderQuote {
    @Field(() => Number)
    orderSubtotal: number;

    @Field(() => Number)
    orderDelivery: number;

    @Field(() => Number)
    orderTotal: number;
}
