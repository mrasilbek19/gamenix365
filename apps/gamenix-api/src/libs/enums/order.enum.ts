import { registerEnumType } from '@nestjs/graphql';

export enum OrderStatus {
	PLACED = 'PLACED',
	CONFIRMED = 'CONFIRMED',
	COMPLETED = 'COMPLETED',
	CANCELLED = 'CANCELLED',

	// Kept for existing GraphQL clients and historical records.

	PAUSE = 'PAUSE',
	PROCESS = 'PROCESS',
	FINISHED = 'FINISHED',
}

registerEnumType(OrderStatus, { name: 'OrderStatus' });

export enum OrderDeliveryType {
	PICKUP = 'PICKUP',
	DELIVERY = 'DELIVERY',
}

registerEnumType(OrderDeliveryType, { name: 'OrderDeliveryType' });

export enum FulfillmentStatus {
	UNFULFILLED = 'UNFULFILLED',
	PREPARING = 'PREPARING',
	PACKED = 'PACKED',
	SHIPPED = 'SHIPPED',
	OUT_FOR_DELIVERY = 'OUT_FOR_DELIVERY',
	DELIVERED = 'DELIVERED',
	READY_FOR_PICKUP = 'READY_FOR_PICKUP',
	PICKED_UP = 'PICKED_UP',
	DELIVERY_FAILED = 'DELIVERY_FAILED',
	CANCELLED = 'CANCELLED',
}

registerEnumType(FulfillmentStatus, { name: 'FulfillmentStatus' });

export enum OrderEventType {
	PLACED = 'PLACED',
	PAYMENT_RECEIVED = 'PAYMENT_RECEIVED',
	CONFIRMED = 'CONFIRMED',
	PREPARING = 'PREPARING',
	PACKED = 'PACKED',
	SHIPPED = 'SHIPPED',
	OUT_FOR_DELIVERY = 'OUT_FOR_DELIVERY',
	DELIVERED = 'DELIVERED',
	READY_FOR_PICKUP = 'READY_FOR_PICKUP',
	PICKED_UP = 'PICKED_UP',
	DELIVERY_FAILED = 'DELIVERY_FAILED',
	CANCELLED = 'CANCELLED',
	REFUND_COMPLETED = 'REFUND_COMPLETED',
	COMPLETED = 'COMPLETED',
}

registerEnumType(OrderEventType, { name: 'OrderEventType' });
