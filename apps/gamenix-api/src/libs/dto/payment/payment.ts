import { Field, ObjectType } from '@nestjs/graphql';
import { Order } from '../order/order';

@ObjectType()
export class PaymentCheckout {
    @Field(() => String) paymentId: string;
    @Field(() => String) orderName: string;
    @Field(() => Number) totalAmount: number;
    @Field(() => String) storeId: string;
    @Field(() => String) channelKey: string;
    @Field(() => String) checkoutToken: string;
}

@ObjectType()
export class OrderPayment {
    @Field(() => Order) order: Order;
    @Field(() => String) status: string;
    @Field(() => Boolean) verifiedSuccess: boolean;
    @Field(() => Boolean) cancellationPending: boolean;
    @Field(() => Boolean) checkoutAvailable: boolean;
}
