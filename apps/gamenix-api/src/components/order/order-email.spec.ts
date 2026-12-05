import { Types } from 'mongoose';
import { OrderService } from './order.service';
import { FulfillmentStatus, OrderDeliveryType, OrderStatus } from '../../libs/enums/order.enum';
import { ProductStatus, ProductType } from '../../libs/enums/product.enum';

const query = (read: () => any) => ({
    select: jest.fn().mockReturnThis(),
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn(async () => read()),
});

describe('Petora order invoice hooks and original order behavior', () => {
    const buyerId = new Types.ObjectId();
    const shopId = new Types.ObjectId();
    const orderId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    let orders: any;
    let items: any;
    let products: any;
    let members: any;
    let memberService: any;
    let email: any;
    let payment: any;
    const session = {};
    let service: OrderService;
    let targetOrder: any;
    let product: any;

    beforeEach(() => {
        targetOrder = {
            _id: orderId,
            memberId: buyerId,
            shopId,
            orderStatus: OrderStatus.PAUSE,
            orderTotal: 85,
            orderDelivery: 5,
            orderDeliveryType: OrderDeliveryType.DELIVERY,
            orderAddress: '123 Gaming Street',
        };
        product = {
            _id: productId,
            memberId: shopId,
            productName: 'Keyboard',
            productType: ProductType.KEYBOARD,
            productStatus: ProductStatus.PROCESS,
            productPrice: 20000,
            currency: 'KRW',
            productLeftCount: 10,
        };
        orders = {
            db: {
                transaction: jest.fn(async (work) => {
                    const original = { ...targetOrder };
                    try {
                        return await work(session);
                    } catch (error) {
                        targetOrder = original;
                        throw error;
                    }
                }),
            },
            create: jest.fn(async ([input]) => {
                targetOrder = { ...targetOrder, ...input };
                return [targetOrder];
            }),
            findById: jest.fn(() => query(() => targetOrder)),
            findOne: jest.fn(() => query(() => ({ ...targetOrder }))),
            findOneAndUpdate: jest.fn((search, update) =>
                query(() => {
                    targetOrder = {
                        ...targetOrder,
                        ...update.$set,
                        ...(update.orderStatus ? { orderStatus: update.orderStatus } : {}),
                    };
                    if (update.$push?.history)
                        targetOrder.history = [
                            ...(targetOrder.history ?? []),
                            ...(update.$push.history.$each ?? [update.$push.history]),
                        ];
                    for (const key of Object.keys(update.$unset ?? {})) delete targetOrder[key];
                    return { ...targetOrder };
                }),
            ),
        };
        items = {
            insertMany: jest.fn(async (input) => input),
            find: jest.fn(() => query(() => [{ productId, itemQuantity: 2, itemPrice: 20000 }])),
        };
        products = {
            find: jest.fn(() => query(() => [product])),
            findOneAndUpdate: jest.fn(() => query(() => product)),
        };
        members = {
            findOne: jest.fn(() => query(() => ({ _id: buyerId, memberType: 'USER' }))),
            exists: jest.fn(() => query(() => ({ _id: buyerId }))),
            findById: jest.fn(() => query(() => ({ memberEmail: 'buyer@example.test' }))),
        };
        memberService = { memberStatsEditor: jest.fn(async () => ({ _id: buyerId })) };
        email = { sendOrderInvoice: jest.fn(async () => true) };
        payment = { claimOrderProcessing: jest.fn(async () => undefined) };
        service = new OrderService(orders, items, products, members, memberService, email, payment);
    });

    it.each([
        [OrderDeliveryType.PICKUP, ProductType.KEYBOARD, 2, 0, 40000],
        [OrderDeliveryType.DELIVERY, ProductType.KEYBOARD, 2, 30000, 70000],
        [OrderDeliveryType.DELIVERY, ProductType.KEYBOARD, 3, 0, 60000],
        [OrderDeliveryType.DELIVERY, ProductType.CHAIR, 2, 50000, 90000],
    ])(
        'preserves %s/%s shipping and totals, then emails the buyer an invoice',
        async (type, category, quantity, fee, total) => {
            product.productType = category;
            email.sendOrderInvoice.mockImplementation(async () => {
                expect(items.insertMany).toHaveBeenCalledTimes(1);
                return true;
            });
            const result = await service.createOrder(buyerId as any, {
                orderDeliveryType: type as OrderDeliveryType,
                orderAddress: type === OrderDeliveryType.DELIVERY ? '123 Gaming Street' : undefined,
                orderItems: [{ productId: productId as any, itemQuantity: quantity as number }],
            });
            expect(result).toMatchObject({
                memberId: buyerId,
                shopId,
                orderDelivery: fee,
                orderTotal: total,
                orderStatus: OrderStatus.PLACED,
            });
            expect(email.sendOrderInvoice).toHaveBeenCalledWith('buyer@example.test', result, [
                { name: 'Keyboard', quantity, price: 20000 },
            ]);
            expect(products.findOneAndUpdate).not.toHaveBeenCalled();
            expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
        },
    );

    it.each([
        [49999, 1, OrderDeliveryType.DELIVERY, ProductType.KEYBOARD, 30000],
        [50000, 1, OrderDeliveryType.DELIVERY, ProductType.KEYBOARD, 0],
        [75000, 1, OrderDeliveryType.DELIVERY, ProductType.CHAIR, 0],
        [49999, 1, OrderDeliveryType.DELIVERY, ProductType.DESK, 50000],
        [50000, 1, OrderDeliveryType.DELIVERY, ProductType.DESK, 0],
        [24999, 2, OrderDeliveryType.DELIVERY, ProductType.KEYBOARD, 30000],
        [25000, 2, OrderDeliveryType.DELIVERY, ProductType.CHAIR, 0],
        [49999, 1, OrderDeliveryType.PICKUP, ProductType.CHAIR, 0],
    ])('calculates native KRW %i × %i %s/%s with shipping %i', async (price, quantity, type, category, fee) => {
        product.productPrice = price;
        product.productType = category;
        const result = await service.createOrder(
            buyerId as any,
            {
                orderDeliveryType: type,
                orderAddress: 'Seoul',
                orderItems: [{ productId: productId as any, itemQuantity: quantity }],
                orderTotal: 1,
                orderDelivery: 0,
                currency: 'USD',
            } as any,
        );
        expect(result).toMatchObject({
            currency: 'KRW',
            orderSubtotal: price * quantity,
            orderDelivery: fee,
            orderTotal: price * quantity + fee,
        });
        expect(items.insertMany).toHaveBeenCalledWith(
            [expect.objectContaining({ currency: 'KRW', itemPrice: price, itemQuantity: quantity })],
            { session },
        );
        expect(products.findOneAndUpdate).not.toHaveBeenCalled();
        expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
    });

    it('combines multiple products and quantities before applying the free-delivery threshold', async () => {
        const desk = { ...product, _id: new Types.ObjectId(), productPrice: 15000, productType: ProductType.DESK };
        products.find.mockReturnValue(query(() => [product, desk]));
        const result = await service.createOrder(buyerId as any, {
            orderDeliveryType: OrderDeliveryType.DELIVERY,
            orderAddress: 'Seoul',
            orderItems: [
                { productId: productId as any, itemQuantity: 1 },
                { productId: desk._id as any, itemQuantity: 2 },
            ],
        });
        expect(result).toMatchObject({ currency: 'KRW', orderSubtotal: 50000, orderDelivery: 0, orderTotal: 50000 });
        expect(items.insertMany).toHaveBeenCalledTimes(1);
        expect(items.insertMany).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({ productId: desk._id, currency: 'KRW', itemPrice: 15000, itemQuantity: 2 }),
            ]),
            { session },
        );
    });

    it('charges the furniture fee once for mixed orders below the free-delivery threshold', async () => {
        const desk = { ...product, _id: new Types.ObjectId(), productPrice: 12000, productType: ProductType.DESK };
        products.find.mockReturnValue(query(() => [product, desk]));
        const result = await service.createOrder(buyerId as any, {
            orderDeliveryType: OrderDeliveryType.DELIVERY,
            orderAddress: 'Seoul',
            orderItems: [
                { productId: productId as any, itemQuantity: 1 },
                { productId: desk._id as any, itemQuantity: 2 },
            ],
        });
        expect(result).toMatchObject({ orderSubtotal: 44000, orderDelivery: 50000, orderTotal: 94000 });
    });

    it.each([undefined, 'USD'])('rejects legacy currency %s without writing an order', async (currency) => {
        product.currency = currency;
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [{ productId: productId as any, itemQuantity: 1 }],
            }),
        ).rejects.toThrow('approved KRW repricing');
        expect(orders.create).not.toHaveBeenCalled();
        expect(items.insertMany).not.toHaveBeenCalled();
    });

    it.each([0.5, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid KRW price %s', async (price) => {
        product.productPrice = price;
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [{ productId: productId as any, itemQuantity: 1 }],
            }),
        ).rejects.toThrow('safe integers');
        expect(orders.create).not.toHaveBeenCalled();
    });

    it('rejects quantity multiplication overflow before persistence', async () => {
        product.productPrice = Number.MAX_SAFE_INTEGER;
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [{ productId: productId as any, itemQuantity: 2 }],
            }),
        ).rejects.toThrow('safe integers');
        expect(orders.create).not.toHaveBeenCalled();
    });

    it('keeps checkout successful without email', async () => {
        members.findById.mockReturnValue(query(() => ({})));
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [{ productId: productId as any, itemQuantity: 1 }],
            }),
        ).resolves.toMatchObject({ orderNumber: expect.stringMatching(/^GX-/) });
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
    });

    it('keeps checkout successful when the optional recipient lookup fails', async () => {
        members.findById.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            exec: jest.fn().mockRejectedValue(new Error('Unavailable')),
        });
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [{ productId: productId as any, itemQuantity: 1 }],
            }),
        ).resolves.toMatchObject({ orderNumber: expect.stringMatching(/^GX-/) });
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
    });

    it.each(['order', 'items'])('does not send an invoice after %s persistence fails', async (failure) => {
        (failure === 'order' ? orders.create : items.insertMany).mockRejectedValue(new Error('Order write failed'));
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [{ productId: productId as any, itemQuantity: 1 }],
            }),
        ).rejects.toThrow('Order write failed');
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
    });

    it('does not send an invoice for rejected mixed-shop orders', async () => {
        const otherProduct = { ...product, _id: new Types.ObjectId(), memberId: new Types.ObjectId() };
        products.find.mockReturnValue(query(() => [product, otherProduct]));
        await expect(
            service.createOrder(buyerId as any, {
                orderDeliveryType: OrderDeliveryType.PICKUP,
                orderItems: [
                    { productId: productId as any, itemQuantity: 1 },
                    { productId: otherProduct._id as any, itemQuantity: 1 },
                ],
            }),
        ).rejects.toThrow('same shop');
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
    });

    it('processes stock and points once and keeps status emails absent as in Petora', async () => {
        await service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS });
        await service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS });
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
        expect(products.findOneAndUpdate).toHaveBeenCalledTimes(1);
        expect(memberService.memberStatsEditor).toHaveBeenCalledTimes(1);
        expect(memberService.memberStatsEditor).toHaveBeenCalledWith(
            { _id: buyerId, targetKey: 'memberPoints', modifier: 1 },
            session,
        );
    });

    it.each(['stock', 'points'])(
        'rolls back the legacy status on %s failure and permits a safe retry',
        async (failure) => {
            if (failure === 'stock') products.findOneAndUpdate.mockReturnValue(query(() => null));
            else memberService.memberStatsEditor.mockResolvedValue(null);
            await expect(
                service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS }),
            ).rejects.toThrow();
            expect(targetOrder.orderStatus).toBe(OrderStatus.PAUSE);
            products.findOneAndUpdate.mockReturnValue(query(() => product));
            memberService.memberStatsEditor.mockResolvedValue({ _id: buyerId });
            await service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS });
            expect(email.sendOrderInvoice).not.toHaveBeenCalled();
        },
    );

    it('leaves an unpaid KakaoPay order paused before any stock or points writes', async () => {
        targetOrder.currency = 'KRW';
        payment.claimOrderProcessing.mockRejectedValue(new Error('Verify your KakaoPay payment'));
        await expect(
            service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS }),
        ).rejects.toThrow('Verify your KakaoPay payment');
        expect(targetOrder.orderStatus).toBe(OrderStatus.PAUSE);
        expect(orders.findOneAndUpdate).not.toHaveBeenCalled();
        expect(products.findOneAndUpdate).not.toHaveBeenCalled();
        expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
    });

    it('uses the same transaction session for the claim, order, stock, and points and applies them once', async () => {
        targetOrder.currency = 'KRW';
        const input = { _id: orderId as any, orderStatus: OrderStatus.PROCESS };
        await service.updateOrder(buyerId as any, input);
        await service.updateOrder(buyerId as any, input);
        expect(orders.db.transaction).toHaveBeenCalledTimes(1);
        expect(payment.claimOrderProcessing).toHaveBeenCalledWith(expect.objectContaining({ _id: orderId }), session);
        expect(orders.findOneAndUpdate).toHaveBeenCalledWith(
            expect.anything(),
            { orderStatus: OrderStatus.PROCESS },
            { new: true, session },
        );
        expect(items.find).toHaveBeenCalledWith({ orderId }, null, { session });
        expect(products.findOneAndUpdate).toHaveBeenCalledTimes(1);
        expect(products.findOneAndUpdate).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
            new: true,
            session,
        });
        expect(memberService.memberStatsEditor).toHaveBeenCalledTimes(1);
        expect(memberService.memberStatsEditor).toHaveBeenCalledWith(expect.objectContaining({ modifier: 1 }), session);
    });

    it('propagates a stock failure out of the KakaoPay transaction for rollback', async () => {
        targetOrder.currency = 'KRW';
        const transactionFailed = jest.fn();
        orders.db.transaction.mockImplementation(async (work) => {
            try {
                return await work(session);
            } catch (error) {
                transactionFailed(error);
                throw error;
            }
        });
        products.findOneAndUpdate.mockReturnValue(query(() => null));
        await expect(
            service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS }),
        ).rejects.toThrow('insufficient stock');
        expect(transactionFailed).toHaveBeenCalledTimes(1);
        expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
    });

    it('preserves confirmation of a zero-total KRW order without a payment', async () => {
        Object.assign(targetOrder, { currency: 'KRW', orderTotal: 0 });
        await service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS });
        expect(payment.claimOrderProcessing).not.toHaveBeenCalled();
        expect(targetOrder.orderStatus).toBe(OrderStatus.PROCESS);
    });

    it('finishes without changing stock or points', async () => {
        targetOrder.orderStatus = OrderStatus.PROCESS;
        await service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.FINISHED });
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
        expect(products.findOneAndUpdate).not.toHaveBeenCalled();
        expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
    });

    it('combines duplicate quantities and rejects unavailable stock before writing', async () => {
        const input = {
            orderDeliveryType: OrderDeliveryType.PICKUP,
            orderItems: [
                { productId: productId as any, itemQuantity: 5 },
                { productId: productId as any, itemQuantity: 6 },
            ],
        };
        await expect(service.createOrder(buyerId as any, input)).rejects.toThrow('Insufficient product stock');
        expect(orders.create).not.toHaveBeenCalled();
        input.orderItems[1].itemQuantity = 3;
        await service.createOrder(buyerId as any, input);
        expect(items.insertMany).toHaveBeenCalledWith(
            [expect.objectContaining({ itemName: 'Keyboard', itemQuantity: 8 })],
            { session },
        );
    });

    it('returns the saved checkout on replay and rejects changed requests using the same idempotency key', async () => {
        const input = {
            checkoutKey: 'cfed8f9e-eea4-4475-a846-f4c0b9e2c741',
            orderDeliveryType: OrderDeliveryType.PICKUP,
            orderItems: [{ productId: productId as any, itemQuantity: 1 }],
        };
        orders.findById.mockReturnValueOnce(query(() => null));
        const first = await service.createOrder(buyerId as any, input);
        const second = await service.createOrder(buyerId as any, input);
        expect(second).toEqual(first);
        expect(orders.create).toHaveBeenCalledTimes(1);
        expect(email.sendOrderInvoice).toHaveBeenCalledTimes(1);
        await expect(
            service.createOrder(buyerId as any, {
                ...input,
                orderItems: [{ productId: productId as any, itemQuantity: 2 }],
            }),
        ).rejects.toThrow('Checkout changed');
    });

    it('records the provider timestamp and claims stock and points once on verified capture', async () => {
        Object.assign(targetOrder, { currency: 'KRW', orderStatus: OrderStatus.PLACED });
        const paidAt = new Date('2026-12-05T05:00:00Z');
        const paymentResult = {
            order: { ...targetOrder },
            paidAt,
            verifiedSuccess: true,
            status: 'PAID',
            checkoutAvailable: false,
            cancellationPending: false,
        };
        await service.applyPaymentResult(paymentResult);
        await service.applyPaymentResult(paymentResult);
        expect(targetOrder.orderStatus).toBe(OrderStatus.CONFIRMED);
        expect(targetOrder.history).toContainEqual({ type: 'PAYMENT_RECEIVED', at: paidAt });
        expect(payment.claimOrderProcessing).toHaveBeenCalledTimes(1);
        expect(memberService.memberStatsEditor).toHaveBeenCalledTimes(1);
    });

    it('requires seller ownership and saves manual shipment history after valid transitions', async () => {
        Object.assign(targetOrder, {
            orderStatus: OrderStatus.CONFIRMED,
            fulfillmentStatus: FulfillmentStatus.UNFULFILLED,
            orderDeliveryType: OrderDeliveryType.DELIVERY,
        });
        members.findOne.mockReturnValue(query(() => ({ _id: shopId, memberType: 'SHOP' })));
        orders.findOne.mockImplementation((filter) =>
            query(() => (String(filter.shopId) === String(shopId) ? { ...targetOrder } : null)),
        );
        jest.spyOn(service, 'getOrderDetails').mockImplementation(async () => targetOrder);
        const update = (status: FulfillmentStatus, shipment = {}) =>
            service.updateFulfillment(shopId as any, { orderId: String(orderId), status, ...shipment });
        await expect(update(FulfillmentStatus.SHIPPED)).rejects.toThrow('transition');
        await update(FulfillmentStatus.PREPARING);
        await expect(update(FulfillmentStatus.PREPARING)).rejects.toThrow('transition');
        await update(FulfillmentStatus.PACKED);
        await expect(update(FulfillmentStatus.SHIPPED)).rejects.toThrow('carrier');
        await expect(
            update(FulfillmentStatus.SHIPPED, {
                carrierName: 'carrier',
                trackingNumber: '123',
                trackingUrl: 'javascript:void(0)',
            }),
        ).rejects.toThrow('valid carrier');
        const shipped = await update(FulfillmentStatus.SHIPPED, {
            carrierName: 'Carrier',
            trackingNumber: '123',
            trackingUrl: 'https://example.test/track',
        });
        expect(shipped.history[shipped.history.length - 1]).toMatchObject({
            type: 'SHIPPED',
            at: shipped.shippedAt,
            actorId: shopId,
            actorRole: 'SHOP',
        });
        await update(FulfillmentStatus.OUT_FOR_DELIVERY);
        await update(FulfillmentStatus.DELIVERED);
        expect(targetOrder.deliveredAt).toBeInstanceOf(Date);
        members.findOne.mockReturnValue(query(() => ({ _id: new Types.ObjectId(), memberType: 'SHOP' })));
        await expect(update(FulfillmentStatus.PREPARING)).rejects.toThrow('Order not found');
        members.findOne.mockReturnValue(query(() => ({ _id: buyerId, memberType: 'USER' })));
        await expect(update(FulfillmentStatus.PREPARING)).rejects.toThrow('unavailable for this account');
    });

    it('finishes pickup with a timestamp and rejects a shipment transition', async () => {
        Object.assign(targetOrder, {
            orderStatus: OrderStatus.CONFIRMED,
            fulfillmentStatus: FulfillmentStatus.PREPARING,
            orderDeliveryType: OrderDeliveryType.PICKUP,
        });
        members.findOne.mockReturnValue(query(() => ({ _id: shopId, memberType: 'SHOP' })));
        jest.spyOn(service, 'getOrderDetails').mockImplementation(async () => targetOrder);
        const update = (status: FulfillmentStatus) =>
            service.updateFulfillment(shopId as any, { orderId: String(orderId), status });
        await expect(update(FulfillmentStatus.SHIPPED)).rejects.toThrow('transition');
        await update(FulfillmentStatus.READY_FOR_PICKUP);
        await expect(update(FulfillmentStatus.PICKED_UP)).resolves.toMatchObject({
            orderStatus: OrderStatus.COMPLETED,
            fulfillmentStatus: FulfillmentStatus.PICKED_UP,
            completedAt: expect.any(Date),
        });
        expect(products.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('cancels only an owned unpaid order and performs no payment or inventory actions', async () => {
        Object.assign(targetOrder, {
            orderStatus: OrderStatus.PLACED,
            fulfillmentStatus: FulfillmentStatus.UNFULFILLED,
        });
        orders.findOne.mockImplementation((filter) =>
            query(() => (String(filter.memberId) === String(buyerId) ? { ...targetOrder } : null)),
        );
        jest.spyOn(service, 'getOrderDetails').mockImplementation(async () => targetOrder);
        payment.inspectOrderPayment = jest.fn(async () => ({ status: 'NOT_STARTED' }));
        payment.refundManagedOrder = jest.fn();
        members.findOne.mockReturnValueOnce(query(() => ({ _id: shopId, memberType: 'SHOP' })));
        await expect(service.cancelOrder(shopId as any, String(orderId), true)).rejects.toThrow('administrator');
        members.findOne.mockReturnValueOnce(query(() => ({ _id: shopId, memberType: 'SHOP' })));
        await expect(service.cancelOrder(shopId as any, String(orderId), false)).rejects.toThrow('Order not found');
        await expect(service.cancelOrder(buyerId as any, String(orderId), false)).resolves.toMatchObject({
            orderStatus: OrderStatus.CANCELLED,
            cancelledAt: expect.any(Date),
        });
        await service.cancelOrder(buyerId as any, String(orderId), false);
        expect(payment.refundManagedOrder).not.toHaveBeenCalled();
        expect(targetOrder.history).toHaveLength(1);
        expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
    });

    it('waits for a full refund before reversing stock and points and recording the administrative cancellation', async () => {
        const adminId = new Types.ObjectId();
        Object.assign(targetOrder, {
            orderStatus: OrderStatus.CONFIRMED,
            fulfillmentStatus: FulfillmentStatus.PACKED,
            confirmedEffects: true,
        });
        members.findOne.mockReturnValue(query(() => ({ _id: adminId, memberType: 'ADMIN' })));
        jest.spyOn(service, 'getOrderDetails').mockImplementation(async () => targetOrder);
        payment.inspectOrderPayment = jest.fn(async () => ({ status: 'PAID', verifiedSuccess: true }));
        payment.refundManagedOrder = jest
            .fn()
            .mockResolvedValueOnce({ status: 'PAID', cancellationPending: true })
            .mockResolvedValueOnce({ status: 'CANCELLED', cancelledAt: new Date('2026-12-05T05:30:00Z') });
        const cancel = () => service.cancelOrder(adminId as any, String(orderId), true);
        await expect(cancel()).resolves.toMatchObject({
            orderStatus: OrderStatus.CONFIRMED,
            cancelRequestedAt: expect.any(Date),
        });
        expect(memberService.memberStatsEditor).not.toHaveBeenCalled();
        await expect(cancel()).resolves.toMatchObject({ orderStatus: OrderStatus.CANCELLED });
        await cancel();
        expect(memberService.memberStatsEditor).toHaveBeenCalledTimes(1);
        expect(memberService.memberStatsEditor).toHaveBeenCalledWith(
            expect.objectContaining({ modifier: -1 }),
            session,
        );
        expect(targetOrder.history).toEqual([
            { type: 'REFUND_COMPLETED', at: new Date('2026-12-05T05:30:00Z') },
            expect.objectContaining({ type: 'CANCELLED', actorId: adminId, actorRole: 'ADMIN' }),
        ]);
        expect(products.findOneAndUpdate).toHaveBeenCalledWith(
            expect.anything(),
            { $inc: { productLeftCount: 2 } },
            { new: true, session },
        );
    });

    it('rejects ordinary cancellation for a shipped order', async () => {
        Object.assign(targetOrder, {
            orderStatus: OrderStatus.CONFIRMED,
            fulfillmentStatus: FulfillmentStatus.SHIPPED,
        });
        await expect(service.cancelOrder(buyerId as any, String(orderId), false)).rejects.toThrow('return process');
    });

    it('does not email a skipped/invalid transition or an unowned order', async () => {
        await expect(
            service.updateOrder(buyerId as any, { _id: orderId as any, orderStatus: OrderStatus.FINISHED }),
        ).rejects.toThrow('Invalid order status transition');
        orders.findOne.mockReturnValue(query(() => null));
        await expect(
            service.updateOrder(new Types.ObjectId() as any, { _id: orderId as any, orderStatus: OrderStatus.PROCESS }),
        ).rejects.toThrow('Order not found');
        expect(email.sendOrderInvoice).not.toHaveBeenCalled();
    });
});
