import { createHash } from 'crypto';
import { assertKrwAmount, deliveryFee } from '../../libs/money';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, ObjectId, PipelineStage, Types } from 'mongoose';
import { ManagedOrders, Order, OrderEvent, OrderQuote } from '../../libs/dto/order/order';
import {
    FulfillmentUpdate,
    ManagedOrdersInquiry,
    OrderInput,
    OrderQuoteInput,
    OrdersInquiry,
} from '../../libs/dto/order/order.input';
import { OrderUpdate } from '../../libs/dto/order/order.update';
import { OrderItem } from '../../libs/dto/order-item/order-item';
import { Product } from '../../libs/dto/product/product';
import { Member } from '../../libs/dto/member/member';
import { FulfillmentStatus, OrderDeliveryType, OrderEventType, OrderStatus } from '../../libs/enums/order.enum';
import { ProductStatus, ProductType } from '../../libs/enums/product.enum';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { MemberService } from '../member/member.service';
import { NotificationService } from '../notification/notification.service';
import { MailService } from '../mail/mail.service';
import { PaymentService, requiresKakaoPayPayment } from '../payment/payment.service';
import { PaymentStatus } from '../../libs/enums/payment.enum';
import { OrderPayment } from '../../libs/dto/payment/payment';
import { NotificationGroup, NotificationType } from '../../libs/enums/notification.enum';

class OrderStockUnavailable extends ConflictException {}

@Injectable()
export class OrderService {
    constructor(
        @InjectModel('Order')
        private readonly orderModel: Model<Order>,
        @InjectModel('OrderItem')
        private readonly orderItemModel: Model<OrderItem>,
        @InjectModel('Product')
        private readonly productModel: Model<Product>,
        @InjectModel('Member')
        private readonly memberModel: Model<Member>,
        private readonly memberService: MemberService,
        private readonly mailService: MailService,
        private readonly paymentService: PaymentService,
        @Optional() private readonly notificationService?: NotificationService,
    ) {}

    public async createOrder(memberId: ObjectId, input: OrderInput): Promise<Order> {
        memberId = shapeIntoMongoObjectId(memberId);
        const member = await this.memberModel
            .findOne({ _id: memberId, memberStatus: MemberStatus.ACTIVE })
            .select('memberType memberFullName memberNick memberPhone')
            .exec();
        if (!member) throw new ForbiddenException('An active member is required');

        const quantities = this.orderQuantities(input);
        const orderDeliveryType = input.orderDeliveryType ?? OrderDeliveryType.DELIVERY;
        const orderAddress = input.orderAddress?.trim();
        const recipientName = input.recipientName?.trim();
        const recipientPhone = input.recipientPhone?.trim();
        const deliveryInstructions = input.deliveryInstructions?.trim();
        const orderId = input.checkoutKey
            ? new Types.ObjectId(this.checkoutHash([String(memberId), input.checkoutKey.toLowerCase()]).slice(0, 24))
            : new Types.ObjectId();
        const checkoutFingerprint = this.checkoutHash([
            String(memberId),
            orderDeliveryType,
            orderAddress,
            recipientName,
            recipientPhone,
            deliveryInstructions,
            [...quantities].sort(([left], [right]) => left.localeCompare(right)),
        ]);
        const existing = input.checkoutKey && (await this.orderModel.findById(orderId).exec());
        if (existing) return this.assertCheckoutReplay(existing, checkoutFingerprint);

        const now = new Date();
        let result: Order;
        let priced: Awaited<ReturnType<OrderService['priceOrder']>>;
        try {
            result = await this.orderModel.db.transaction(async (session) => {
                priced = await this.priceOrder(quantities, orderDeliveryType, session);
                const { shopId, orderItems, subtotal, orderDelivery } = priced;
                const [created] = await this.orderModel.create(
                    [
                        {
                            _id: orderId,
                            orderNumber: this.orderNumber(orderId),
                            checkoutFingerprint,
                            memberId,
                            shopId,
                            currency: 'KRW',
                            orderSubtotal: subtotal,
                            orderTotal: subtotal + orderDelivery,
                            orderDelivery,
                            orderAddress,
                            orderDeliveryType,
                            recipientName,
                            recipientPhone,
                            deliveryInstructions,
                            orderStatus: OrderStatus.PLACED,
                            fulfillmentStatus: FulfillmentStatus.UNFULFILLED,
                            history: [
                                {
                                    type: OrderEventType.PLACED,
                                    at: now,
                                    actorId: memberId,
                                    actorRole: member.memberType,
                                },
                            ],
                        },
                    ],
                    { session },
                );
                await this.orderItemModel.insertMany(
                    orderItems.map((item) => ({ ...item, orderId })),
                    { session },
                );
                if (created.orderTotal === 0) {
                    return this.confirmOrder(created, now, session);
                }
                return created;
            });
        } catch (error) {
            if (error.code !== 11000 || !input.checkoutKey) throw error;
            const replay = await this.orderModel.findById(orderId).exec();
            if (!replay) throw error;
            return this.assertCheckoutReplay(replay, checkoutFingerprint);
        }
        await this.notificationService?.createNotification({
            notificationType: NotificationType.ORDER_CREATED,
            notificationGroup: NotificationGroup.ORDER,
            notificationTitle: 'New order received',
            notificationDesc: 'A customer placed an order with your shop.',
            authorId: new Types.ObjectId(String(memberId)),
            receiverId: new Types.ObjectId(String(result.shopId)),
            orderId: new Types.ObjectId(String(result._id)),
        });

        await this.notificationService?.createNotification({
            notificationType: NotificationType.ORDER_CREATED,
            notificationGroup: NotificationGroup.ORDER,
            notificationTitle: 'Order placed',
            notificationDesc: result.orderNumber,
            receiverId: new Types.ObjectId(String(memberId)),
            orderId: new Types.ObjectId(String(result._id)),
        });

        try {
            const recipient = await this.memberModel.findById(memberId).select('+memberEmail').exec();
            if (recipient?.memberEmail) {
                const lines = priced.orderItems.map((item) => ({
                    name: item.itemName,
                    quantity: item.itemQuantity,
                    price: item.itemPrice,
                }));
                void this.mailService.sendOrderInvoice(recipient.memberEmail, result, lines);
            }
        } catch {
            // Optional email delivery must not fail an order that is already recorded.
        }

        return result;
    }

