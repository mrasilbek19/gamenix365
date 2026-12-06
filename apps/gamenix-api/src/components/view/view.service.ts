import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, ObjectId } from 'mongoose';
import { View } from '../../libs/dto/view/view';
import { ViewInput } from '../../libs/dto/view/view.input';
import { T } from '../../libs/types/common';
import { lookupVisit } from '../../libs/config';
import { Products } from '../../libs/dto/product/product';
import { OrdinaryInquiry } from '../../libs/dto/product/product.input';
import { ViewGroup } from '../../libs/enums/view.enum';

@Injectable()
export class ViewService {
    constructor(@InjectModel('View') private readonly viewModel: Model<View>) {}

    public async recordView(input: ViewInput): Promise<View | null> {
        const { memberId, viewRefId } = input;
        const existingView = await this.viewModel.findOne({ memberId, viewRefId }).exec();
        if (existingView) return null;

        console.log('-- New View Insert --');
        return this.viewModel.create(input);
    }

    public async getVisitedProducts(memberId: ObjectId, input: OrdinaryInquiry): Promise<Products> {
        const { page, limit } = input;
        const match: T = {
            viewGroup: ViewGroup.PRODUCT,
            memberId: memberId,
        };

        const data: T = await this.viewModel
            .aggregate([
                { $match: match },
                { $sort: { updatedAt: -1 } },
                {
                    $lookup: {
                        from: 'products',
                        localField: 'viewRefId',
                        foreignField: '_id',
                        as: 'visitedProduct',
                    },
                },
                { $unwind: '$visitedProduct' },
                {
                    $facet: {
                        list: [
                            { $skip: (page - 1) * limit },
                            { $limit: limit },
                            lookupVisit,
                            { $unwind: '$visitedProduct.memberData' },
                        ],
                        metaCounter: [{ $count: 'total' }],
                    },
                },
            ])
            .exec();

        return {
            list: data[0].list.map((item) => item.visitedProduct),
            metaCounter: data[0].metaCounter,
        };
    }
}
