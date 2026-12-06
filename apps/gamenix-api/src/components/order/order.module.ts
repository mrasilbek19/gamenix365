import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrderResolver } from './order.resolver';
import { OrderService } from './order.service';
import OrderSchema from '../../schemas/Order.model';
import OrderItemSchema from '../../schemas/OrderItem.model';
import ProductSchema from '../../schemas/Product.model';
import MemberSchema from '../../schemas/Member.model';
import { AuthModule } from '../auth/auth.module';
import { MemberModule } from '../member/member.module';
import { NotificationModule } from '../notification/notification.module';
import { MailModule } from '../mail/mail.module';
import { PaymentResolver } from '../payment/payment.resolver';
import { PaymentModule } from '../payment/payment.module';
import { PortoneWebhookController } from '../payment/portone-webhook.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: 'Order',
        schema: OrderSchema,
      },
      { name: 'OrderItem', schema: OrderItemSchema },
      { name: 'Product', schema: ProductSchema },
      { name: 'Member', schema: MemberSchema },
    ]),
    AuthModule,
    MemberModule,
    NotificationModule,
    MailModule,
    PaymentModule,
  ],
  providers: [OrderResolver, OrderService, PaymentResolver],
  controllers: [PortoneWebhookController],
  exports: [OrderService],
})
export class OrderModule {}
