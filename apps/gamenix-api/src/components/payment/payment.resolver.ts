import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ObjectId } from 'mongoose';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { OrderPayment, PaymentCheckout } from '../../libs/dto/payment/payment';
import { PaymentService } from './payment.service';

@Resolver()
@UseGuards(AuthGuard)
export class PaymentResolver {
    constructor(private readonly paymentService: PaymentService) {}

    @Query(() => OrderPayment)
    public getOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.paymentService.getOrderPayment(memberId, orderId);
    }

    @Mutation(() => PaymentCheckout)
    public prepareOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.paymentService.prepareOrderPayment(memberId, orderId);
    }

    @Mutation(() => OrderPayment)
    public verifyOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.paymentService.verifyOrderPayment(memberId, orderId);
    }

    @Mutation(() => OrderPayment)
    public cancelOrderPayment(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId) {
        return this.paymentService.cancelOrderPayment(memberId, orderId);
    }
}