    public async getOrderQuote(input: OrderQuoteInput): Promise<OrderQuote> {
        const { subtotal, orderDelivery } = await this.priceOrder(
            this.orderQuantities(input),
            input.orderDeliveryType ?? OrderDeliveryType.DELIVERY,
        );
        return { orderSubtotal: subtotal, orderDelivery, orderTotal: subtotal + orderDelivery };
    }

    private orderQuantities(input: OrderQuoteInput): Map<string, number> {
        const quantities = new Map<string, number>();
        for (const item of input.orderItems) {
            const id = String(shapeIntoMongoObjectId(item.productId));
            quantities.set(id, (quantities.get(id) ?? 0) + item.itemQuantity);
        }
        return quantities;
    }

    private async priceOrder(
        quantities: Map<string, number>,
        orderDeliveryType: OrderDeliveryType,
        session?: ClientSession,
    ) {
        const productIds = [...quantities.keys()].map((id) => shapeIntoMongoObjectId(id));
        const search: FilterQuery<Product> = {
            _id: { $in: productIds },
            productStatus: ProductStatus.PROCESS,
            deletedAt: null,
        };

        const products: Product[] = await this.productModel
            .find(search)
            .session(session ?? null)
            .exec();

        const orderItems = [...quantities].map(([productId, itemQuantity]) => {
            const product = products.find((product) => String(product._id) === productId);
            if (!product) throw new NotFoundException('Product not found');
            if (product.currency !== 'KRW')
                throw new BadRequestException('Legacy products require approved KRW repricing before checkout.');
            assertKrwAmount(product.productPrice);
            assertKrwAmount(product.productPrice * itemQuantity);
            if (product.productLeftCount < itemQuantity) throw new ConflictException('Insufficient product stock');

            return {
                productId: product._id,
                itemQuantity,
                itemPrice: product.productPrice,
                itemName: product.productName,
                itemImage: product.productImages?.[0],
                currency: 'KRW',
            };
        });

        const shopId = products[0].memberId;
        if (products.some((product) => String(product.memberId) !== String(shopId))) {
            throw new BadRequestException('All products must belong to the same shop');
        }
        const shop = await this.memberModel
            .exists({
                _id: shopId,
                memberType: MemberType.SHOP,
                memberStatus: MemberStatus.ACTIVE,
            })
            .session(session ?? null)
            .exec();
        if (!shop) throw new ForbiddenException('An active shop is required');

        const subtotal = orderItems.reduce((total, item) => total + item.itemPrice * item.itemQuantity, 0);
        assertKrwAmount(subtotal);
        const hasFurniture = products.some(
            (product) => product.productType === ProductType.CHAIR || product.productType === ProductType.DESK,
        );
        const orderDelivery = deliveryFee(subtotal, orderDeliveryType, hasFurniture);
        assertKrwAmount(subtotal + orderDelivery);

        return { shopId, orderItems, subtotal, orderDelivery };
    }

    private checkoutHash(value: unknown): string {
        return createHash('sha256').update(JSON.stringify(value)).digest('hex');
    }

    private assertCheckoutReplay(order: Order, fingerprint: string): Order {
        if (order.checkoutFingerprint !== fingerprint)
            throw new ConflictException('Checkout changed; start a new checkout.');
        return order;
    }

    private orderNumber(id: ObjectId | Types.ObjectId): string {
        return `GX-${String(id).toUpperCase()}`;
    }

    public async getMyOrders(memberId: ObjectId, input: OrdersInquiry): Promise<Order[]> {
        const { page, limit, orderStatus } = input;
        const match: FilterQuery<Order> = {
            memberId: shapeIntoMongoObjectId(memberId),
        };
        if (orderStatus) match.orderStatus = orderStatus;

        const result: Order[] = await this.orderModel
            .aggregate<Order>([
                { $match: match },
                { $sort: { updatedAt: -1, _id: -1 } },
                { $skip: (page - 1) * limit },
                { $limit: limit },
                {
                    $lookup: {
                        from: 'orderItems',
                        localField: '_id',
                        foreignField: 'orderId',
                        as: 'orderItems',
                    },
                },
                {
                    $lookup: {
                        from: 'products',
                        localField: 'orderItems.productId',
                        foreignField: '_id',
                        as: 'productData',
                    },
                },
            ])
            .exec();

        const confirmable = await this.paymentService.getConfirmableKakaoPayOrderIds(result);
        return result.map((order) => ({
            ...order,
            canConfirmOrder:
                order.orderStatus === OrderStatus.PAUSE &&
                (!requiresKakaoPayPayment(order) || confirmable.has(String(order._id))),
            orderItems: order.orderItems?.map((item) => ({
                ...item,
                currency: item.currency ?? order.currency ?? 'USD',
            })),
        }));
    }

