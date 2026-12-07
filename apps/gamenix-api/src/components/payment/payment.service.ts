import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, ObjectId, PipelineStage, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import { Order } from '../../libs/dto/order/order';
import { OrderItem } from '../../libs/dto/order-item/order-item';
import { Product } from '../../libs/dto/product/product';
import { Member } from '../../libs/dto/member/member';
import { OrderPayment, PaymentCheckout } from '../../libs/dto/payment/payment';
import { PortonePayment, PortoneService } from './portone.service';
import { PaymentRecord } from '../../libs/schemas/Payment.model';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { OrderStatus } from '../../libs/enums/order.enum';
import { PaymentStatus } from '../../libs/enums/payment.enum';

export function requiresKakaoPayPayment(order: Order): boolean {
    return order.currency === 'KRW' && order.orderTotal !== 0;
}

/** Shared saved-order validation and owner-only payment projection. Provider calls stay in the PortOne service. */
@Injectable()
export class PaymentService {
    constructor(
        @InjectModel('Payment') private readonly paymentModel: Model<PaymentRecord>,
        @InjectModel('Order') private readonly orderModel: Model<Order>,
        @InjectModel('OrderItem') private readonly orderItemModel: Model<OrderItem>,
        @InjectModel('Member') private readonly memberModel: Model<Member>,
        @InjectModel('Product') private readonly productModel: Model<Product>,
        private readonly portone: PortoneService,
    ) {}

    public async getPayableOrder(memberId: ObjectId, orderId: string): Promise<Order> {
        const order = await this.getOwnedOrder(memberId, orderId);
        if (!this.isAwaitingPayment(order))
            throw new ConflictException('Only a saved awaiting-confirmation order can start payment');
        await this.requireActiveMembers(order);
        order.orderItems = await this.assertOrderAmounts(order);
        const legacy = await this.findHistoricalPayment(order);
        if (legacy) throw new ConflictException('This order has historical payment records; manual review is required');
        return order;
    }

    public async getOrderPayment(memberId: ObjectId, orderId: string): Promise<OrderPayment> {
        const order = await this.getOwnedOrder(memberId, orderId);
        return this.inspectOrderPayment(order);
    }

    public async prepareOrderPayment(memberId: ObjectId, orderId: string): Promise<PaymentCheckout> {
        this.portone.requireConfiguration();
        const order = await this.getPayableOrder(memberId, orderId);
        await this.portone.requireTestChannel();
        await this.requireUniqueIndexes();

        const paymentId = this.paymentId(order);
        let attempt: PaymentRecord;
        try {
            attempt = await this.paymentModel
                .findOneAndUpdate(
                    { orderId: order._id },
                    {
                        $setOnInsert: {
                            provider: 'PORTONE',
                            orderId: order._id,
                            memberId: order.memberId,
                            shopId: order.shopId,
                            paymentId,
                            totalAmount: order.orderTotal,
                            currency: 'KRW',
                            orderName: 'Gamenix365 order',
                            storeId: this.portone.storeId,
                            channelKey: this.portone.channelKey,
                            customData: randomUUID(),
                            status: PaymentStatus.READY,
                            verifiedSuccess: false,
                        },
                    },
                    { upsert: true, new: true, runValidators: true },
                )
                .lean()
                .exec();
        } catch (error) {
            if (error.code !== 11000) throw error;
            attempt = await this.findPayment(order);
        }
        this.requireCurrentAttempt(order, attempt);
        if (!this.canOpenCheckout(attempt)) throw new ConflictException('Check your saved payment status.');
        const existing = await this.portone.getPayment(attempt.paymentId);
        if (existing && !['READY', 'FAILED'].includes(existing.status)) {
            await this.syncPayment(order, attempt, existing);
            throw new ConflictException('Check your saved payment status.');
        }
        await this.portone.preRegister(attempt.paymentId, attempt.totalAmount);
        const access = await this.orderModel
            .updateOne(
                { _id: order._id, orderStatus: order.orderStatus, cancelRequestedAt: { $exists: false } },
                { $set: { paymentOpenedAt: new Date() } },
            )
            .exec();
        if (!access.matchedCount) throw new ConflictException('Check your saved payment status.');
        return {
            paymentId: attempt.paymentId,
            totalAmount: attempt.totalAmount,
            orderName: attempt.orderName,
            storeId: attempt.storeId,
            channelKey: attempt.channelKey,
            checkoutToken: attempt.customData,
        };
    }

