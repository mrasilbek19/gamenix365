import { Schema } from 'mongoose';
import { FulfillmentStatus, OrderDeliveryType, OrderEventType, OrderStatus } from '../libs/enums/order.enum';

import { MemberType } from '../libs/enums/member.enum';

const OrderEventSchema = new Schema(
	{
		type: { type: String, enum: OrderEventType, required: true },
		at: { type: Date, required: true },
		actorId: Schema.Types.ObjectId,
		actorRole: { type: String, enum: MemberType },
	},
	{ _id: false },
);

const OrderSchema = new Schema(
	{
		orderNumber: { type: String, immutable: true },
		checkoutFingerprint: { type: String, immutable: true },
		shopName: String,
		customerName: String,
		recipientName: String,
		recipientPhone: String,
		deliveryInstructions: String,
		fulfillmentStatus: { type: String, enum: FulfillmentStatus },
		history: { type: [OrderEventSchema], default: undefined },
		carrierName: String,
		trackingNumber: String,
		trackingUrl: String,
		estimatedDeliveryAt: Date,
		paidAt: Date,
		shippedAt: Date,
		deliveredAt: Date,
		cancelledAt: Date,
		completedAt: Date,
		paymentOpenedAt: Date,
		cancelRequestedAt: Date,
		cancelRequiresRefund: Boolean,
		cancelRequestedBy: Schema.Types.ObjectId,
		cancelRequesterRole: { type: String, enum: MemberType },
		confirmedEffects: Boolean,

		// No default: missing currency on existing records remains legacy USD.
		currency: { type: String, enum: ['KRW', 'USD'], required: true, immutable: true },

		orderSubtotal: { type: Number, min: 0, validate: Number.isSafeInteger },

		orderTotal: {
			type: Number,
			required: true,
			min: 0,
			validate: { validator: Number.isSafeInteger, message: 'KRW amounts must be safe integers' },
		},

		orderDelivery: {
			type: Number,
			required: true,
			min: 0,
			validate: { validator: Number.isSafeInteger, message: 'KRW amounts must be safe integers' },
		},

		orderAddress: {
			type: String,
			required: function () {
				return this.orderDeliveryType === OrderDeliveryType.DELIVERY;
			},
		},

		orderDeliveryType: {
			type: String,
			enum: OrderDeliveryType,
			required: true,
			default: OrderDeliveryType.DELIVERY,
		},

		orderStatus: {
			type: String,
			enum: OrderStatus,
			required: true,
			default: OrderStatus.PAUSE,
		},

		memberId: {
			type: Schema.Types.ObjectId,
			ref: 'Member',
			required: true,
		},

		shopId: {
			type: Schema.Types.ObjectId,
			ref: 'Member',
			required: true,
		},
	},
	{ timestamps: true, collection: 'order' },
);

export default OrderSchema;