    public async updateOrder(memberId: ObjectId, input: OrderUpdate): Promise<Order> {
        const { _id, orderStatus } = input;
        memberId = shapeIntoMongoObjectId(memberId);
        const orderId = shapeIntoMongoObjectId(_id);

        const member = await this.memberModel.exists({ _id: memberId, memberStatus: MemberStatus.ACTIVE }).exec();
        if (!member) throw new ForbiddenException('An active member is required');

        const search: FilterQuery<Order> = {
            memberId: memberId,
            _id: orderId,
        };
        const targetOrder: Order = await this.orderModel.findOne(search).exec();
        if (!targetOrder) throw new NotFoundException('Order not found');
        if (targetOrder.orderStatus === orderStatus) return targetOrder;

        // PAUSE → PROCESS → FINISHED. A finished order has no next status.
        const nextStatus = {
            [OrderStatus.PAUSE]: OrderStatus.PROCESS,
            [OrderStatus.PROCESS]: OrderStatus.FINISHED,
            [OrderStatus.FINISHED]: null,
        }[targetOrder.orderStatus];
        if (!nextStatus || orderStatus !== nextStatus) throw new BadRequestException('Invalid order status transition');

        if (orderStatus === OrderStatus.PROCESS) {
            const shop = await this.memberModel
                .exists({
                    _id: targetOrder.shopId,
                    memberType: MemberType.SHOP,
                    memberStatus: MemberStatus.ACTIVE,
                })
                .exec();
            if (!shop) throw new ForbiddenException('An active shop is required');
        }

        if (targetOrder.cancelRequestedAt) throw new ConflictException('The order has a pending cancellation.');
        const result = await this.orderModel.db.transaction(async (session) => {
            if (orderStatus === OrderStatus.PROCESS && requiresKakaoPayPayment(targetOrder)) {
                await this.paymentService.claimOrderProcessing(targetOrder, session);
            }
            return this.applyStatusChange(targetOrder, orderStatus, session);
        });

        await this.notificationService?.createNotification({
            notificationType: NotificationType.ORDER_STATUS_CHANGED,
            notificationGroup: NotificationGroup.ORDER,
            notificationTitle: 'Order status changed',
            notificationDesc: `The customer changed the order status to ${orderStatus}.`,
            authorId: new Types.ObjectId(String(memberId)),
            receiverId: new Types.ObjectId(String(targetOrder.shopId)),
            orderId,
        });
        return result;
    }

    private async applyStatusChange(order: Order, orderStatus: OrderStatus, session?: ClientSession): Promise<Order> {
        // The current status is part of the write so competing confirmations cannot apply effects twice.
        const result = await this.orderModel
            .findOneAndUpdate(
                {
                    _id: order._id,
                    memberId: order.memberId,
                    orderStatus: order.orderStatus,
                    cancelRequestedAt: { $exists: false },
                },
                { orderStatus },
                { new: true, session },
            )
            .exec();
        if (!result) throw new ConflictException('Order status changed; retry the request');
        if (orderStatus === OrderStatus.FINISHED) return result;

        await this.applyInventoryAndPoints(order, session);
        return result;
    }

    private async applyInventoryAndPoints(order: Order, session: ClientSession, reverse = false): Promise<void> {
        const orderItems = await this.orderItemModel.find({ orderId: order._id }, null, { session }).exec();
        if (!orderItems.length) throw new ConflictException('Order contains no items');

        for (const item of orderItems) {
            const product = await this.productModel
                .findOneAndUpdate(
                    {
                        _id: item.productId,
                        memberId: order.shopId,
                        ...(reverse
                            ? {}
                            : {
                                  productStatus: ProductStatus.PROCESS,
                                  deletedAt: null,
                                  productLeftCount: { $gte: item.itemQuantity },
                              }),
                    },
                    { $inc: { productLeftCount: reverse ? item.itemQuantity : -item.itemQuantity } },
                    { new: true, session },
                )
                .exec();
            if (!product && !reverse) throw new OrderStockUnavailable('Product unavailable or insufficient stock');
        }

        const updatedMember = await this.memberService.memberStatsEditor(
            {
                _id: order.memberId,
                targetKey: 'memberPoints',
                modifier: reverse ? -1 : 1,
            },
            session,
        );
        if (!updatedMember) throw new ForbiddenException('An active member is required');
    }