    public async verifyOrderPayment(memberId: ObjectId, orderId: string): Promise<OrderPayment> {
        const order = await this.getOwnedOrder(memberId, orderId);
        const attempt = await this.findPayment(order);
        if (!attempt) return this.inspectOrderPayment(order);
        if (!this.isCurrentAttempt(order, attempt)) return this.paymentStatus(order, attempt);
        this.requireCurrentAttempt(order, attempt);
        return this.syncPayment(order, attempt, await this.portone.getPayment(attempt.paymentId));
    }

    public async reconcileWebhookPayment(paymentId: string): Promise<OrderPayment | undefined> {
        const attempt = await this.paymentModel.findOne({ paymentId, provider: 'PORTONE' }).lean().exec();
        if (!attempt) return;
        const order = await this.getOwnedOrder(attempt.memberId, String(attempt.orderId));
        this.requireCurrentAttempt(order, attempt);
        const payment = await this.portone.getPayment(paymentId);
        if (!payment) throw new ServiceUnavailableException('Payment verification is pending.');
        return this.syncPayment(order, attempt, payment);
    }

    public async refundManagedOrder(order: Order): Promise<OrderPayment> {
        if (!order.cancelRequestedAt) throw new ConflictException('Cancellation must be requested first.');
        const attempt = await this.findPayment(order);
        this.requireCurrentAttempt(order, attempt);
        if (attempt.status === PaymentStatus.CANCELLED) return this.paymentStatus(order, attempt);
        const providerPayment = await this.portone.getPayment(attempt.paymentId);
        const verified = await this.syncPayment(order, attempt, providerPayment);
        if (
            providerPayment?.status !== 'PAID' ||
            !verified.verifiedSuccess ||
            providerPayment.cancellations?.some(({ status }) => status === 'REQUESTED' || status === 'SUCCEEDED')
        ) {
            return verified;
        }
        const fresh = await this.findPayment(order);
        if (!this.hasVerifiedCapture(fresh)) return this.paymentStatus(order, fresh);
        const now = new Date();
        // Let any in-flight PortOne request reach its deadline before retrying the same refund.
        if (
            fresh.cancellationRequestedAt &&
            now.getTime() - new Date(fresh.cancellationRequestedAt).getTime() < 65_000
        ) {
            return this.paymentStatus(order, fresh);
        }
        const claimed = await this.paymentModel
            .findOneAndUpdate(
                {
                    orderId: order._id,
                    paymentId: attempt.paymentId,
                    status: PaymentStatus.PAID,
                    __v: fresh.__v ?? 0,
                },
                { $set: { cancellationRequestedAt: now }, $inc: { __v: 1 } },
                { new: true },
            )
            .lean()
            .exec();
        if (!claimed) return this.inspectOrderPayment(order);
        await this.portone.cancelPayment(claimed.paymentId, claimed.totalAmount, 'Order cancellation');
        return this.syncPayment(order, claimed, await this.portone.getPayment(claimed.paymentId));
    }

