import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Notification, Notifications } from '../../libs/dto/notification/notification';
import { NotificationInput, NotificationsInquiry } from '../../libs/dto/notification/notification.input';
import { NotificationUpdate } from '../../libs/dto/notification/notification.update';
import { NotificationGroup, NotificationStatus } from '../../libs/enums/notification.enum';
import { Direction } from '../../libs/enums/common.enum';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { T } from '../../libs/types/common';
import { SocketGateway } from '../../socket/socket.gateway';
import { isCommunityEnabled } from '../../libs/community';

@Injectable()
export class NotificationService {
    constructor(
        @InjectModel('Notification') private readonly notificationModel: Model<Notification>,
        private readonly socketGateway: SocketGateway,
    ) {}

    // Notification failures must not fail the business operation that triggered them.
    public async createNotification(input: NotificationInput): Promise<boolean> {
        if (!isCommunityEnabled() && (input.articleId || input.notificationGroup === NotificationGroup.ARTICLE))
            return false;
        // Nobody should be notified about their own action.
        if (input.authorId && String(input.authorId) === String(input.receiverId)) return false;

        try {
            const created = await this.notificationModel.create(input);
            await this.socketGateway.sendNotification(input.receiverId, created);
            return true;
        } catch (err) {
            console.log('Error, Notification.model:', err instanceof Error ? err.message : err);
            return false;
        }
    }

    public async getNotifications(
        receiverId: Types.ObjectId,
        input: NotificationsInquiry,
        excludeCommunity?: boolean,
    ): Promise<Notifications> {
        receiverId = shapeIntoMongoObjectId(receiverId);
        const match: T = { receiverId: receiverId, ...this.communityFilter(excludeCommunity) };
        if (input.search?.notificationGroup) match.notificationGroup = input.search.notificationGroup;
        if (input.search?.notificationStatus) match.notificationStatus = input.search.notificationStatus;
        const { createdAtFrom, createdAtTo } = input.search ?? {};
        if (createdAtFrom && createdAtTo && createdAtFrom > createdAtTo) {
            throw new BadRequestException('createdAtFrom must be before createdAtTo');
        }
        if (createdAtFrom || createdAtTo) {
            match.createdAt = {};
            if (createdAtFrom) match.createdAt.$gte = createdAtFrom;
            if (createdAtTo) match.createdAt.$lte = createdAtTo;
        }

        const sort: T = { [input.sort ?? 'createdAt']: input.direction ?? Direction.DESC, _id: -1 };

        const result = await this.notificationModel
            .aggregate([
                { $match: match },
                { $sort: sort },
                {
                    $facet: {
                        list: [{ $skip: (input.page - 1) * input.limit }, { $limit: input.limit }],
                        metaCounter: [{ $count: 'total' }],
                    },
                },
            ])
            .exec();

        return result[0] ?? { list: [], metaCounter: [] };
    }

    public async getUnreadNotificationsCount(receiverId: Types.ObjectId, excludeCommunity?: boolean): Promise<number> {
        receiverId = shapeIntoMongoObjectId(receiverId);
        return await this.notificationModel
            .countDocuments({
                receiverId: receiverId,
                notificationStatus: NotificationStatus.WAIT,
                ...this.communityFilter(excludeCommunity),
            })
            .exec();
    }

    public async updateNotification(receiverId: Types.ObjectId, input: NotificationUpdate): Promise<Notification> {
        receiverId = shapeIntoMongoObjectId(receiverId);
        const notificationId = shapeIntoMongoObjectId(input.notificationId);

        // receiverId in the filter keeps a member from touching someone else's inbox.
        const result: Notification = await this.notificationModel
            .findOneAndUpdate(
                { _id: notificationId, receiverId: receiverId, ...this.communityFilter() },
                { $set: { notificationStatus: input.notificationStatus } },
                { new: true, runValidators: true },
            )
            .exec();
        if (!result) throw new NotFoundException('Notification not found');

        return result;
    }

    public async markAllNotificationsRead(receiverId: Types.ObjectId, excludeCommunity?: boolean): Promise<number> {
        receiverId = shapeIntoMongoObjectId(receiverId);
        const result = await this.notificationModel
            .updateMany(
                {
                    receiverId: receiverId,
                    notificationStatus: NotificationStatus.WAIT,
                    ...this.communityFilter(excludeCommunity),
                },
                { $set: { notificationStatus: NotificationStatus.READ } },
            )
            .exec();

        return result.modifiedCount;
    }

    private communityFilter(excludeCommunity?: boolean): T {
        return excludeCommunity || !isCommunityEnabled()
            ? { $nor: [{ notificationGroup: NotificationGroup.ARTICLE }, { articleId: { $ne: null } }] }
            : {};
    }
}
