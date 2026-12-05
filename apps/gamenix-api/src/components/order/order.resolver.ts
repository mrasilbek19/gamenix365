import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver, ResolveField, Parent } from '@nestjs/graphql';
import { ObjectId } from 'mongoose';
import { shippingPolicy } from '../../libs/money';
import { ShippingPolicy } from '../../libs/dto/order/shipping-policy';
import { OrderService } from './order.service';
import { ManagedOrders, Order } from '../../libs/dto/order/order';
import {
    FulfillmentUpdate,
    ManagedOrdersInquiry,
    OrderInput,
    OrderQuoteInput,
    OrdersInquiry,
} from '../../libs/dto/order/order.input';
import { OrderUpdate } from '../../libs/dto/order/order.update';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthMember } from '../auth/decorators/authMember.decorator';

@Resolver(() => Order)
export class OrderResolver {
    constructor(private readonly orderService: OrderService) {}

    @Query(() => ShippingPolicy)
    public async getShippingPolicy(
        @Args('input', { type: () => OrderQuoteInput, nullable: true }) input?: OrderQuoteInput,
    ): Promise<ShippingPolicy> {
        return input ? { ...shippingPolicy, quote: await this.orderService.getOrderQuote(input) } : shippingPolicy;
    }

    @ResolveField(() => String)
    public currency(@Parent() order: Order): string {
        return order.currency ?? 'USD';
    }

    @ResolveField(() => Number)
    public orderSubtotal(@Parent() order: Order): number {
        return order.orderSubtotal ?? order.orderTotal - order.orderDelivery;
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Order)
    public async createOrder(@Args('input') input: OrderInput, @AuthMember('_id') memberId: ObjectId): Promise<Order> {
        console.log('Mutation: createOrder');
        return await this.orderService.createOrder(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Query(() => [Order])
    public async getMyOrders(
        @Args('input') input: OrdersInquiry,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Order[]> {
        console.log('Query: getMyOrders');
        return await this.orderService.getMyOrders(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Order)
    public async updateOrder(@Args('input') input: OrderUpdate, @AuthMember('_id') memberId: ObjectId): Promise<Order> {
        console.log('Mutation: updateOrder');
        return await this.orderService.updateOrder(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Query(() => Order)
    public getOrderDetails(
        @Args('orderId') orderId: string,
        @Args('manage', { type: () => Boolean, defaultValue: false }) manage: boolean,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Order> {
        return this.orderService.getOrderDetails(memberId, orderId, manage);
    }

    @UseGuards(AuthGuard)
    @Query(() => ManagedOrders)
    public getOrderCenter(
        @Args('input') input: ManagedOrdersInquiry,
        @Args('manage', { type: () => Boolean, defaultValue: false }) manage: boolean,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<ManagedOrders> {
        return this.orderService.getOrderCenter(memberId, input, manage);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Order)
    public updateFulfillment(
        @Args('input') input: FulfillmentUpdate,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Order> {
        return this.orderService.updateFulfillment(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Order)
    public cancelOrder(
        @Args('orderId') orderId: string,
        @Args('manage', { type: () => Boolean, defaultValue: false }) manage: boolean,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Order> {
        return this.orderService.cancelOrder(memberId, orderId, manage);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Order)
    public confirmReceipt(@Args('orderId') orderId: string, @AuthMember('_id') memberId: ObjectId): Promise<Order> {
        return this.orderService.confirmReceipt(memberId, orderId);
    }
}