    private async syncPayment(
        order: Order,
        attempt: PaymentRecord,
        payment: PortonePayment | null,
    ): Promise<OrderPayment> {
        if (!payment || attempt.status === PaymentStatus.CANCELLED) return this.paymentStatus(order, attempt);
        if (payment.status === 'READY' && !attempt.transactionId) return this.paymentStatus(order, attempt);
        let data: Partial<PaymentRecord> = { status: PaymentStatus.PENDING, verifiedSuccess: false };
        if (payment.status === 'PAID' || payment.status === 'CANCELLED' || payment.status === 'PARTIAL_CANCELLED') {
            this.assertProviderPayment(attempt, payment);
        }
        if (payment.status === 'PAID') {
            this.portone.verifyPaid(payment, attempt.totalAmount);
            if (attempt.transactionId && attempt.transactionId !== payment.transactionId) {
                throw new ConflictException('The payment could not be verified for this order.');
            }
            data = {
                status: PaymentStatus.PAID,
                verifiedSuccess: true,
                paidAt: new Date(payment.paidAt),
                transactionId: payment.transactionId,
                paymentMethod: this.portone.toPaymentMethod(payment),
            };
        } else if (payment.status === 'CANCELLED' && payment.amount?.cancelled === attempt.totalAmount) {
            data = {
                status: PaymentStatus.CANCELLED,
                verifiedSuccess: false,
                cancelledAt:
                    payment.cancelledAt && Number.isFinite(Date.parse(payment.cancelledAt))
                        ? new Date(payment.cancelledAt)
                        : new Date(),
            };
        } else if (payment.status === 'FAILED' && !attempt.transactionId) {
            data.status = PaymentStatus.FAILED;
        }
        const saved = await this.paymentModel
            .findOneAndUpdate(
                { orderId: attempt.orderId, paymentId: attempt.paymentId, __v: attempt.__v ?? 0 },
                { $set: data, $inc: { __v: 1 } },
                { new: true, runValidators: true },
            )
            .lean()
            .exec();
        return this.paymentStatus(order, saved ?? (await this.findPayment(order)));
    }

    private assertProviderPayment(attempt: PaymentRecord, payment: PortonePayment): void {
        let checkoutToken: unknown;
        try {
            checkoutToken = JSON.parse(payment.customData ?? '{}')?.checkoutToken;
        } catch {}
        if (
            payment.id !== attempt.paymentId ||
            payment.storeId !== attempt.storeId ||
            payment.channel?.key !== attempt.channelKey ||
            payment.channel?.type !== 'TEST' ||
            payment.channel?.pgProvider !== 'KAKAOPAY' ||
            payment.currency !== 'KRW' ||
            payment.amount?.total !== attempt.totalAmount ||
            checkoutToken !== attempt.customData
        ) {
            throw new ConflictException('The payment could not be verified for this order.');
        }
    }

    public async getConfirmableKakaoPayOrderIds(orders: Order[]): Promise<Set<string>> {
        const candidates = orders.filter(
            (order) => order.orderStatus === OrderStatus.PAUSE && requiresKakaoPayPayment(order),
        );
        if (!candidates.length) return new Set();
        const attempts = await this.paymentModel
            .find({ orderId: { $in: candidates.map((order) => order._id) } })
            .lean()
            .exec();
        const byOrder = new Map(attempts.map((attempt) => [String(attempt.orderId), attempt]));
        return new Set(
            candidates
                .filter((order) => this.canStartProcessing(order, byOrder.get(String(order._id))))
                .map((order) => String(order._id)),
        );
    }

    public async claimOrderProcessing(order: Order, session: ClientSession): Promise<void> {
        const attempt = await this.paymentModel
            .findOne({ orderId: order._id, memberId: order.memberId })
            .session(session)
            .lean()
            .exec();
        if (!this.canStartProcessing(order, attempt)) {
            throw new ConflictException('Verify your KakaoPay payment before confirming this order.');
        }

        // The cancellation claim writes this same record, so only one operation can win.
        const claim = await this.paymentModel
            .updateOne(
                {
                    orderId: attempt.orderId,
                    status: PaymentStatus.PAID,
                    verifiedSuccess: true,
                    processingStartedAt: { $exists: false },
                    cancellationRequestedAt: { $exists: false },
                    __v: attempt.__v ?? 0,
                },
                { $set: { processingStartedAt: new Date() }, $inc: { __v: 1 } },
                { session },
            )
            .exec();
        if (!claim.modifiedCount)
            throw new ConflictException('Verify your KakaoPay payment before confirming this order.');
    }

