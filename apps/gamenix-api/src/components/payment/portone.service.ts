import { BadRequestException, Injectable, ServiceUnavailableException, Logger, OnModuleInit } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { PaymentMethod } from '../../libs/enums/payment.enum';

const PORTONE_API_BASE = 'https://api.portone.io';

/** The subset of PortOne's payment object this server actually reads. */
export interface PortonePayment {
    id: string;
    storeId: string;
    transactionId?: string;
    paidAt?: string;
    cancelledAt?: string;
    status: string;
    orderName?: string;
    currency?: string;
    amount?: { total?: number; paid?: number; cancelled?: number };
    method?: { type?: string; provider?: string };
    cancellations?: { status: string }[];
    customData?: string;
    channel?: { type?: string; key?: string; pgProvider?: string };
}

/**
 * Talks to the PortOne V2 REST API.
 *
 * Everything the browser sends about a payment — the amount above all — is
 * attacker-controlled, so a payment only counts once it has been read back
 * from PortOne with this service and matched against a server-computed total.
 */
@Injectable()
export class PortoneService implements OnModuleInit {
    private readonly logger = new Logger(PortoneService.name);

    constructor(private readonly http: HttpService) {}

    /** Read lazily after Nest has loaded the environment. */
    private get apiSecret(): string {
        return process.env.PORTONE_V2_API_SECRET?.trim() ?? '';
    }

    public get storeId(): string {
        return process.env.PORTONE_STORE_ID?.trim() ?? '';
    }

    public get channelKey(): string {
        return process.env.PORTONE_CHANNEL_KEY?.trim() ?? '';
    }

    public get configured(): boolean {
        return process.env.NODE_ENV !== 'production' && Boolean(this.apiSecret && this.storeId && this.channelKey);
    }

    public get checkoutConfigured(): boolean {
        const development = (process.env.NODE_ENV ?? 'development') === 'development';
        return (
            this.configured &&
            Boolean(process.env.PORTONE_TEST_PROOF_PAYMENT_ID?.trim()) &&
            (development || Boolean(process.env.PORTONE_WEBHOOK_SECRET?.trim()))
        );
    }

    public onModuleInit(): void {
        if (!this.checkoutConfigured) this.logger.log('PortOne test checkout is disabled.');
    }

    public requireConfiguration(): void {
        if (!this.configured) throw new ServiceUnavailableException('Payment is temporarily unavailable.');
    }

    public async requireTestChannel(): Promise<void> {
        if (!this.checkoutConfigured) throw new ServiceUnavailableException('Payment is temporarily unavailable.');
        const proofId = process.env.PORTONE_TEST_PROOF_PAYMENT_ID.trim();
        const proof = await this.getPayment(proofId);
        if (
            proof?.id !== proofId ||
            proof.storeId !== this.storeId ||
            proof.channel?.key !== this.channelKey ||
            proof.channel.type !== 'TEST' ||
            proof.channel.pgProvider !== 'KAKAOPAY'
        ) {
            throw new ServiceUnavailableException('KakaoPay test channel has not been verified.');
        }
    }

    public async getPayment(paymentId: string): Promise<PortonePayment | null> {
        this.requireConfiguration();
        try {
            const { data } = await this.http.axiosRef.get<PortonePayment>(
                `${PORTONE_API_BASE}/payments/${encodeURIComponent(paymentId)}`,
                { ...this.options(), params: { storeId: this.storeId } },
            );
            return data;
        } catch (err) {
            if (err.response?.status === 404 && err.response?.data?.type === 'PAYMENT_NOT_FOUND') return null;
            throw new ServiceUnavailableException('Payment could not be checked. Please try again.');
        }
    }

    public async preRegister(paymentId: string, totalAmount: number): Promise<void> {
        this.requireConfiguration();
        try {
            await this.http.axiosRef.post(
                `${PORTONE_API_BASE}/payments/${encodeURIComponent(paymentId)}/pre-register`,
                { storeId: this.storeId, totalAmount, currency: 'KRW' },
                this.options(`ready-${paymentId}`),
            );
        } catch {
            throw new ServiceUnavailableException('Payment could not be opened. Check its status before retrying.');
        }
    }

    public verifyPaid(payment: PortonePayment, expectedAmount: number): PortonePayment {
        if (
            payment.status !== 'PAID' ||
            payment.currency !== 'KRW' ||
            payment.amount?.total !== expectedAmount ||
            payment.amount.paid !== expectedAmount ||
            payment.amount.cancelled !== 0 ||
            !payment.transactionId ||
            !payment.paidAt ||
            !Number.isFinite(Date.parse(payment.paidAt))
        ) {
            throw new BadRequestException('The payment could not be verified for this order.');
        }
        return payment;
    }

    public async cancelPayment(paymentId: string, amount: number, reason: string): Promise<void> {
        this.requireConfiguration();
        try {
            await this.http.axiosRef.post(
                `${PORTONE_API_BASE}/payments/${encodeURIComponent(paymentId)}/cancel`,
                { storeId: this.storeId, amount, currentCancellableAmount: amount, reason },
                this.options(`cancel-${paymentId}`),
            );
        } catch {
            throw new ServiceUnavailableException('Cancellation is pending. Check the payment status.');
        }
    }

    private options(idempotencyKey?: string) {
        return {
            headers: {
                Authorization: `PortOne ${this.apiSecret}`,
                ...(idempotencyKey && { 'Idempotency-Key': JSON.stringify(idempotencyKey) }),
            },
            timeout: 60_000,
            maxRedirects: 0,
        };
    }

    /** PortOne's method type ("PaymentMethodEasyPay") onto our own enum. */
    public toPaymentMethod(payment: PortonePayment): PaymentMethod {
        const type = payment.method?.type ?? '';
        if (type.includes('EasyPay')) return PaymentMethod.EASY_PAY;
        if (type.includes('VirtualAccount')) return PaymentMethod.VIRTUAL_ACCOUNT;
        if (type.includes('Transfer')) return PaymentMethod.TRANSFER;
        if (type.includes('Mobile')) return PaymentMethod.MOBILE;
        return PaymentMethod.CARD;
    }
}