    private async confirmOrder(
        order: Order,
        now: Date,
        session: ClientSession,
        capture?: OrderPayment,
    ): Promise<Order> {
        const history: OrderEvent[] = [{ type: OrderEventType.CONFIRMED, at: now }];
        if (capture?.paidAt) history.unshift({ type: OrderEventType.PAYMENT_RECEIVED, at: capture.paidAt });
        const confirmed = await this.orderModel
            .findOneAndUpdate(
                { _id: order._id, orderStatus: order.orderStatus, cancelRequestedAt: { $exists: false } },
                {
                    $set: {
                        orderStatus: OrderStatus.CONFIRMED,
                        fulfillmentStatus: FulfillmentStatus.UNFULFILLED,
                        confirmedEffects: true,
                        ...(capture?.paidAt ? { paidAt: capture.paidAt } : {}),
                    },
                    $push: { history: { $each: history } },
                },
                { new: true, session },
            )
            .exec();
        if (!confirmed) throw new ConflictException('The order changed. Reload its current status.');
        await this.applyInventoryAndPoints(confirmed, session);
        return confirmed;
    }

    public async applyPaymentResult(payment: OrderPayment): Promise<OrderPayment> {
        const { order } = payment;
        if (payment.status === PaymentStatus.CANCELLED && this.canCancelOrder(order)) {
            const requested = order.cancelRequestedAt
                ? order
                : await this.orderModel
                      .findOneAndUpdate(
                          {
                              _id: order._id,
                              orderStatus: order.orderStatus,
                              fulfillmentStatus: order.fulfillmentStatus ?? { $exists: false },
                              cancelRequestedAt: { $exists: false },
                          },
                          { $set: { cancelRequestedAt: new Date(), cancelRequiresRefund: true } },
                          { new: true },
                      )
                      .lean()
                      .exec();
            if (requested) return { ...payment, order: await this.finishCancellation(requested, payment) };
        }
        if (payment.verifiedSuccess && order.cancelRequestedAt && this.canCancelOrder(order)) {
            return this.completeOrderRefund(order);
        }
        if (
            !payment.verifiedSuccess ||
            !payment.paidAt ||
            ![OrderStatus.PLACED, OrderStatus.PAUSE].includes(order.orderStatus)
        )
            return payment;

        let confirmed: Order;
        try {
            confirmed = await this.orderModel.db.transaction(async (session) => {
                const fresh = await this.orderModel.findById(order._id).session(session).exec();
                if (
                    !fresh ||
                    fresh.cancelRequestedAt ||
                    ![OrderStatus.PLACED, OrderStatus.PAUSE].includes(fresh.orderStatus)
                )
                    return null;
                await this.paymentService.claimOrderProcessing(fresh, session);
                return this.confirmOrder(fresh, new Date(), session, payment);
            });
        } catch (error) {
            if (!(error instanceof OrderStockUnavailable)) throw error;
            const requested = await this.orderModel
                .findOneAndUpdate(
                    { _id: order._id, orderStatus: order.orderStatus, cancelRequestedAt: { $exists: false } },
                    { $set: { cancelRequestedAt: new Date(), cancelRequiresRefund: true } },
                    { new: true },
                )
                .lean()
                .exec();
            if (requested) return this.completeOrderRefund(requested);
            const current = await this.orderModel.findById(order._id).exec();
            if (current?.cancelRequestedAt) return this.completeOrderRefund(current);
            return { ...payment, order: current ?? order, checkoutAvailable: false };
        }
        if (!confirmed) return { ...payment, order: await this.orderModel.findById(order._id).exec() };
        await this.notifyOrder(confirmed, OrderEventType.PAYMENT_RECEIVED);
        return { ...payment, order: confirmed, checkoutAvailable: false };
    }

    private lifecycleStatus(order: Order): OrderStatus {
        switch (order.orderStatus) {
            case OrderStatus.PAUSE:
                return OrderStatus.PLACED;
            case OrderStatus.PROCESS:
                return OrderStatus.CONFIRMED;
            case OrderStatus.FINISHED:
                return OrderStatus.COMPLETED;
            default:
                return order.orderStatus;
        }
    }

    private async orderActor(memberId: ObjectId, requireActive = true): Promise<Member> {
        const actor = await this.memberModel
            .findOne({
                _id: memberId,
                ...(requireActive ? { memberStatus: MemberStatus.ACTIVE } : {}),
            })
            .exec();
        if (!actor) throw new ForbiddenException('An active account is required.');
        return actor;
    }

    private async accessibleOrder(actor: Member, orderId: string, manage = false): Promise<Order> {
        const owner: FilterQuery<Order> = manage
            ? actor.memberType === MemberType.ADMIN
                ? {}
                : { shopId: actor._id }
            : { memberId: actor._id };
        if (manage && ![MemberType.ADMIN, MemberType.SHOP].includes(actor.memberType))
            throw new ForbiddenException('Order management is unavailable for this account.');
        const order = await this.orderModel
            .findOne({ _id: shapeIntoMongoObjectId(orderId), ...owner })
            .lean()
            .exec();
        if (!order) throw new NotFoundException('Order not found');
        return order;
    }

    public async getOrderDetails(memberId: ObjectId, orderId: string, manage: boolean): Promise<Order> {
        const actor = await this.orderActor(memberId, manage);
        const order = await this.accessibleOrder(actor, orderId, manage);
        const [details] = await this.orderModel
            .aggregate<Order>([{ $match: { _id: order._id } }, ...this.orderLookups()])
            .exec();
        if (!details) throw new NotFoundException('Order not found');
        return this.orderView(details, actor, manage, await this.paymentService.inspectOrderPayment(details));
    }