    private canStartProcessing(order: Order, attempt?: PaymentRecord): boolean {
        return (
            Number.isSafeInteger(order.orderTotal) &&
            order.orderTotal > 0 &&
            this.isCurrentAttempt(order, attempt) &&
            this.hasVerifiedCapture(attempt) &&
            !attempt.cancellationRequestedAt &&
            !attempt.cancelledAt &&
            !attempt.processingStartedAt
        );
    }

    public async getOwnedOrder(memberId: ObjectId | Types.ObjectId, orderId: string): Promise<Order> {
        if (!/^[a-f\d]{24}$/i.test(String(memberId)) || !/^[a-f\d]{24}$/i.test(orderId)) {
            throw new BadRequestException('Invalid order reference');
        }
        const order = await this.orderModel
            .findOne({
                _id: new Types.ObjectId(orderId),
                memberId: new Types.ObjectId(String(memberId)),
            })
            .lean()
            .exec();
        if (!order) throw new NotFoundException('Order not found');
        return order;
    }

    public async requireActiveMembers(order: Order): Promise<void> {
        const buyer = await this.memberModel.exists({ _id: order.memberId, memberStatus: MemberStatus.ACTIVE }).exec();
        const shop = await this.memberModel
            .exists({ _id: order.shopId, memberType: MemberType.SHOP, memberStatus: MemberStatus.ACTIVE })
            .exec();
        if (!buyer || !shop) throw new ForbiddenException('An active buyer and shop are required');
    }

    private async assertOrderAmounts(order: Order): Promise<OrderItem[]> {
        if (
            order.currency !== 'KRW' ||
            !Number.isSafeInteger(order.orderTotal) ||
            order.orderTotal <= 0 ||
            !Number.isSafeInteger(order.orderDelivery) ||
            order.orderDelivery < 0
        ) {
            throw new BadRequestException('Only valid saved KRW orders can start payment');
        }
        const items = await this.orderItemModel.find({ orderId: order._id }).lean().exec();
        if (
            !items.length ||
            items.some(
                (item) =>
                    item.currency !== 'KRW' ||
                    !Number.isSafeInteger(item.itemPrice) ||
                    item.itemPrice < 0 ||
                    !Number.isSafeInteger(item.itemQuantity) ||
                    item.itemQuantity < 1 ||
                    !Number.isSafeInteger(item.itemPrice * item.itemQuantity),
            )
        ) {
            throw new BadRequestException('Order item snapshots are incomplete');
        }
        const subtotal = items.reduce((total, item) => total + item.itemPrice * item.itemQuantity, 0);
        if (
            !Number.isSafeInteger(subtotal) ||
            subtotal + order.orderDelivery !== order.orderTotal ||
            (order.orderSubtotal != null && order.orderSubtotal !== subtotal)
        ) {
            throw new BadRequestException('Order total does not match its saved item snapshots');
        }
        const ids = [...new Set(items.map((item) => String(item.productId)))];
        const products = await this.productModel
            .find({ _id: { $in: ids } })
            .lean()
            .exec();
        if (
            products.length !== ids.length ||
            products.some((product) => String(product.memberId) !== String(order.shopId))
        ) {
            throw new BadRequestException('All order products must belong to the saved shop');
        }
        return items;
    }

    private findPayment(order: Order) {
        return this.paymentModel.findOne({ orderId: order._id }).lean().exec();
    }

    private paymentId(order: Order): string {
        return `gamenix-portone-v2-${order._id}`;
    }

    private isCurrentAttempt(order: Order, attempt?: PaymentRecord): boolean {
        return Boolean(
            attempt &&
            attempt.provider === 'PORTONE' &&
            attempt.paymentId === this.paymentId(order) &&
            String(attempt.orderId) === String(order._id) &&
            String(attempt.memberId) === String(order.memberId) &&
            String(attempt.shopId) === String(order.shopId) &&
            attempt.totalAmount === order.orderTotal &&
            attempt.currency === order.currency &&
            attempt.storeId &&
            attempt.channelKey &&
            attempt.customData,
        );
    }

