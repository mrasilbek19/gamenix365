import { assertKrwAmount, deliveryFee } from '../../libs/money';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, ObjectId, Types } from 'mongoose';
import { Order } from '../../libs/dto/order/order';
import { OrderInput, OrdersInquiry } from '../../libs/dto/order/order.input';
import { OrderUpdate } from '../../libs/dto/order/order.update';
import { OrderItem } from '../../libs/dto/order-item/order-item';
import { Product } from '../../libs/dto/product/product';
import { Member } from '../../libs/dto/member/member';
import { OrderDeliveryType, OrderStatus } from '../../libs/enums/order.enum';
import { ProductStatus, ProductType } from '../../libs/enums/product.enum';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { MemberService } from '../member/member.service';
import { NotificationService } from '../notification/notification.service';
import { MailService } from '../mail/mail.service';
import { PaymentService, requiresKakaoPayPayment } from '../payment/payment.service';
import { NotificationGroup, NotificationType } from '../../libs/enums/notification.enum';

@Injectable()
export class OrderService {
    constructor(
        @InjectModel('Order')
        private readonly orderModel: Model<Order>,
        @InjectModel('OrderItem')
        private readonly orderItemModel: Model<OrderItem>,
        @InjectModel('Product')
        private readonly productModel: Model<Product>,
        @InjectModel('Member')
        private readonly memberModel: Model<Member>,
        private readonly memberService: MemberService,
        private readonly mailService: MailService,
        private readonly paymentService: PaymentService,
        @Optional() private readonly notificationService?: NotificationService,
    ) {}

    public async createOrder(memberId: ObjectId, input: OrderInput): Promise<Order> {
        memberId = shapeIntoMongoObjectId(memberId);
        const member = await this.memberModel.exists({ _id: memberId, memberStatus: MemberStatus.ACTIVE }).exec();
        if (!member) throw new ForbiddenException('An active member is required');

        const productIds = input.orderItems.map((item) => shapeIntoMongoObjectId(item.productId));
        const search: FilterQuery<Product> = {
            _id: { $in: productIds },
            productStatus: ProductStatus.PROCESS,
            deletedAt: null,
        };

        const products: Product[] = await this.productModel.find(search).exec();

        const orderItems = input.orderItems.map((item) => {
            const product = products.find((product) => String(product._id) === String(item.productId));
            if (!product) throw new NotFoundException('Product not found');
            if (product.currency !== 'KRW')
                throw new BadRequestException('Legacy products require approved KRW repricing before checkout.');
            assertKrwAmount(product.productPrice);
            assertKrwAmount(product.productPrice * item.itemQuantity);
            if (product.productLeftCount < item.itemQuantity) throw new ConflictException('Insufficient product stock');

            return {
                productId: product._id,
                itemQuantity: item.itemQuantity,
                itemPrice: product.productPrice,
                currency: 'KRW',
            };
        });

        const shopId = products[0].memberId;
        if (products.some((product) => String(product.memberId) !== String(shopId))) {
            throw new BadRequestException('All products must belong to the same shop');
        }
        const shop = await this.memberModel
            .exists({
                _id: shopId,
                memberType: MemberType.SHOP,
                memberStatus: MemberStatus.ACTIVE,
            })
            .exec();
        if (!shop) throw new ForbiddenException('An active shop is required');

        const subtotal = orderItems.reduce((total, item) => total + item.itemPrice * item.itemQuantity, 0);
        assertKrwAmount(subtotal);
        const orderDeliveryType = input.orderDeliveryType ?? OrderDeliveryType.DELIVERY;
        const hasFurniture = products.some(
            (product) => product.productType === ProductType.CHAIR || product.productType === ProductType.DESK,
        );
        const orderDelivery = deliveryFee(subtotal, orderDeliveryType, hasFurniture);
        assertKrwAmount(subtotal + orderDelivery);

        const result: Order = await this.orderModel.create({
            memberId: memberId,
            shopId: shopId,
            currency: 'KRW',
            orderSubtotal: subtotal,
            orderTotal: subtotal + orderDelivery,
            orderDelivery: orderDelivery,
            orderAddress: input.orderAddress?.trim(),
            orderDeliveryType: orderDeliveryType,
        });

        await this.recordOrderItem(result._id, orderItems);
        await this.notificationService?.createNotification({
            notificationType: NotificationType.ORDER_CREATED,
            notificationGroup: NotificationGroup.ORDER,
            notificationTitle: 'New order received',
            notificationDesc: 'A customer placed an order with your shop.',
            authorId: new Types.ObjectId(String(memberId)),
            receiverId: new Types.ObjectId(String(shopId)),
            orderId: new Types.ObjectId(String(result._id)),
        });

        try {
            const recipient = await this.memberModel.findById(memberId).select('+memberEmail').exec();
            if (recipient?.memberEmail) {
                const lines = orderItems.map((item) => ({
                    name: products.find((product) => String(product._id) === String(item.productId)).productName,
                    quantity: item.itemQuantity,
                    price: item.itemPrice,
                }));
                void this.mailService.sendOrderInvoice(recipient.memberEmail, result, lines);
            }
        } catch {
            // Optional email delivery must not fail an order that is already recorded.
        }

        return result;
    }

    private async recordOrderItem(
        orderId: ObjectId,
        input: { productId: ObjectId; itemQuantity: number; itemPrice: number; currency: string }[],
    ): Promise<void> {
        await Promise.all(input.map((item) => this.orderItemModel.create({ ...item, orderId: orderId })));
    }