    public async getOrderCenter(
        memberId: ObjectId,
        input: ManagedOrdersInquiry,
        manage: boolean,
    ): Promise<ManagedOrders> {
        const actor = await this.orderActor(memberId, manage);
        if (manage && ![MemberType.ADMIN, MemberType.SHOP].includes(actor.memberType))
            throw new ForbiddenException('Order management is unavailable for this account.');
        const match: FilterQuery<Order> = manage
            ? actor.memberType === MemberType.SHOP
                ? { shopId: actor._id }
                : {}
            : { memberId: actor._id };
        const statuses: Partial<Record<OrderStatus, OrderStatus[]>> = {
            [OrderStatus.PLACED]: [OrderStatus.PLACED, OrderStatus.PAUSE],
            [OrderStatus.CONFIRMED]: [OrderStatus.CONFIRMED, OrderStatus.PROCESS],
            [OrderStatus.COMPLETED]: [OrderStatus.COMPLETED, OrderStatus.FINISHED],
        };
        if (input.orderStatus === OrderStatus.CANCELLED) {
            match.orderStatus = { $in: [OrderStatus.CANCELLED, OrderStatus.PAUSE] };
        } else if (input.orderStatus) match.orderStatus = { $in: statuses[input.orderStatus] ?? [input.orderStatus] };
        if (input.fulfillmentStatus) match.fulfillmentStatus = input.fulfillmentStatus;
        if (input.orderDeliveryType) match.orderDeliveryType = input.orderDeliveryType;
        if (input.from || input.to)
            match.createdAt = {
                ...(input.from ? { $gte: input.from } : {}),
                ...(input.to ? { $lte: input.to } : {}),
            };
        if (input.view === 'awaitingPayment')
            Object.assign(match, { orderStatus: { $in: statuses.PLACED }, currency: 'KRW', orderTotal: { $gt: 0 } });
        if (input.view === 'preparing')
            match.fulfillmentStatus = {
                $in: [FulfillmentStatus.PREPARING, FulfillmentStatus.PACKED, FulfillmentStatus.READY_FOR_PICKUP],
            };
        if (input.view === 'shipping')
            match.fulfillmentStatus = {
                $in: [FulfillmentStatus.SHIPPED, FulfillmentStatus.OUT_FOR_DELIVERY, FulfillmentStatus.DELIVERY_FAILED],
            };
        if (input.view === 'delivered')
            match.fulfillmentStatus = { $in: [FulfillmentStatus.DELIVERED, FulfillmentStatus.PICKED_UP] };
        if (input.view === 'newlyPaid')
            Object.assign(match, {
                orderStatus: OrderStatus.CONFIRMED,
                fulfillmentStatus: FulfillmentStatus.UNFULFILLED,
                paidAt: { $exists: true },
            });
        if (input.orderNumber) {
            const number = input.orderNumber.trim().toUpperCase();
            match.$or = [{ orderNumber: number }];
            if (/^(GX-)?[0-9A-F]{24}$/.test(number))
                match.$or.push({ _id: new Types.ObjectId(number.replace(/^GX-/, '')) });
        }
        const filtered = { ...input };
        if (manage && actor.memberType !== MemberType.ADMIN) {
            delete filtered.customer;
            delete filtered.shop;
        }
        const people: PipelineStage[] = filtered.customer || filtered.shop ? this.memberLookups() : [];
        const nameMatch: Record<string, unknown> = {};
        for (const [field, term] of [
            ['customer', filtered.customer],
            ['shop', filtered.shop],
        ]) {
            if (!term?.trim()) continue;
            const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const fields = field === 'shop' ? ['memberNick', 'shopName'] : ['memberNick'];
            nameMatch.$and = [
                ...((nameMatch.$and as object[]) ?? []),
                {
                    $or: fields.map((key) => ({ [field + 'Data.' + key]: { $regex: escaped, $options: 'i' } })),
                },
            ];
        }
        const [result] = await this.orderModel
            .aggregate<{ list: Order[]; count: { total: number }[] }>([
                { $match: match },
                ...people,
                ...(Object.keys(nameMatch).length ? [{ $match: nameMatch }] : []),
                ...this.paymentService.orderPaymentFilter(
                    input.paymentStatus,
                    input.view === 'awaitingPayment',
                    input.orderStatus === OrderStatus.CANCELLED,
                ),
                { $sort: { createdAt: -1, _id: -1 } },
                {
                    $facet: {
                        list: [
                            { $skip: (input.page - 1) * input.limit },
                            { $limit: input.limit },
                            ...this.orderLookups(people.length > 0),
                        ],
                        count: [{ $count: 'total' }],
                    },
                },
            ])
            .exec();
        const orders = result?.list ?? [];
        const payments = await this.paymentService.inspectOrderPayments(orders);
        return {
            total: result?.count[0]?.total ?? 0,
            list: orders.map((order, index) => this.orderView(order, actor, manage, payments[index])),
        };
    }

