import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, ObjectId } from 'mongoose';
import {
    SupportContentInput,
    SupportEntries,
    SupportEntry,
    SupportInquiryInput,
    SupportKind,
    SupportReplyInput,
} from '../../libs/dto/support/support';

@Injectable()
export class SupportService {
    constructor(@InjectModel('SupportEntry') private readonly supportModel: Model<SupportEntry>) {}

    private async list(filter: FilterQuery<SupportEntry>, page: number): Promise<SupportEntries> {
        const [list, total] = await Promise.all([
            this.supportModel
                .find(filter)
                .sort({ createdAt: -1, _id: -1 })
                .skip((page - 1) * 20)
                .limit(20)
                .lean()
                .exec(),
            this.supportModel.countDocuments(filter).exec(),
        ]);
        return { list, total };
    }

    public getPublicSupport(kind: SupportKind, page: number): Promise<SupportEntries> {
        if (kind === SupportKind.INQUIRY) throw new BadRequestException('Inquiries are private.');
        return this.list({ kind, published: true }, page);
    }

    public getSupportByAdmin(kind: SupportKind, page: number): Promise<SupportEntries> {
        return this.list({ kind }, page);
    }

    public getMySupportInquiries(ownerId: ObjectId, page: number): Promise<SupportEntries> {
        return this.list({ kind: SupportKind.INQUIRY, ownerId }, page);
    }

    public async saveSupportContent(ownerId: ObjectId, input: SupportContentInput): Promise<SupportEntry> {
        const { _id, kind, title, content, published } = input;
        if (kind === SupportKind.INQUIRY) throw new BadRequestException('Use the inquiry reply action.');
        if (!_id) return this.supportModel.create({ kind, ownerId, title, content, published });

        const entry = await this.supportModel
            .findOneAndUpdate({ _id, kind }, { title, content, published }, { new: true, runValidators: true })
            .exec();
        if (!entry) throw new NotFoundException('Support entry not found.');
        return entry;
    }

    public async createSupportInquiry(ownerId: ObjectId, input: SupportInquiryInput): Promise<SupportEntry> {
        return this.supportModel.create({
            kind: SupportKind.INQUIRY,
            ownerId,
            title: input.title,
            content: input.content,
        });
    }

    public async replySupportInquiry(input: SupportReplyInput): Promise<SupportEntry> {
        const entry = await this.supportModel
            .findOneAndUpdate(
                { _id: input._id, kind: SupportKind.INQUIRY },
                { reply: input.reply },
                { new: true, runValidators: true },
            )
            .exec();
        if (!entry) throw new NotFoundException('Support entry not found.');
        return entry;
    }
}
