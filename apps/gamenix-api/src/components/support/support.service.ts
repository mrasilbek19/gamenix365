import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, ObjectId } from 'mongoose';
import {
    SupportContentInput,
    SupportEntries,
    SupportEntry,
    SupportInquiryInput,
    SupportKind,
    SupportListInput,
    SupportReplyInput,
} from '../../libs/dto/support/support';
import { builtInFaq } from './built-in-faq';

@Injectable()
export class SupportService {
    constructor(@InjectModel('SupportEntry') private readonly supportModel: Model<SupportEntry>) {}

    private async list(
        filter: FilterQuery<SupportEntry>,
        page: number,
        defaults: SupportEntry[] = [],
    ): Promise<SupportEntries> {
        const offset = (page - 1) * 20;
        const [list, total] = await Promise.all([
            this.supportModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(offset).limit(20).lean().exec(),
            this.supportModel.countDocuments(filter).exec(),
        ]);
        return {
            list: [
                ...list,
                ...defaults.slice(Math.max(0, offset - total), Math.max(0, offset - total) + 20 - list.length),
            ],
            total: total + defaults.length,
        };
    }

    public getPublicSupport(input: SupportListInput): Promise<SupportEntries> {
        if (input.kind === SupportKind.INQUIRY) throw new BadRequestException('Inquiries are private.');
        return this.listContent(input, true);
    }

    public getSupportByAdmin(input: SupportListInput): Promise<SupportEntries> {
        return this.listContent(input, false);
    }

    private async listContent(input: SupportListInput, published: boolean): Promise<SupportEntries> {
        const { kind, page, category, locale } = input;
        const search = input.search?.trim();
        const term = search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : undefined;
        const filter: FilterQuery<SupportEntry> = { kind, ...(published && { published: true }) };
        const conditions: FilterQuery<SupportEntry>[] = [];
        if (term) conditions.push({ $or: [{ title: term }, { content: term }] });
        if (category === 'Support') conditions.push({ $or: [{ category }, { category: { $exists: false } }] });
        else if (category) conditions.push({ category });
        if (conditions.length) filter.$and = conditions;

        if (kind !== SupportKind.FAQ) return this.list(filter, page);
        const overrides = await this.supportModel
            .find({ kind, _id: { $in: builtInFaq.map(({ _id }) => _id) } })
            .select('_id')
            .lean()
            .exec();
        const replaced = new Set(overrides.map(({ _id }) => String(_id)));
        const defaults = builtInFaq
            .filter((faq) => !replaced.has(String(faq._id)) && (!category || faq.category === category))
            .map(({ _id, category, published, createdAt, title, content, kr, ru }) => ({
                _id,
                category,
                published,
                createdAt,
                title,
                content,
                ...(locale === 'kr' ? kr : locale === 'ru' ? ru : {}),
            }))
            .filter((faq) => !term || term.test(faq.title) || term.test(faq.content));
        return this.list(filter, page, defaults);
    }

    public getMySupportInquiries(ownerId: ObjectId, page: number): Promise<SupportEntries> {
        return this.list({ kind: SupportKind.INQUIRY, ownerId }, page);
    }

    public async saveSupportContent(ownerId: ObjectId, input: SupportContentInput): Promise<SupportEntry> {
        const { _id, kind, title, content, published } = input;
        if (kind === SupportKind.INQUIRY) throw new BadRequestException('Use the inquiry reply action.');
        if (!_id) return this.supportModel.create({ kind, ownerId, title, content, published });

        const builtIn = kind === SupportKind.FAQ && builtInFaq.find((faq) => String(faq._id) === _id);
        const entry = await this.supportModel
            .findOneAndUpdate(
                { _id, kind },
                {
                    $set: { title, content, published },
                    ...(builtIn && { $setOnInsert: { ownerId, category: builtIn.category } }),
                },
                { new: true, runValidators: true, upsert: !!builtIn },
            )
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