    private memberLookups(): PipelineStage.Lookup[] {
        return [
            {
                $lookup: {
                    from: 'members',
                    localField: 'shopId',
                    foreignField: '_id',
                    as: 'shopData',
                    pipeline: [{ $project: { memberNick: 1, shopName: 1, memberPhone: 1, memberStatus: 1 } }],
                },
            },
            {
                $lookup: {
                    from: 'members',
                    localField: 'memberId',
                    foreignField: '_id',
                    as: 'customerData',
                    pipeline: [{ $project: { memberNick: 1 } }],
                },
            },
        ];
    }

    private orderLookups(hasMembers = false): PipelineStage.FacetPipelineStage[] {
        return [
            ...(!hasMembers ? this.memberLookups() : []),
            { $lookup: { from: 'orderItems', localField: '_id', foreignField: 'orderId', as: 'orderItems' } },
            {
                $lookup: {
                    from: 'products',
                    localField: 'orderItems.productId',
                    foreignField: '_id',
                    as: 'productData',
                    pipeline: [{ $match: { deletedAt: null } }],
                },
            },
            {
                $set: {
                    shopName: { $ifNull: [{ $first: '$shopData.shopName' }, { $first: '$shopData.memberNick' }] },
                    shopPhone: {
                        $cond: [
                            { $eq: [{ $first: '$shopData.memberStatus' }, MemberStatus.ACTIVE] },
                            { $first: '$shopData.memberPhone' },
                            '$$REMOVE',
                        ],
                    },
                    customerName: { $first: '$customerData.memberNick' },
                },
            },
        ];
    }

    private orderView(order: Order, actor: Member, manage: boolean, payment: OrderPayment): Order {
        const manager = manage && [MemberType.SHOP, MemberType.ADMIN].includes(actor.memberType);
        const lifecycleStatus = this.lifecycleStatus(order);
        let paymentStatus: PaymentStatus | undefined;
        switch (payment.status) {
            case PaymentStatus.CANCELLED:
                paymentStatus = PaymentStatus.REFUNDED;
                break;
            case 'NOT_STARTED':
            case PaymentStatus.READY:
                if (lifecycleStatus === OrderStatus.PLACED && requiresKakaoPayPayment(order)) {
                    paymentStatus = PaymentStatus.UNPAID;
                }
                break;
            case 'REVIEW_REQUIRED':
                break;
            default:
                paymentStatus = payment.status as PaymentStatus;
        }
        const active = actor.memberStatus === MemberStatus.ACTIVE;
        const beforeShipping = this.canCancelOrder(order);
        const unpaidCancellation = this.canCancelUnopenedPayment(order, payment);
        const supportedRefund = payment.verifiedSuccess || payment.status === PaymentStatus.CANCELLED;
        return {
            ...order,
            orderNumber: order.orderNumber ?? this.orderNumber(order._id),
            lifecycleStatus:
                payment.status === PaymentStatus.CANCELLED && order.orderStatus === OrderStatus.PAUSE
                    ? OrderStatus.CANCELLED
                    : lifecycleStatus,
            paymentStatus,
            shopPhone:
                !manage && /^\+?[0-9 ()-]{6,40}$/.test(order.shopPhone ?? '')
                    ? order.shopPhone.replace(/[^+0-9]/g, '')
                    : undefined,
            paidAt: order.paidAt ?? payment.paidAt,
            paymentReference: actor.memberType === MemberType.ADMIN ? payment.paymentReference : undefined,
            paymentMethod: payment.paymentMethod,
            refundPending: Boolean(order.cancelRequestedAt && order.orderStatus !== OrderStatus.CANCELLED),
            canPay:
                active &&
                !manage &&
                !order.cancelRequestedAt &&
                (payment.checkoutAvailable ||
                    payment.status === PaymentStatus.PENDING ||
                    (payment.verifiedSuccess && lifecycleStatus === OrderStatus.PLACED)),
            canCancel:
                active &&
                (!manage || actor.memberType === MemberType.ADMIN) &&
                beforeShipping &&
                (Boolean(order.cancelRequestedAt) || supportedRefund || unpaidCancellation),
            canConfirmReceipt:
                active &&
                !manage &&
                (order.orderStatus === OrderStatus.PROCESS ||
                    (order.orderStatus === OrderStatus.CONFIRMED &&
                        order.fulfillmentStatus === FulfillmentStatus.DELIVERED)),
            canConfirmOrder:
                active &&
                !manage &&
                order.orderStatus === OrderStatus.PAUSE &&
                !requiresKakaoPayPayment(order) &&
                payment.status === 'NOT_STARTED',
            fulfillmentActions: manager ? this.fulfillmentActions(order) : [],
            orderItems: order.orderItems?.map((item) => ({
                ...item,
                currency: item.currency ?? order.currency ?? 'USD',
            })),
        };
    }

