import { registerEnumType } from '@nestjs/graphql';

export enum NotificationType {
	LIKE = 'LIKE',
	COMMENT = 'COMMENT',
	ORDER_CREATED = 'ORDER_CREATED',
	ORDER_PAYMENT_RECEIVED = 'ORDER_PAYMENT_RECEIVED',
	ORDER_PACKED = 'ORDER_PACKED',
	ORDER_SHIPPED = 'ORDER_SHIPPED',
	ORDER_OUT_FOR_DELIVERY = 'ORDER_OUT_FOR_DELIVERY',
	ORDER_DELIVERED = 'ORDER_DELIVERED',
	ORDER_CANCELLED = 'ORDER_CANCELLED',
	ORDER_REFUND_COMPLETED = 'ORDER_REFUND_COMPLETED',
	ORDER_STATUS_CHANGED = 'ORDER_STATUS_CHANGED',
	SHOP_APPROVED = 'SHOP_APPROVED',
	SHOP_REJECTED = 'SHOP_REJECTED',
	EVENT_APPROVED = 'EVENT_APPROVED',
	EVENT_REJECTED = 'EVENT_REJECTED',
	EMAIL_VERIFIED = 'EMAIL_VERIFIED',
}
registerEnumType(NotificationType, {
	name: 'NotificationType',
});

export enum NotificationStatus {
	WAIT = 'WAIT',
	READ = 'READ',
}
registerEnumType(NotificationStatus, {
	name: 'NotificationStatus',
});

export enum NotificationGroup {
	MEMBER = 'MEMBER',
	ARTICLE = 'ARTICLE',
	PRODUCT = 'PRODUCT',
	ORDER = 'ORDER',
	SHOP = 'SHOP',
	EVENT = 'EVENT',
	ACCOUNT = 'ACCOUNT',
}
registerEnumType(NotificationGroup, {
	name: 'NotificationGroup',
});
