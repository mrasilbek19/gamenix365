import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ObjectId } from 'mongoose';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { OrderPayment, PaymentCheckout } from '../../libs/dto/payment/payment';
import { OrderService } from '../order/order.service';
import { PaymentService } from './payment.service';

@Resolver()
@UseGuards(AuthGuard)
export class PaymentResolver {
    constructor(
        private readonly paymentService: PaymentService,
        private readonly orderService: OrderService,
    ) {}

    @Query(() => OrderPayment)
    public getOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.paymentService.getOrderPayment(memberId, orderId);
    }

    @Mutation(() => PaymentCheckout)
    public prepareOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.paymentService.prepareOrderPayment(memberId, orderId);
    }

    @Mutation(() => OrderPayment)
    public async verifyOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.orderService.applyPaymentResult(await this.paymentService.verifyOrderPayment(memberId, orderId));
    }

    @Mutation(() => OrderPayment)
    public async cancelOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        const order = await this.orderService.cancelOrder(memberId, orderId, false);
        return this.paymentService.inspectOrderPayment(order);
    }
}