    public async getMyOrders(memberId: ObjectId, input: OrdersInquiry): Promise<Order[]> {
        const { page, limit, orderStatus } = input;
        const match: FilterQuery<Order> = {
            memberId: shapeIntoMongoObjectId(memberId),
        };
        if (orderStatus) match.orderStatus = orderStatus;

        const result: Order[] = await this.orderModel
            .aggregate<Order>([
                { $match: match },
                { $sort: { updatedAt: -1, _id: -1 } },
                { $skip: (page - 1) * limit },
                { $limit: limit },
                {
                    $lookup: {
                        from: 'orderItems',
                        localField: '_id',
                        foreignField: 'orderId',
                        as: 'orderItems',
                    },
                },
                {
                    $lookup: {
                        from: 'products',
                        localField: 'orderItems.productId',
                        foreignField: '_id',
                        as: 'productData',
                    },
                },
            ])
            .exec();

        const confirmable = await this.paymentService.getConfirmableKakaoPayOrderIds(result);
        return result.map((order) => ({
            ...order,
            canConfirmOrder:
                order.orderStatus === OrderStatus.PAUSE &&
                (!requiresKakaoPayPayment(order) || confirmable.has(String(order._id))),
            orderItems: order.orderItems?.map((item) => ({
                ...item,
                currency: item.currency ?? order.currency ?? 'USD',
            })),
        }));
    }

    public async updateOrder(memberId: ObjectId, input: OrderUpdate): Promise<Order> {
        const { _id, orderStatus } = input;
        memberId = shapeIntoMongoObjectId(memberId);
        const orderId = shapeIntoMongoObjectId(_id);

        const member = await this.memberModel.exists({ _id: memberId, memberStatus: MemberStatus.ACTIVE }).exec();
        if (!member) throw new ForbiddenException('An active member is required');

        const search: FilterQuery<Order> = {
            memberId: memberId,
            _id: orderId,
        };
        const targetOrder: Order = await this.orderModel.findOne(search).exec();
        if (!targetOrder) throw new NotFoundException('Order not found');
        if (targetOrder.orderStatus === orderStatus) return targetOrder;

        // PAUSE → PROCESS → FINISHED. A finished order has no next status.
        const nextStatus = {
            [OrderStatus.PAUSE]: OrderStatus.PROCESS,
            [OrderStatus.PROCESS]: OrderStatus.FINISHED,
            [OrderStatus.FINISHED]: null,
        }[targetOrder.orderStatus];
        if (orderStatus !== nextStatus) throw new BadRequestException('Invalid order status transition');

        if (orderStatus === OrderStatus.PROCESS) {
            const shop = await this.memberModel
                .exists({
                    _id: targetOrder.shopId,
                    memberType: MemberType.SHOP,
                    memberStatus: MemberStatus.ACTIVE,
                })
                .exec();
            if (!shop) throw new ForbiddenException('An active shop is required');
        }

        const requiresPayment = orderStatus === OrderStatus.PROCESS && requiresKakaoPayPayment(targetOrder);
        const result = requiresPayment
            ? await this.orderModel.db.transaction(async (session) => {
                  await this.paymentService.claimOrderProcessing(targetOrder, session);
                  return this.applyStatusChange(targetOrder, orderStatus, session);
              })
            : await this.applyStatusChange(targetOrder, orderStatus);

        await this.notificationService?.createNotification({
            notificationType: NotificationType.ORDER_STATUS_CHANGED,
            notificationGroup: NotificationGroup.ORDER,
            notificationTitle: 'Order status changed',
            notificationDesc: `The customer changed the order status to ${orderStatus}.`,
            authorId: new Types.ObjectId(String(memberId)),
            receiverId: new Types.ObjectId(String(targetOrder.shopId)),
            orderId,
        });
        return result;
    }

    private async applyStatusChange(order: Order, orderStatus: OrderStatus, session?: ClientSession): Promise<Order> {
        // The current status is part of the write so competing confirmations cannot apply effects twice.
        const result = await this.orderModel
            .findOneAndUpdate(
                { _id: order._id, memberId: order.memberId, orderStatus: order.orderStatus },
                { orderStatus },
                { new: true, session },
            )
            .exec();
        if (!result) throw new ConflictException('Order status changed; retry the request');
        if (orderStatus === OrderStatus.FINISHED) return result;

        const orderItems = await this.orderItemModel.find({ orderId: order._id }, null, { session }).exec();
        if (!orderItems.length) throw new ConflictException('Order contains no items');

        for (const item of orderItems) {
            const product = await this.productModel
                .findOneAndUpdate(
                    {
                        _id: item.productId,
                        memberId: order.shopId,
                        productStatus: ProductStatus.PROCESS,
                        deletedAt: null,
                        productLeftCount: { $gte: item.itemQuantity },
                    },
                    { $inc: { productLeftCount: -item.itemQuantity } },
                    { new: true, session },
                )
                .exec();
            if (!product) throw new ConflictException('Product unavailable or insufficient stock');
        }

        const updatedMember = await this.memberService.memberStatsEditor(
            {
                _id: order.memberId,
                targetKey: 'memberPoints',
                modifier: 1,
            },
            session,
        );
        if (!updatedMember) throw new ForbiddenException('An active member is required');
        return result;
    }
}
