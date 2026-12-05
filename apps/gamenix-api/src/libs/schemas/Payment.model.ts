import { Schema, Types } from 'mongoose';
import { PaymentMethod, PaymentStatus } from '../enums/payment.enum';

export interface PaymentRecord {
	provider?: string;
	orderId: Types.ObjectId;
	memberId: Types.ObjectId;
	shopId: Types.ObjectId;
	paymentId: string;
	storeId: string;
	channelKey: string;
	totalAmount: number;
	currency: string;
	orderName: string;
	customData: string;
	status: PaymentStatus;
	verifiedSuccess: boolean;
	paymentMethod?: PaymentMethod;
	transactionId?: string;
	paidAt?: Date;
	cancelledAt?: Date;
	cancellationRequestedAt?: Date;
	processingStartedAt?: Date;
	__v?: number;
}

const PaymentSchema = new Schema<PaymentRecord>(
	{
		provider: { type: String, required: true, immutable: true },
		orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, immutable: true },
		memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true, immutable: true },
		shopId: { type: Schema.Types.ObjectId, ref: 'Member', required: true, immutable: true },
		paymentId: { type: String, required: true, immutable: true },
		storeId: { type: String, required: true, immutable: true },
		channelKey: { type: String, required: true, immutable: true },
		totalAmount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
		currency: { type: String, enum: ['KRW'], required: true, immutable: true },
		orderName: { type: String, required: true, immutable: true },
		customData: { type: String, required: true, immutable: true },
		status: { type: String, enum: PaymentStatus, default: PaymentStatus.READY, required: true },
		verifiedSuccess: { type: Boolean, default: false, required: true },
		paymentMethod: { type: String, enum: PaymentMethod },
		transactionId: String,
		paidAt: Date,
		cancelledAt: Date,
		cancellationRequestedAt: Date,
		processingStartedAt: Date,
	},
	{ timestamps: true, collection: 'kakaoPayPayments', autoCreate: false, autoIndex: false },
);

PaymentSchema.index({ orderId: 1 }, { unique: true, name: 'kakao_order_unique' });
PaymentSchema.index({ paymentId: 1 }, { unique: true, name: 'kakao_payment_unique' });

export default PaymentSchema;
