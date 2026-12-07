import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { Order } from '../../libs/dto/order/order';
import { InvoiceLine, orderInvoiceHtml, passwordResetHtml } from './mail.templates';

@Injectable()
export class MailService {
    private readonly logger = new Logger(MailService.name);
    private transporter: nodemailer.Transporter | null = null;

    private getTransporter(): nodemailer.Transporter {
        if (!this.transporter) {
            const host = process.env.SMTP_HOST?.trim();
            const port = Number(process.env.SMTP_PORT ?? 587);
            if (
                !host ||
                !process.env.SMTP_USER ||
                !process.env.SMTP_PASS ||
                !process.env.MAIL_FROM ||
                !Number.isInteger(port) ||
                port < 1 ||
                port > 65535
            ) {
                throw new Error('SMTP is not configured.');
            }
            this.transporter = nodemailer.createTransport({
                host,
                port,
                secure: port === 465,
                requireTLS: port !== 465,
                connectionTimeout: 10_000,
                greetingTimeout: 10_000,
                socketTimeout: 15_000,
                auth: {
                    user: process.env.SMTP_USER,
                    pass: process.env.SMTP_PASS,
                },
            });
        }
        return this.transporter;
    }

    public async sendOrderInvoice(to: string, order: Order, lines: InvoiceLine[]): Promise<void> {
        try {
            await this.getTransporter().sendMail({
                from: process.env.MAIL_FROM,
                to: to,
                subject: `Gamenix365 — 거래명세서 / Invoice (${order._id})`,
                html: orderInvoiceHtml(order, lines),
            });
        } catch (err) {
            this.logger.error(`Invoice email failed, order ${order._id}`);
        }
    }

    public async sendPasswordResetCode(to: string, memberNick: string, code: string, minutes: number): Promise<void> {
        try {
            await this.getTransporter().sendMail({
                from: process.env.MAIL_FROM,
                to: to,
                subject: `Gamenix365 — 비밀번호 재설정 인증 코드 / Password reset code`,
                html: passwordResetHtml(memberNick, code, minutes),
            });
        } catch (err) {
            this.logger.error('Password reset email failed');
            throw new InternalServerErrorException('Email delivery failed');
        }
    }
}