    private fulfillmentActions(order: Order): FulfillmentStatus[] {
        if (order.orderStatus !== OrderStatus.CONFIRMED || order.cancelRequestedAt) return [];
        const pickup = order.orderDeliveryType === OrderDeliveryType.PICKUP;
        switch (order.fulfillmentStatus) {
            case FulfillmentStatus.UNFULFILLED:
                return [FulfillmentStatus.PREPARING];
            case FulfillmentStatus.PREPARING:
                return [pickup ? FulfillmentStatus.READY_FOR_PICKUP : FulfillmentStatus.PACKED];
            case FulfillmentStatus.PACKED:
                return pickup ? [FulfillmentStatus.READY_FOR_PICKUP] : [FulfillmentStatus.SHIPPED];
            case FulfillmentStatus.SHIPPED:
                return [FulfillmentStatus.OUT_FOR_DELIVERY, FulfillmentStatus.DELIVERY_FAILED];
            case FulfillmentStatus.OUT_FOR_DELIVERY:
                return [FulfillmentStatus.DELIVERED, FulfillmentStatus.DELIVERY_FAILED];
            case FulfillmentStatus.DELIVERY_FAILED:
                return [FulfillmentStatus.OUT_FOR_DELIVERY];
            case FulfillmentStatus.READY_FOR_PICKUP:
                return [FulfillmentStatus.PICKED_UP];
            default:
                return [];
        }
    }

    public async updateFulfillment(memberId: ObjectId, input: FulfillmentUpdate): Promise<Order> {
        const actor = await this.orderActor(memberId);
        const order = await this.accessibleOrder(actor, input.orderId, true);
        if (!this.fulfillmentActions(order).includes(input.status))
            throw new ConflictException('This fulfillment transition is unavailable.');
        const now = new Date();
        const changes: Partial<Order> = { fulfillmentStatus: input.status };
        if (input.status === FulfillmentStatus.SHIPPED) {
            changes.carrierName = input.carrierName?.trim();
            changes.trackingNumber = input.trackingNumber?.trim();
            if (!changes.carrierName || !changes.trackingNumber)
                throw new BadRequestException('Enter the carrier and tracking number.');
            if (input.trackingUrl) {
                try {
                    const url = new URL(input.trackingUrl);
                    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
                    changes.trackingUrl = url.href;
                } catch {
                    throw new BadRequestException('Enter a valid carrier tracking URL.');
                }
            }
            if (input.estimatedDeliveryAt) {
                if (input.estimatedDeliveryAt < now) throw new BadRequestException('Enter a future delivery estimate.');
                changes.estimatedDeliveryAt = input.estimatedDeliveryAt;
            }
            changes.shippedAt = now;
        }
        if (input.status === FulfillmentStatus.DELIVERED) changes.deliveredAt = now;
        if (input.status === FulfillmentStatus.PICKED_UP) {
            changes.orderStatus = OrderStatus.COMPLETED;
            changes.completedAt = now;
        }
        const event = { type: OrderEventType[input.status], at: now, actorId: actor._id, actorRole: actor.memberType };
        const result = await this.orderModel
            .findOneAndUpdate(
                {
                    _id: order._id,
                    orderStatus: order.orderStatus,
                    fulfillmentStatus: order.fulfillmentStatus,
                    cancelRequestedAt: { $exists: false },
                },
                { $set: changes, $push: { history: event } },
                { new: true },
            )
            .exec();
        if (!result) throw new ConflictException('The order changed. Reload its current status.');
        await this.notifyOrder(result, event.type, actor._id);
        return this.getOrderDetails(memberId, input.orderId, true);
    }

    public async confirmReceipt(memberId: ObjectId, orderId: string): Promise<Order> {
        const actor = await this.orderActor(memberId);
        const order = await this.accessibleOrder(actor, orderId);
        const now = new Date();
        if (order.orderStatus === OrderStatus.PROCESS) {
            await this.updateOrder(memberId, { _id: order._id, orderStatus: OrderStatus.FINISHED });
        } else {
            const result = await this.orderModel
                .findOneAndUpdate(
                    {
                        _id: order._id,
                        orderStatus: OrderStatus.CONFIRMED,
                        fulfillmentStatus: FulfillmentStatus.DELIVERED,
                    },
                    {
                        $set: { orderStatus: OrderStatus.COMPLETED, completedAt: now },
                        $push: {
                            history: {
                                type: OrderEventType.COMPLETED,
                                at: now,
                                actorId: memberId,
                                actorRole: actor.memberType,
                            },
                        },
                    },
                    { new: true },
                )
                .exec();
            if (!result) throw new ConflictException('Only a delivered order can be marked as received.');
        }
        return this.getOrderDetails(memberId, orderId, false);
    }

    private canCancelOrder(order: Order): boolean {
        return (
            [OrderStatus.PLACED, OrderStatus.PAUSE, OrderStatus.CONFIRMED].includes(order.orderStatus) &&
            (!order.fulfillmentStatus ||
                [
                    FulfillmentStatus.UNFULFILLED,
                    FulfillmentStatus.PREPARING,
                    FulfillmentStatus.PACKED,
                    FulfillmentStatus.READY_FOR_PICKUP,
                ].includes(order.fulfillmentStatus))
        );
    }

