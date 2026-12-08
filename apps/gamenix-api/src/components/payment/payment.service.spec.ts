import { Types } from 'mongoose';
import { PaymentService } from './payment.service';
import { PortoneService } from './portone.service';

const query = (work: () => unknown) => {
    const result = { lean: () => result, session: () => result, exec: async () => work() };
    return result;
};

describe('PortOne saved-order payment', () => {
    const buyer = new Types.ObjectId();
    const shop = new Types.ObjectId();
    const id = new Types.ObjectId();
    const oid = String(id);
    const productId = new Types.ObjectId();
    const order = {
        _id: id,
        memberId: buyer,
        shopId: shop,
        orderStatus: 'PAUSE',
        currency: 'KRW',
        orderTotal: 50050,
        orderSubtotal: 50000,
        orderDelivery: 50,
    };
    let row: any;
    let provider: any;
    let payments: any;
    let api: PaymentService;
    let axios: { get: jest.Mock; post: jest.Mock };
    let proof: { id: string; storeId: string; channel: { key: string; type: string; pgProvider: string } };
    let markOpened: jest.Mock;
    const originalEnv = process.env;
    const paid = () => ({
        id: row.paymentId,
        storeId: row.storeId,
        status: 'PAID',
        transactionId: 'fixture-transaction',
        currency: 'KRW',
        amount: { total: 50050, paid: 50050, cancelled: 0 },
        paidAt: '2026-12-05T04:00:00Z',
        channel: { key: row.channelKey, type: 'TEST', pgProvider: 'KAKAOPAY' },
        customData: JSON.stringify({ checkoutToken: row.customData }),
        method: { type: 'PaymentMethodEasyPay' },
    });
    const matches = (filter: any) =>
        row &&
        Object.entries(filter).every(([key, expected]: [string, any]) =>
            expected?.$exists !== undefined
                ? expected.$exists === (row[key] !== undefined)
                : String(row[key]) === String(expected),
        );
    const write = (filter: any, update: any) => {
        if (!matches(filter)) return null;
        row = { ...row, ...update.$set, __v: row.__v + (update.$inc?.__v ?? 0) };
        return { ...row };
    };

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            NODE_ENV: 'test',
            PORTONE_V2_API_SECRET: 'fixture-secret',
            PORTONE_STORE_ID: 'fixture-store',
            PORTONE_CHANNEL_KEY: 'fixture-channel',
            PORTONE_TEST_PROOF_PAYMENT_ID: 'fixture-proof',
            PORTONE_WEBHOOK_SECRET: 'fixture-signing-key',
        };
        row = provider = null;
        order.orderStatus = 'PAUSE';
        delete (order as any).cancelRequestedAt;
        proof = {
            id: 'fixture-proof',
            storeId: 'fixture-store',
            channel: { key: 'fixture-channel', type: 'TEST', pgProvider: 'KAKAOPAY' },
        };
        axios = {
            get: jest.fn(async (url) => {
                if (url.endsWith('/fixture-proof')) return { data: proof };
                if (!provider) throw { response: { status: 404, data: { type: 'PAYMENT_NOT_FOUND' } } };
                return { data: provider };
            }),
            post: jest.fn(async () => ({})),
        };
        payments = {
            db: { collection: () => ({ findOne: async () => null }) },
            collection: {
                listIndexes: () => ({
                    toArray: async () => [
                        { unique: true, key: { orderId: 1 } },
                        { unique: true, key: { paymentId: 1 } },
                    ],
                }),
            },
            findOne: jest.fn((filter) => query(() => (matches(filter) ? { ...row } : null))),
            findOneAndUpdate: jest.fn((filter, update, options) =>
                query(() => {
                    if (options.upsert) {
                        row ??= { __v: 0, ...update.$setOnInsert };
                        return { ...row };
                    }
                    return write(filter, update);
                }),
            ),
            updateOne: jest.fn((filter, update) => query(() => ({ modifiedCount: write(filter, update) ? 1 : 0 }))),
        };
        markOpened = jest.fn(() => query(() => ({ matchedCount: 1 })));
        const orders = {
            findOne: ({ memberId }) => query(() => (buyer.equals(memberId) ? order : null)),
            updateOne: markOpened,
        };
        const items = { find: () => query(() => [{ productId, currency: 'KRW', itemQuantity: 1, itemPrice: 50000 }]) };
        const members = { exists: () => query(() => true) };
        const products = { find: () => query(() => [{ _id: productId, memberId: shop }]) };
        api = new PaymentService(
            payments,
            orders as any,
            items as any,
            members as any,
            products as any,
            new PortoneService({ axiosRef: axios } as any),
        );
    });
    afterEach(() => {
        process.env = originalEnv;
    });

    it('disables checkout when missing settings or running production', async () => {
        delete process.env.PORTONE_V2_API_SECRET;
        expect(await api.getOrderPayment(buyer as any, oid)).toMatchObject({ checkoutAvailable: false });
        process.env.PORTONE_V2_API_SECRET = 'fixture-secret';
        process.env.NODE_ENV = 'production';
        await expect(api.prepareOrderPayment(buyer as any, oid)).rejects.toThrow('unavailable');
        expect(payments.findOneAndUpdate).not.toHaveBeenCalled();
        expect(axios.post).not.toHaveBeenCalled();
    });

    it.each([undefined, 'development'])(
        'allows verified KakaoPay test checkout without a webhook in %s',
        async (mode) => {
            if (mode) process.env.NODE_ENV = mode;
            else delete process.env.NODE_ENV;
            delete process.env.PORTONE_WEBHOOK_SECRET;

            expect(await api.getOrderPayment(buyer as any, oid)).toMatchObject({ checkoutAvailable: true });
            await expect(api.prepareOrderPayment(buyer as any, oid)).resolves.toMatchObject({ totalAmount: 50050 });
            expect(axios.post).toHaveBeenCalledTimes(1);
        },
    );

    it('requires a signed webhook configuration in staging', async () => {
        process.env.NODE_ENV = 'staging';
        delete process.env.PORTONE_WEBHOOK_SECRET;

        expect(await api.getOrderPayment(buyer as any, oid)).toMatchObject({ checkoutAvailable: false });
        await expect(api.prepareOrderPayment(buyer as any, oid)).rejects.toThrow('unavailable');
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('checks ownership and keeps a single server-priced payment identity for retries', async () => {
        await expect(api.prepareOrderPayment(new Types.ObjectId() as any, oid)).rejects.toThrow('Order not found');
        expect(axios.get).not.toHaveBeenCalled();
        const first = await api.prepareOrderPayment(buyer as any, oid);
        expect(await api.prepareOrderPayment(buyer as any, oid)).toEqual(first);
        expect(first).toMatchObject({ totalAmount: 50050, storeId: 'fixture-store', channelKey: 'fixture-channel' });
        expect(axios.post).toHaveBeenLastCalledWith(
            expect.stringMatching(/\/pre-register$/),
            { storeId: 'fixture-store', totalAmount: 50050, currency: 'KRW' },
            expect.objectContaining({
                headers: expect.objectContaining({ 'Idempotency-Key': expect.stringMatching(/^"ready-/) }),
            }),
        );
        expect(await api.verifyOrderPayment(buyer as any, oid)).toMatchObject({ verifiedSuccess: false });
    });

    it.each([
        { storeId: 'different' },
        { channel: { key: 'fixture-channel', type: 'LIVE', pgProvider: 'KAKAOPAY' } },
        { channel: { key: 'wrong', type: 'TEST', pgProvider: 'KAKAOPAY' } },
        { currency: undefined },
        { amount: { total: 50050, paid: 50049, cancelled: 0 } },
        { customData: '{"checkoutToken":"wrong"}' },
    ])('rejects mismatched provider evidence %j', async (change) => {
        await api.prepareOrderPayment(buyer as any, oid);
        provider = { ...paid(), ...change };
        await expect(api.verifyOrderPayment(buyer as any, oid)).rejects.toThrow('could not be verified');
        expect(row.verifiedSuccess).toBe(false);
    });

    it('uses capture evidence for order processing once and requires an order cancellation request to refund', async () => {
        await api.prepareOrderPayment(buyer as any, oid);
        await expect(api.claimOrderProcessing(order as any, {} as any)).rejects.toThrow('Verify your KakaoPay');
        provider = paid();
        await api.verifyOrderPayment(buyer as any, oid);
        expect(row.verifiedSuccess).toBe(true);
        await api.claimOrderProcessing(order as any, {} as any);
        await expect(api.claimOrderProcessing(order as any, {} as any)).rejects.toThrow('Verify your KakaoPay');
        await expect(api.refundManagedOrder(order as any)).rejects.toThrow('Cancellation must be requested');
        expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/cancel'))).toHaveLength(0);
    });

    it('claims cancellation once and requires provider evidence before marking it cancelled', async () => {
        await api.prepareOrderPayment(buyer as any, oid);
        provider = paid();
        await api.verifyOrderPayment(buyer as any, oid);
        await api.claimOrderProcessing(order as any, {} as any);
        (order as any).cancelRequestedAt = new Date();
        expect(await api.refundManagedOrder(order as any)).toMatchObject({
            status: 'PAID',
            cancellationPending: true,
        });
        await expect(api.claimOrderProcessing(order as any, {} as any)).rejects.toThrow('Verify your KakaoPay');
        provider = { ...provider, status: 'CANCELLED', amount: { total: 50050, paid: 50050, cancelled: 50050 } };
        (order as any).cancelRequestedAt = new Date();
        expect(await api.refundManagedOrder(order as any)).toMatchObject({
            status: 'CANCELLED',
            verifiedSuccess: false,
        });
        expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/cancel'))).toHaveLength(1);
    });

    it('rejects a live channel before creating a checkout attempt', async () => {
        proof.channel.type = 'LIVE';
        await expect(api.prepareOrderPayment(buyer as any, oid)).rejects.toThrow('test channel');
        expect(payments.findOneAndUpdate).not.toHaveBeenCalled();
        expect(axios.post).not.toHaveBeenCalled();
        expect(markOpened).not.toHaveBeenCalled();
    });

    it('opens checkout only after PortOne preregisters the same saved payment successfully', async () => {
        axios.post.mockRejectedValueOnce(new Error('Preregistration unavailable'));
        await expect(api.prepareOrderPayment(buyer as any, oid)).rejects.toThrow('could not be opened');
        expect(markOpened).not.toHaveBeenCalled();
        const savedPaymentId = row.paymentId;
        await expect(api.prepareOrderPayment(buyer as any, oid)).resolves.toMatchObject({ paymentId: savedPaymentId });
        expect(markOpened).toHaveBeenCalledTimes(1);
    });

    it('retries an interrupted refund with the same key after checking the provider', async () => {
        await api.prepareOrderPayment(buyer as any, oid);
        provider = paid();
        (order as any).cancelRequestedAt = new Date();
        axios.post.mockRejectedValueOnce(new Error('Connection interrupted before request'));
        await expect(api.refundManagedOrder(order as any)).rejects.toThrow('Cancellation is pending');
        await api.refundManagedOrder(order as any);
        expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/cancel'))).toHaveLength(1);
        row.cancellationRequestedAt = new Date(Date.now() - 66_000);
        provider.cancellations = [{ status: 'REQUESTED' }];
        await api.refundManagedOrder(order as any);
        expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/cancel'))).toHaveLength(1);
        provider.cancellations = [];
        await api.refundManagedOrder(order as any);
        const [first, retry] = axios.post.mock.calls.filter(([url]) => url.endsWith('/cancel'));
        expect(first).toEqual(retry);
        expect(retry[1].currentCancellableAmount).toBe(row.totalAmount);
    });

    it('blocks repeat charging of a historical payment record', async () => {
        row = { orderId: id, provider: 'DIRECT', paymentId: 'historic-payment' };
        expect(await api.getOrderPayment(buyer as any, oid)).toMatchObject({
            status: 'REVIEW_REQUIRED',
            checkoutAvailable: false,
        });
        await expect(api.prepareOrderPayment(buyer as any, oid)).rejects.toThrow('requires assistance');
        expect(axios.post).not.toHaveBeenCalled();
    });
});