    private requireCurrentAttempt(order: Order, attempt?: PaymentRecord): void {
        if (
            !this.isCurrentAttempt(order, attempt) ||
            attempt.storeId !== this.portone.storeId ||
            attempt.channelKey !== this.portone.channelKey
        ) {
            throw new ConflictException('This saved payment requires assistance. Contact support before paying again.');
        }
    }

    private hasVerifiedCapture(attempt?: PaymentRecord): boolean {
        return (
            attempt?.status === PaymentStatus.PAID &&
            attempt.verifiedSuccess === true &&
            Boolean(attempt.transactionId && attempt.paidAt && Number.isFinite(new Date(attempt.paidAt).getTime()))
        );
    }

    private canOpenCheckout(attempt: PaymentRecord): boolean {
        return (
            [PaymentStatus.READY, PaymentStatus.FAILED].includes(attempt.status) &&
            !attempt.transactionId &&
            !attempt.cancellationRequestedAt &&
            !attempt.processingStartedAt
        );
    }

    private paymentStatus(order: Order, attempt?: PaymentRecord): OrderPayment {
        const current = this.isCurrentAttempt(order, attempt);
        return {
            order,
            paidAt: current ? attempt.paidAt : undefined,
            cancelledAt: current ? attempt.cancelledAt : undefined,
            paymentReference: attempt?.paymentId,
            paymentMethod: current ? attempt.paymentMethod : undefined,
            status: attempt ? (current ? attempt.status : 'REVIEW_REQUIRED') : 'NOT_STARTED',
            verifiedSuccess: current && this.hasVerifiedCapture(attempt),
            cancellationPending:
                current &&
                Boolean(
                    (order.cancelRequestedAt || attempt.cancellationRequestedAt) &&
                    attempt.status !== PaymentStatus.CANCELLED,
                ),
            checkoutAvailable:
                this.portone.checkoutConfigured &&
                this.isAwaitingPayment(order) &&
                requiresKakaoPayPayment(order) &&
                (!attempt || (current && this.canOpenCheckout(attempt))),
        };
    }

    private isAwaitingPayment(order: Order): boolean {
        return !order.cancelRequestedAt && [OrderStatus.PLACED, OrderStatus.PAUSE].includes(order.orderStatus);
    }

    private findHistoricalPayment(order: Order) {
        return this.paymentModel.db
            .collection('payments')
            .findOne({ orderId: { $in: [order._id, String(order._id)] } }, { projection: { paymentId: 1 } });
    }

    public async inspectOrderPayment(order: Order): Promise<OrderPayment> {
        const attempt = await this.findPayment(order);
        const historical = !attempt && !order.checkoutFingerprint && (await this.findHistoricalPayment(order));
        return this.paymentWithHistory(order, attempt, historical || undefined);
    }

    public async inspectOrderPayments(orders: Order[]): Promise<OrderPayment[]> {
        if (!orders.length) return [];
        const attempts = await this.paymentModel
            .find({ orderId: { $in: orders.map(({ _id }) => _id) } })
            .lean()
            .exec();
        const byOrder = new Map(attempts.map((attempt) => [String(attempt.orderId), attempt]));
        const legacyIds = orders
            .filter((order) => !order.checkoutFingerprint && !byOrder.has(String(order._id)))
            .flatMap(({ _id }) => [_id, String(_id)]);
        const historical = legacyIds.length
            ? await this.paymentModel.db
                  .collection('payments')
                  .find({ orderId: { $in: legacyIds } }, { projection: { orderId: 1, paymentId: 1 } })
                  .toArray()
            : [];
        const historyByOrder = new Map(historical.map((entry) => [String(entry.orderId), entry]));
        return orders.map((order) =>
            this.paymentWithHistory(order, byOrder.get(String(order._id)), historyByOrder.get(String(order._id))),
        );
    }

    private paymentWithHistory(
        order: Order,
        attempt?: PaymentRecord,
        historical?: { _id: unknown; paymentId?: unknown },
    ): OrderPayment {
        const status = this.paymentStatus(order, attempt);
        if (!historical) return status;
        return {
            ...status,
            status: 'REVIEW_REQUIRED',
            checkoutAvailable: false,
            paymentReference: typeof historical.paymentId === 'string' ? historical.paymentId : undefined,
        };
    }

