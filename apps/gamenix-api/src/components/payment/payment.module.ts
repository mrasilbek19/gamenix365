import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { PortoneService } from './portone.service';
import { PaymentService } from './payment.service';
import { PaymentResolver } from './payment.resolver';
import { AuthModule } from '../auth/auth.module';
import PaymentSchema from '../../libs/schemas/Payment.model';
import OrderSchema from '../../schemas/Order.model';
import OrderItemSchema from '../../schemas/OrderItem.model';
import MemberSchema from '../../schemas/Member.model';
import ProductSchema from '../../schemas/Product.model';

@Module({
  imports: [
    HttpModule,
    AuthModule,
    MongooseModule.forFeature([
      { name: 'Payment', schema: PaymentSchema },
      { name: 'Order', schema: OrderSchema },
      { name: 'OrderItem', schema: OrderItemSchema },
      { name: 'Member', schema: MemberSchema },
      { name: 'Product', schema: ProductSchema },
    ]),
  ],
  providers: [PortoneService, PaymentService, PaymentResolver],
  exports: [PortoneService, PaymentService],
})
export class PaymentModule {}
