import { createHmac } from 'crypto';
import { PortoneWebhookController } from './portone-webhook.controller';

describe('PortOne webhook verification', () => {
    const key = Buffer.alloc(32, 42);
    const payment = { status: 'PAID', verifiedSuccess: true };
    const reconcileWebhookPayment = jest.fn();
    const applyPaymentResult = jest.fn();
    const portone = { storeId: 'shop-test', requireConfiguration: jest.fn() };
    const controller = new PortoneWebhookController(
        portone as any,
        { reconcileWebhookPayment } as any,
        { applyPaymentResult } as any,
    );
    const event = { type: 'Transaction.Paid', data: { paymentId: 'payment-1', storeId: 'shop-test' } };
    const previous = process.env.PORTONE_WEBHOOK_SECRET;

    function request(body = event, { stale = false, changed = false } = {}) {
        const id = 'webhook-1';
        const timestamp = String(Math.floor(Date.now() / 1000) - (stale ? 360 : 0));
        const rawBody = Buffer.from(JSON.stringify(body));
        const signature = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(rawBody).digest('base64');
        const headers = {
            'webhook-id': id,
            'webhook-timestamp': timestamp,
            'webhook-signature': 'v1,' + signature,
        };
        return {
            get: (name: string) => headers[name],
            rawBody: changed ? Buffer.concat([rawBody, Buffer.from(' ')]) : rawBody,
        } as any;
    }

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.PORTONE_WEBHOOK_SECRET = 'whsec_' + key.toString('base64');
        reconcileWebhookPayment.mockResolvedValue(payment);
    });

    afterAll(() => {
        if (previous === undefined) delete process.env.PORTONE_WEBHOOK_SECRET;
        else process.env.PORTONE_WEBHOOK_SECRET = previous;
    });

    it('uses provider readback before applying a signed payment notification', async () => {
        await controller.receive(request(), event);
        expect(reconcileWebhookPayment).toHaveBeenCalledWith('payment-1');
        expect(applyPaymentResult).toHaveBeenCalledWith(payment);
    });

    it.each([{ stale: true }, { changed: true }])(
        'rejects stale or altered payloads before looking up payment',
        async (options) => {
            await expect(controller.receive(request(event, options), event)).rejects.toThrow('Invalid payment webhook');
            expect(reconcileWebhookPayment).not.toHaveBeenCalled();
        },
    );

    it('acknowledges unrelated store notifications without contacting the provider', async () => {
        const other = { ...event, data: { ...event.data, storeId: 'another-shop' } };
        await controller.receive(request(other), other);
        expect(reconcileWebhookPayment).not.toHaveBeenCalled();
    });

    it('leaves the webhook retryable when the REST result is not final', async () => {
        reconcileWebhookPayment.mockResolvedValueOnce({ status: 'PENDING', verifiedSuccess: false });
        await expect(controller.receive(request(), event)).rejects.toThrow('Payment verification is pending');
        expect(applyPaymentResult).not.toHaveBeenCalled();
    });
});