    public orderPaymentFilter(status?: PaymentStatus, awaiting = false, cancelled = false): PipelineStage[] {
        if (!status && !awaiting && !cancelled) return [];
        const candidate = {
            currency: 'KRW',
            orderTotal: { $gt: 0 },
            orderStatus: { $in: [OrderStatus.PLACED, OrderStatus.PAUSE] },
        };
        const unpaid = {
            ...candidate,
            $or: [{ 'payment.0': { $exists: false } }, { 'payment.status': PaymentStatus.READY }],
        };
        const match = awaiting
            ? {
                  ...candidate,
                  $or: [
                      { 'payment.0': { $exists: false } },
                      { 'payment.status': { $in: [PaymentStatus.READY, PaymentStatus.PENDING, PaymentStatus.FAILED] } },
                  ],
              }
            : status === PaymentStatus.UNPAID
              ? unpaid
              : { 'payment.status': status === PaymentStatus.REFUNDED ? PaymentStatus.CANCELLED : status };
        return [
            {
                $lookup: {
                    from: 'kakaoPayPayments',
                    localField: '_id',
                    foreignField: 'orderId',
                    as: 'payment',
                    let: {
                        buyer: '$memberId',
                        shop: '$shopId',
                        total: '$orderTotal',
                        currency: '$currency',
                        orderId: '$_id',
                    },
                    pipeline: [
                        {
                            $match: {
                                provider: 'PORTONE',
                                $expr: {
                                    $and: [
                                        { $eq: ['$memberId', '$$buyer'] },
                                        { $eq: ['$shopId', '$$shop'] },
                                        { $eq: ['$totalAmount', '$$total'] },
                                        { $eq: ['$currency', '$$currency'] },
                                        {
                                            $eq: [
                                                '$paymentId',
                                                { $concat: ['gamenix-portone-v2-', { $toString: '$$orderId' }] },
                                            ],
                                        },
                                    ],
                                },
                            },
                        },
                        { $project: { status: 1 } },
                    ],
                },
            },
            ...(awaiting || status === PaymentStatus.UNPAID
                ? [
                      {
                          $lookup: {
                              from: 'payments',
                              let: { orderId: '$_id' },
                              as: 'historicalPayment',
                              pipeline: [
                                  {
                                      $match: {
                                          $expr: { $in: ['$orderId', ['$$orderId', { $toString: '$$orderId' }]] },
                                      },
                                  },
                                  { $limit: 1 },
                                  { $project: { _id: 1 } },
                              ],
                          },
                      } as PipelineStage,
                      { $match: { 'historicalPayment.0': { $exists: false } } },
                      { $unset: 'historicalPayment' },
                  ]
                : []),
            ...(status || awaiting ? [{ $match: match }] : []),
            ...(cancelled
                ? [
                      {
                          $match: {
                              $or: [
                                  { orderStatus: OrderStatus.CANCELLED },
                                  { orderStatus: OrderStatus.PAUSE, 'payment.status': PaymentStatus.CANCELLED },
                              ],
                          },
                      },
                  ]
                : []),
            { $unset: 'payment' },
        ];
    }

    public async requireUniqueIndexes(): Promise<void> {
        let indexes;
        try {
            indexes = await this.paymentModel.collection.listIndexes().toArray();
        } catch {
            throw new ServiceUnavailableException('Payment unique indexes are unavailable; checkout was not started');
        }
        for (const key of ['orderId', 'paymentId']) {
            if (
                !indexes.some(
                    (index) =>
                        index.unique === true &&
                        !index.sparse &&
                        !index.partialFilterExpression &&
                        Object.keys(index.key).length === 1 &&
                        index.key[key] === 1,
                )
            ) {
                throw new ServiceUnavailableException(
                    'Payment unique indexes are unavailable; checkout was not started',
                );
            }
        }
    }
}
