import {
  Body,
  Controller,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { OrderService } from '../order/order.service';
import { PaymentService } from './payment.service';
import { PortoneService } from './portone.service';

@Controller('webhooks/portone')
export class PortoneWebhookController {
  constructor(
    private readonly portoneService: PortoneService,
    private readonly paymentService: PaymentService,
    private readonly orderService: OrderService,
  ) {}

  @Post()
  @HttpCode(204)
  public async receive(
    @Req() request: RawBodyRequest<Request>,
    @Body() event: { type?: string; data?: { paymentId?: string; storeId?: string } },
  ): Promise<void> {
    this.portoneService.requireConfiguration();
    const secret = process.env.PORTONE_WEBHOOK_SECRET?.trim().replace(/^whsec_/, '');
    const key = secret && Buffer.from(secret, 'base64');
    if (!key || key.length < 16) throw new ServiceUnavailableException('Payment webhook is not configured.');

    const id = request.get('webhook-id');
    const timestamp = request.get('webhook-timestamp');
    const signatures = request.get('webhook-signature');
    if (
      !id ||
      !timestamp ||
      !/^\d+$/.test(timestamp) ||
      Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000 ||
      !signatures ||
      !request.rawBody
    ) {
      throw new UnauthorizedException('Invalid payment webhook.');
    }

    // PortOne signs the raw request body using the Standard Webhooks format.
    const expected = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(request.rawBody).digest();
    const verified = signatures.split(/\s+/).some((entry) => {
      if (!entry.startsWith('v1,')) return false;
      const received = Buffer.from(entry.slice(3), 'base64');
      return received.length === expected.length && timingSafeEqual(received, expected);
    });
    if (!verified) throw new UnauthorizedException('Invalid payment webhook.');

    if (event?.type !== 'Transaction.Paid' && event?.type !== 'Transaction.Cancelled') return;
    const { paymentId, storeId } = event.data ?? {};
    if (typeof paymentId !== 'string' || !paymentId || storeId !== this.portoneService.storeId) return;

    const payment = await this.paymentService.reconcileWebhookPayment(paymentId);
    if (!payment) return;
    if (payment.status !== 'CANCELLED' && (event.type === 'Transaction.Cancelled' || !payment.verifiedSuccess)) {
      throw new ServiceUnavailableException('Payment verification is pending.');
    }
    const result = await this.orderService.applyPaymentResult(payment);
    if (result?.cancellationPending) throw new ServiceUnavailableException('Payment cancellation is pending.');
  }
}