    public async cancelOrder(memberId: ObjectId, orderId: string, manage: boolean): Promise<Order> {
        const actor = await this.orderActor(memberId);
        if (manage && actor.memberType !== MemberType.ADMIN)
            throw new ForbiddenException('Only an administrator can cancel a managed order.');
        let order = await this.accessibleOrder(actor, orderId, manage);
        if (order.orderStatus === OrderStatus.CANCELLED) return this.getOrderDetails(memberId, orderId, manage);
        if (!this.canCancelOrder(order))
            throw new ConflictException('This order requires the support or return process.');
        const payment = await this.paymentService.inspectOrderPayment(order);
        const refund =
            payment.verifiedSuccess ||
            payment.status === PaymentStatus.CANCELLED ||
            Boolean(order.cancelRequiresRefund);
        if (!refund && !this.canCancelUnopenedPayment(order, payment))
            throw new ConflictException('Check the payment status before cancelling this order.');
        if (!order.cancelRequestedAt) {
            const claimed = await this.orderModel
                .findOneAndUpdate(
                    {
                        _id: order._id,
                        orderStatus: order.orderStatus,
                        fulfillmentStatus: order.fulfillmentStatus ?? { $exists: false },
                        cancelRequestedAt: { $exists: false },
                        ...(!refund ? { paymentOpenedAt: { $exists: false } } : {}),
                    },
                    {
                        $set: {
                            cancelRequestedAt: new Date(),
                            cancelRequestedBy: memberId,
                            cancelRequesterRole: actor.memberType,
                            cancelRequiresRefund: refund,
                        },
                    },
                    { new: true },
                )
                .lean()
                .exec();
            if (!claimed) throw new ConflictException('The order changed. Reload its current status.');
            order = claimed;
        }
        if (refund) {
            const updated =
                payment.status === PaymentStatus.CANCELLED
                    ? payment
                    : await this.paymentService.refundManagedOrder(order);
            if (updated.status === PaymentStatus.CANCELLED) await this.finishCancellation(order, updated);
        } else {
            await this.finishCancellation(order);
        }
        return this.getOrderDetails(memberId, orderId, manage);
    }

    private canCancelUnopenedPayment(order: Order, payment: OrderPayment): boolean {
        return (
            !order.paymentOpenedAt &&
            ['NOT_STARTED', PaymentStatus.READY, PaymentStatus.FAILED].includes(payment.status)
        );
    }

    private async completeOrderRefund(order: Order): Promise<OrderPayment> {
        const payment = await this.paymentService.refundManagedOrder(order);
        if (payment.status === PaymentStatus.CANCELLED) {
            return { ...payment, order: await this.finishCancellation(order, payment) };
        }
        return { ...payment, order, cancellationPending: true, checkoutAvailable: false };
    }

    private async finishCancellation(order: Order, payment?: OrderPayment): Promise<Order> {
        const now = new Date();
        const history: OrderEvent[] = [
            {
                type: OrderEventType.CANCELLED,
                at: now,
                actorId: order.cancelRequestedBy,
                actorRole: order.cancelRequesterRole,
            },
        ];
        if (payment?.cancelledAt) history.unshift({ type: OrderEventType.REFUND_COMPLETED, at: payment.cancelledAt });
        const cancelled = await this.orderModel.db.transaction(async (session) => {
            const result = await this.orderModel
                .findOneAndUpdate(
                    { _id: order._id, orderStatus: order.orderStatus, cancelRequestedAt: order.cancelRequestedAt },
                    {
                        $set: {
                            orderStatus: OrderStatus.CANCELLED,
                            fulfillmentStatus: FulfillmentStatus.CANCELLED,
                            cancelledAt: now,
                        },
                        $unset: { cancelRequestedAt: 1 },
                        $push: { history: { $each: history } },
                    },
                    { new: true, session },
                )
                .exec();
            if (result && order.confirmedEffects) await this.applyInventoryAndPoints(order, session, true);
            return result;
        });
        if (!cancelled) return this.orderModel.findById(order._id).exec();
        await this.notifyOrder(cancelled, OrderEventType.CANCELLED);
        if (payment) await this.notifyOrder(cancelled, OrderEventType.REFUND_COMPLETED);
        return cancelled;
    }

    private async notifyOrder(order: Order, event: OrderEventType, actorId?: ObjectId): Promise<void> {
        const notification = {
            [OrderEventType.PAYMENT_RECEIVED]: [NotificationType.ORDER_PAYMENT_RECEIVED, 'Payment received'],
            [OrderEventType.PACKED]: [NotificationType.ORDER_PACKED, 'Order packed'],
            [OrderEventType.SHIPPED]: [NotificationType.ORDER_SHIPPED, 'Order shipped'],
            [OrderEventType.OUT_FOR_DELIVERY]: [NotificationType.ORDER_OUT_FOR_DELIVERY, 'Out for delivery'],
            [OrderEventType.DELIVERED]: [NotificationType.ORDER_DELIVERED, 'Order delivered'],
            [OrderEventType.CANCELLED]: [NotificationType.ORDER_CANCELLED, 'Order cancelled'],
            [OrderEventType.REFUND_COMPLETED]: [NotificationType.ORDER_REFUND_COMPLETED, 'Refund completed'],
        }[event];
        if (!notification || !this.notificationService) return;
        const [notificationType, notificationTitle] = notification as [NotificationType, string];
        const authorId = actorId ? new Types.ObjectId(String(actorId)) : undefined;
        for (const receiver of new Set([String(order.memberId), String(order.shopId)])) {
            await this.notificationService.createNotification({
                notificationType,
                notificationGroup: NotificationGroup.ORDER,
                notificationTitle,
                notificationDesc: order.orderNumber ?? this.orderNumber(order._id),
                authorId,
                receiverId: new Types.ObjectId(receiver),
                orderId: new Types.ObjectId(String(order._id)),
            });
        }
    }
}
