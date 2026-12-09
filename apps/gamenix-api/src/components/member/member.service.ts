import {
    BadRequestException,
    ConflictException,
    Injectable,
    InternalServerErrorException,
    OnModuleInit,
    Optional,
    ServiceUnavailableException,
    UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AuthenticationOptions, Member, Members } from '../../libs/dto/member/member';
import {
    AgentsInquiry,
    LinkGoogleInput,
    LoginInput,
    MemberInput,
    MembersInquiry,
    PasswordResetInput,
    PasswordResetRequestInput,
    PasswordResetVerifyInput,
} from '../../libs/dto/member/member.input';
import { Direction, Message } from '../../libs/enums/common.enum';
import { MemberAuthType, MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { AuthService } from '../auth/auth.service';
import { MemberUpdate } from '../../libs/dto/member/member.update';
import { ObjectId } from 'mongoose';
import { PasswordReset, StatisticModifier, T } from '../../libs/types/common';
import { ViewService } from '../view/view.service';
import { ViewGroup } from '../../libs/enums/view.enum';
import { LikeService } from '../like/like.service';
import { LikeInput } from '../../libs/dto/like/like.input';
import { LikeGroup } from '../../libs/enums/like.enum';
import { Follower, Following, MeFollowed } from '../../libs/dto/follow/follow';
import { lookupAuthMemberLiked } from '../../libs/config';
import { isEmail } from 'class-validator';
import { NotificationService } from '../notification/notification.service';
import { MailService } from '../mail/mail.service';
import { NotificationGroup, NotificationType } from '../../libs/enums/notification.enum';
import { createHash, randomBytes, randomInt } from 'crypto';

const RESET_CODE_TTL_MINUTES = 3;
const RESET_SESSION_TTL_MINUTES = 10;
const MAX_RESET_ATTEMPTS = 5;
const resetMember = {
    deletedAt: null,
    $or: [{ memberStatus: MemberStatus.ACTIVE }, { memberStatus: MemberStatus.PENDING, memberType: MemberType.SHOP }],
};

@Injectable()
export class MemberService implements OnModuleInit {
    constructor(
        @InjectModel('Member') private readonly memberModel: Model<Member>,
        @InjectModel('Follow') private readonly followModel: Model<Follower | Following>,
        private authService: AuthService,
        private viewService: ViewService,
        private likeService: LikeService,
        @InjectModel('PasswordReset') private readonly passwordResetModel: Model<PasswordReset>,
        private readonly mailService: MailService,
        @Optional() private readonly notificationService?: NotificationService,
    ) {}

    public async onModuleInit(): Promise<void> {
        await this.memberModel.init();
    }

    public async assertActiveShop(memberId: ObjectId): Promise<void> {
        const shop = await this.memberModel
            .findOne({
                _id: memberId,
                memberType: MemberType.SHOP,
                memberStatus: MemberStatus.ACTIVE,
            })
            .lean()
            .exec();
        if (!shop) throw new BadRequestException('An active approved shop is required');
    }

    public authenticationOptions(): AuthenticationOptions {
        const { enabled, termsUrl, privacyUrl } = this.registrationPolicy();
        return {
            googleEnabled: Boolean(process.env.GOOGLE_CLIENT_ID?.trim()),
            passwordRecoveryEnabled: this.mailService.canSendMail(),
            registrationEnabled: enabled,
            termsUrl,
            privacyUrl,
        };
    }

    private registrationPolicy() {
        const terms = process.env.AUTH_TERMS_URL?.trim();
        const privacy = process.env.AUTH_PRIVACY_URL?.trim();
        const version = process.env.AUTH_POLICY_VERSION?.trim();
        const termsUrl = this.policyUrl(terms);
        const privacyUrl = this.policyUrl(privacy);
        if (termsUrl && privacyUrl && version) return { enabled: true, termsUrl, privacyUrl, version };

        // Incomplete policy configuration must not silently turn off consent.
        const enabled = !terms && !privacy && !version && process.env.AUTH_ALLOW_REGISTRATION_WITHOUT_POLICIES === 'true';
        return { enabled };
    }

    private policyUrl(value?: string): string | undefined {
        if (!value) return;
        try {
            const url = new URL(value);
            if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
        } catch {}
    }

    private requirePolicyAcceptance(accepted?: boolean) {
        const { enabled, version } = this.registrationPolicy();
        if (!enabled) throw new ServiceUnavailableException(Message.AUTH_REGISTRATION_UNAVAILABLE);
        if (!version) return {};
        if (accepted !== true) throw new BadRequestException(Message.AUTH_POLICIES_REQUIRED);
        return { policiesAcceptedAt: new Date(), acceptedPolicyVersion: version };
    }

    public async signup(input: MemberInput): Promise<Member> {
        const { acceptPolicies, ...member } = input;
        const acceptance = this.requirePolicyAcceptance(acceptPolicies);
        input = member;
        input.memberNick = input.memberNick.trim();
        input.memberPhone = input.memberPhone.trim();
        if (
            input.memberNick.length < 3 ||
            !/^\+?\d[\d ()-]{5,23}$/.test(input.memberPhone) ||
            !input.memberPassword.trim()
        )
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        input.memberPhone = input.memberPhone.replace(/[ ()-]/g, '');
        if (input.memberPhone.replace('+', '').length < 6) throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        this.prepareMemberEmail(input);
        // Password signup cannot claim a verified Google identity.
        input.memberAuthType = MemberAuthType.PHONE;
        const memberType = input.memberType ?? MemberType.USER;
        if (![MemberType.USER, MemberType.SHOP].includes(memberType)) {
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        this.prepareShopName(input);
        if (
            (memberType === MemberType.SHOP && !input.shopName) ||
            (memberType !== MemberType.SHOP && input.shopName !== undefined)
        ) {
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        if (memberType === MemberType.SHOP) (input as T).memberStatus = MemberStatus.PENDING;
        input.memberPassword = await this.authService.hashPassword(input.memberPassword);
        try {
            return await this.memberModel.create({ ...input, ...acceptance });
        } catch (err) {
            if (err.code !== 11000) throw err;
            if (err.keyPattern?.memberEmail) throw new ConflictException(Message.USED_MEMBER_EMAIL);
            if (err.keyPattern?.memberNick) throw new ConflictException(Message.USED_MEMBER_NICK);
            if (err.keyPattern?.memberPhone) throw new ConflictException(Message.USED_MEMBER_PHONE);
            throw new ConflictException(Message.USED_MEMBER_NICK_OR_PHONE);
        }
    }

    public async login(input: LoginInput): Promise<Member> {
        const { memberNick, memberPassword } = input;
        const response: Member = await this.memberModel
            .findOne({ memberNick, deletedAt: null })
            .select('+memberPassword')
            .exec();

        if (!response || response.memberStatus === MemberStatus.DELETE) {
            throw new InternalServerErrorException(Message.NO_MEMBER_NICK);
        } else if (response.memberStatus === MemberStatus.BLOCK) {
            throw new InternalServerErrorException(Message.BLOCKED_USER);
        }

        if (!response.memberPassword)
            throw new UnauthorizedException('Use Continue with Google to sign in to this account.');
        const isMatch = await this.authService.comparePassword(memberPassword, response.memberPassword);
        if (!isMatch) throw new InternalServerErrorException(Message.WRONG_PASSWORD);

        return response;
    }

    public async loginAndSignupWithGoogle(idToken: string, acceptPolicies?: boolean): Promise<Member> {
        const payload = await this.authService.verifyGoogleToken(idToken);
        let member = await this.memberModel.findOne({ googleSubject: payload.sub }).exec();
        if (!member) {
            const email = payload.email.trim().toLowerCase();
            if (await this.memberModel.exists({ memberEmail: email })) {
                throw new ConflictException(Message.AUTH_GOOGLE_LINK_FIRST);
            }
            const acceptance = this.requirePolicyAcceptance(acceptPolicies);
            let picture = '';
            try {
                const url = new URL(payload.picture ?? '');
                if (
                    url.protocol === 'https:' &&
                    url.hostname.endsWith('.googleusercontent.com') &&
                    !url.username &&
                    !url.password
                )
                    picture = url.href;
            } catch {}
            for (let attempt = 0; attempt < 3 && !member; attempt++) {
                try {
                    member = await this.memberModel.create({
                        ...acceptance,
                        googleSubject: payload.sub,
                        memberAuthType: MemberAuthType.GOOGLE,
                        memberType: MemberType.USER,
                        memberStatus: MemberStatus.ACTIVE,
                        memberNick: `g${randomBytes(5).toString('hex')}`,
                        memberEmail: email,
                        memberEmailVerified: true,
                        memberFullName: payload.name?.trim().slice(0, 100),
                        memberImage: picture,
                    });
                } catch (err) {
                    if (err.code !== 11000) throw err;
                    member = await this.memberModel.findOne({ googleSubject: payload.sub }).exec();
                    if (!member && err.keyPattern?.memberEmail) {
                        throw new ConflictException(Message.AUTH_GOOGLE_LINK_FIRST);
                    }
                    if (!member && !err.keyPattern?.memberNick) throw err;
                }
            }
        }
        if (!member) throw new InternalServerErrorException('Google sign-in could not be completed. Please try again.');
        if (member.memberStatus !== MemberStatus.ACTIVE || member.deletedAt) {
            throw new UnauthorizedException('This account cannot use Google sign-in.');
        }
        return member;
    }

    public async linkGoogle(
        session: { _id: ObjectId; sessionVersion?: number },
        input: LinkGoogleInput,
    ): Promise<boolean> {
        const search = {
            _id: session._id,
            memberStatus: MemberStatus.ACTIVE,
            deletedAt: null,
            sessionVersion: session.sessionVersion || { $in: [0, null] },
        };
        const member = await this.memberModel.findOne(search).select('+memberPassword +googleSubject').lean().exec();
        if (
            !member?.memberPassword ||
            !(await this.authService.comparePassword(input.memberPassword, member.memberPassword))
        ) {
            throw new BadRequestException(Message.WRONG_PASSWORD);
        }
        const { sub } = await this.authService.verifyGoogleToken(input.idToken);
        if (member.googleSubject === sub) return true;
        try {
            const result = await this.memberModel
                .updateOne(
                    { ...search, memberPassword: member.memberPassword, googleSubject: { $exists: false } },
                    { $set: { googleSubject: sub } },
                    { overwriteImmutable: true, runValidators: true },
                )
                .exec();
            if (result.modifiedCount === 1) return true;
            if (await this.memberModel.exists({ ...search, googleSubject: sub })) return true;
        } catch (err) {
            if (err.code !== 11000) throw err;
        }
        throw new ConflictException(Message.AUTH_GOOGLE_LINKED);
    }

    public async hasLinkedGoogle(memberId: ObjectId): Promise<boolean> {
        return Boolean(await this.memberModel.exists({ _id: memberId, googleSubject: { $type: 'string' } }));
    }

    public async requestPasswordReset(input: PasswordResetRequestInput): Promise<boolean> {
        if (!this.mailService.canSendMail()) throw new ServiceUnavailableException('Password recovery is unavailable.');
        const memberNick = input.memberNick;
        const memberEmail = input.memberEmail.trim().toLowerCase();

        const member: Member = await this.memberModel
            .findOne({ memberNick: memberNick, ...resetMember })
            .select('+memberEmail +memberPassword')
            .exec();

        if (!member?.memberPassword) return true;
        if ((member.memberEmail ?? '').trim().toLowerCase() !== memberEmail) return true;

        const recent = await this.passwordResetModel.exists({
            memberId: member._id,
            createdAt: { $gt: new Date(Date.now() - 60_000) },
        });
        if (recent) return true;

        await this.passwordResetModel.deleteMany({ memberId: member._id, consumedAt: null }).exec();

        const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
        const reset = await this.passwordResetModel.create({
            memberId: member._id,
            emailSnapshot: member.memberEmail,
            passwordSnapshot: member.memberPassword,
            codeHash: await this.authService.hashPassword(code),
            expiresAt: new Date(Date.now() + RESET_CODE_TTL_MINUTES * 60 * 1000),
        });

        try {
            await this.mailService.sendPasswordResetCode(
                member.memberEmail,
                member.memberNick,
                code,
                RESET_CODE_TTL_MINUTES,
            );
        } catch {
            await this.passwordResetModel
                .deleteOne({ _id: reset._id })
                .exec()
                .catch(() => undefined);
        }

        return true;
    }

    public async verifyPasswordResetCode(input: PasswordResetVerifyInput): Promise<string> {
        const memberNick = input.memberNick;

        const member: Member = await this.memberModel
            .findOne({ memberNick: memberNick, ...resetMember })
            .select('+memberEmail +memberPassword')
            .exec();
        if (!member) throw new BadRequestException(Message.INVALID_RESET_CODE);

        const reset: PasswordReset = await this.passwordResetModel
            .findOneAndUpdate(
                {
                    memberId: member._id,
                    emailSnapshot: member.memberEmail,
                    passwordSnapshot: member.memberPassword,
                    consumedAt: null,
                    expiresAt: { $gt: new Date() },
                    attempts: { $lt: MAX_RESET_ATTEMPTS },
                    resetTokenHash: { $exists: false },
                },
                { $inc: { attempts: 1 } },
                { new: true, sort: { createdAt: -1 } },
            )
            .exec();
        if (!reset) throw new BadRequestException(Message.INVALID_RESET_CODE);

        const isMatch = await this.authService.comparePassword(input.code, reset.codeHash);
        if (!isMatch) throw new BadRequestException(Message.INVALID_RESET_CODE);

        const resetToken = randomBytes(32).toString('hex');
        const result = await this.passwordResetModel
            .updateOne(
                {
                    _id: reset._id,
                    consumedAt: null,
                    expiresAt: { $gt: new Date() },
                    resetTokenHash: { $exists: false },
                },
                {
                    resetTokenHash: this.hashResetToken(resetToken),
                    expiresAt: new Date(Date.now() + RESET_SESSION_TTL_MINUTES * 60 * 1000),
                },
            )
            .exec();

        if (!result.modifiedCount) throw new BadRequestException(Message.INVALID_RESET_CODE);
        return resetToken;
    }

    public async resetPassword(input: PasswordResetInput): Promise<boolean> {
        const memberPassword = await this.authService.hashPassword(input.memberPassword);
        const reset: PasswordReset = await this.passwordResetModel
            .findOneAndUpdate(
                {
                    resetTokenHash: this.hashResetToken(input.resetToken),
                    consumedAt: null,
                    expiresAt: { $gt: new Date() },
                },
                { consumedAt: new Date() },
                { new: true },
            )
            .select('+passwordSnapshot')
            .exec();
        if (!reset) throw new BadRequestException(Message.EXPIRED_RESET_SESSION);

        const result = await this.memberModel
            .updateOne(
                {
                    _id: reset.memberId,
                    memberEmail: reset.emailSnapshot,
                    memberPassword: reset.passwordSnapshot,
                    ...resetMember,
                },
                { $set: { memberPassword }, $inc: { sessionVersion: 1 } },
            )
            .exec();
        if (!result.matchedCount) throw new InternalServerErrorException(Message.UPDATE_FAILED);

        return true;
    }

    /**
     * SHA-256 rather than bcrypt: the token is 256 CSPRNG bits, so there is no
     * dictionary to slow down, and a deterministic digest is what makes the reset
     * step a single indexed lookup instead of a bcrypt scan over every live request.
     * The six-digit code stays on bcrypt — it is guessable and needs the cost.
     */
    private hashResetToken(resetToken: string): string {
        return createHash('sha256').update(resetToken).digest('hex');
    }

    public async updateMember(
        memberId: ObjectId,
        input: MemberUpdate,
        sessionVersion = 0,
        memberStatus = MemberStatus.ACTIVE,
    ): Promise<Member> {
        if (
            memberStatus === MemberStatus.PENDING &&
            (!/^uploads\/member\/[a-f\d-]{36}\.(?:png|jpg|jpeg)$/i.test(input.memberImage ?? '') ||
                Object.entries(input).some(([key, value]) => key !== 'memberImage' && value !== undefined))
        ) {
            throw new UnauthorizedException(Message.NOT_ALLOWED_REQUEST);
        }
        if (input.memberType !== undefined || input.memberStatus !== undefined) {
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        this.prepareMemberEmail(input);
        this.prepareShopName(input);
        const search: T = {
            _id: memberId,
            memberStatus,
            ...(memberStatus === MemberStatus.PENDING && { memberType: MemberType.SHOP }),
            deletedAt: null,
            sessionVersion: sessionVersion || { $in: [0, null] },
        };
        if (input.shopName !== undefined) {
            if (input._id !== undefined && String(input._id) !== String(memberId)) {
                throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
            }
            search.memberType = MemberType.SHOP;
            const shop = await this.memberModel.findOne(search).lean().exec();
            if (!shop) throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        if (input.memberPassword !== undefined) {
            if (typeof input.memberPassword !== 'string' || !input.memberPassword.trim()) {
                throw new BadRequestException('Invalid member password');
            }
            input.memberPassword = await this.authService.hashPassword(input.memberPassword);
        }
        const update = { ...input, ...(input.memberPassword !== undefined && { $inc: { sessionVersion: 1 } }) };
        const result: Member = await this.memberModel
            .findOneAndUpdate(search, update, { new: true, runValidators: true })
            .exec()
            .catch((err) => {
                if (err.code === 11000 && (err.keyPattern?.memberEmail || err.keyValue?.memberEmail)) {
                    throw new BadRequestException(Message.USED_MEMBER_EMAIL);
                }
                throw err;
            });

        if (!result) {
            throw new InternalServerErrorException(Message.UPDATE_FAILED);
        }

        if (input.memberEmail !== undefined || input.memberPassword !== undefined) {
            await this.passwordResetModel
                .deleteMany({ memberId: result._id, consumedAt: null })
                .exec()
                .catch(() => undefined);
        }

        return result;
    }

    public async getMember(memberId: ObjectId, targetId: ObjectId): Promise<Member> {
        const search: T = {
            _id: targetId,
            memberStatus: {
                $in:
                    String(memberId) === String(targetId)
                        ? [MemberStatus.ACTIVE, MemberStatus.BLOCK, MemberStatus.PENDING, MemberStatus.DELETE]
                        : [MemberStatus.ACTIVE, MemberStatus.BLOCK],
            },
        };

        const targetMember = await this.memberModel.findOne(search).lean().exec();

        if (!targetMember) {
            throw new InternalServerErrorException(Message.NO_DATA_FOUND);
        }

        if (memberId) {
            const viewInput = { memberId: memberId, viewRefId: targetId, viewGroup: ViewGroup.MEMBER };
            const newView = await this.viewService.recordView(viewInput);
            if (newView) {
                await this.memberModel.findOneAndUpdate(search, { $inc: { memberViews: 1 } }, { new: true }).exec();
                targetMember.memberViews++;
            }

            const likeInput = { memberId: memberId, likeRefId: targetId, likeGroup: LikeGroup.MEMBER };
            targetMember.meLiked = await this.likeService.checkLikeExistence(likeInput);

            targetMember.meFollowed = await this.checkSubscription(memberId, targetId);
        }

        return targetMember;
    }

    public async getMemberEmail(memberId: ObjectId): Promise<Pick<Member, 'memberEmail' | 'memberEmailVerified'>> {
        return await this.memberModel
            .findOne({ _id: memberId })
            .select('memberEmail memberEmailVerified')
            .lean()
            .exec();
    }

    public async getAgents(memberId: ObjectId, input: AgentsInquiry): Promise<Members> {
        const { text } = input.search;

        const match: T = {
            memberType: MemberType.SHOP,
            memberStatus: MemberStatus.ACTIVE,
        };

        const sort: T = {
            [input?.sort ?? 'createdAt']: input?.direction ?? Direction.DESC,
        };

        if (text) {
            const searchText = { $regex: new RegExp(text, 'i') };
            match.$or = [{ shopName: searchText }, { memberFullName: searchText }, { memberNick: searchText }];
        }

        const result = await this.memberModel
            .aggregate([
                { $match: match },
                { $sort: sort },
                {
                    $facet: {
                        list: [
                            { $skip: (input.page - 1) * input.limit },
                            { $limit: input.limit },
                            { $project: { memberEmail: 0, memberEmailVerified: 0 } },
                            lookupAuthMemberLiked(memberId),
                        ],
                        metaCounter: [{ $count: 'total' }],
                    },
                },
            ])
            .exec();

        if (!result.length) {
            throw new InternalServerErrorException(Message.NO_DATA_FOUND);
        }

        return result[0];
    }

    public async likeTargetMember(memberId: ObjectId, likeRefId: ObjectId): Promise<Member> {
        const target: Member = await this.memberModel
            .findOne({ _id: likeRefId, memberStatus: MemberStatus.ACTIVE })
            .exec();
        if (!target) throw new InternalServerErrorException(Message.NO_DATA_FOUND);

        const input: LikeInput = {
            memberId: memberId,
            likeRefId: likeRefId,
            likeGroup: LikeGroup.MEMBER,
        };

        const modifier: number = await this.likeService.toggleLike(input);
        const result = await this.memberStatsEditor({ _id: likeRefId, targetKey: 'memberLikes', modifier: modifier });

        if (!result) throw new InternalServerErrorException(Message.SOMETHING_WENT_WRONG);
        return result;
    }

    public async getAllMembersByAdmin(input: MembersInquiry): Promise<Members> {
        const { memberStatus, memberType, text } = input.search;

        const match: T = {};
        const sort: T = {
            [input?.sort ?? 'createdAt']: input?.direction ?? Direction.DESC,
        };

        if (memberStatus) match.memberStatus = memberStatus;
        if (memberType) match.memberType = memberType;
        if (text) match.memberNick = { $regex: new RegExp(text, 'i') };

        const result = await this.memberModel
            .aggregate([
                { $match: match },
                { $sort: sort },
                {
                    $facet: {
                        list: [
                            { $skip: (input.page - 1) * input.limit },
                            { $limit: input.limit },
                            { $project: { memberEmail: 0, memberEmailVerified: 0 } },
                        ],
                        metaCounter: [{ $count: 'total' }],
                    },
                },
            ])
            .exec();

        if (!result.length) {
            throw new InternalServerErrorException(Message.NO_DATA_FOUND);
        }

        return result[0];
    }

    public async updateMemberByAdmin(input: MemberUpdate): Promise<Member> {
        const previousMember =
            input.memberStatus === undefined
                ? null
                : await this.memberModel.findOne({ _id: input._id }).select('memberType memberStatus').lean().exec();
        this.prepareMemberEmail(input);
        this.prepareShopName(input);
        const search: T = { _id: input._id };
        if (input.shopName !== undefined) {
            const member = await this.memberModel.findOne(search).lean().exec();
            const memberType = input.memberType === undefined ? member?.memberType : input.memberType;
            if (!member || memberType !== MemberType.SHOP) {
                throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
            }
            if (input.memberType !== MemberType.SHOP) search.memberType = MemberType.SHOP;
        }
        if (input.memberPassword !== undefined) {
            if (typeof input.memberPassword !== 'string' || !input.memberPassword.trim()) {
                throw new BadRequestException('Invalid member password');
            }
            input.memberPassword = await this.authService.hashPassword(input.memberPassword);
        }
        const update: T = { ...input };
        if (
            input.memberPassword !== undefined ||
            input.memberType !== undefined ||
            input.memberStatus === MemberStatus.BLOCK ||
            input.memberStatus === MemberStatus.DELETE
        ) {
            update.$inc = { sessionVersion: 1 };
        }
        if (input.memberType !== undefined && input.memberType !== MemberType.SHOP) {
            update.$unset = { shopName: 1 };
        }
        const result: Member = await this.memberModel
            .findOneAndUpdate(search, update, { new: true, runValidators: true })
            .exec()
            .catch((err) => {
                if (err.code === 11000 && (err.keyPattern?.memberEmail || err.keyValue?.memberEmail)) {
                    throw new BadRequestException(Message.USED_MEMBER_EMAIL);
                }
                throw err;
            });
        if (!result) throw new InternalServerErrorException(Message.UPDATE_FAILED);
        if (input.memberEmail !== undefined || input.memberPassword !== undefined) {
            await this.passwordResetModel
                .deleteMany({ memberId: result._id, consumedAt: null })
                .exec()
                .catch(() => undefined);
        }

        if (
            previousMember?.memberType === MemberType.SHOP &&
            previousMember.memberStatus === MemberStatus.PENDING &&
            result.memberType === MemberType.SHOP &&
            [MemberStatus.ACTIVE, MemberStatus.BLOCK].includes(result.memberStatus)
        ) {
            const approved = result.memberStatus === MemberStatus.ACTIVE;
            await this.notificationService?.createNotification({
                notificationType: approved ? NotificationType.SHOP_APPROVED : NotificationType.SHOP_REJECTED,
                notificationGroup: NotificationGroup.SHOP,
                notificationTitle: approved ? 'Shop approved' : 'Shop application rejected',
                notificationDesc: approved
                    ? 'Your shop can now use the marketplace.'
                    : 'Your shop application was rejected.',
                receiverId: new Types.ObjectId(String(result._id)),
            });
        }

        return result;
    }

    private prepareShopName(input: MemberInput | MemberUpdate): void {
        if (input.shopName === undefined) return;
        if (typeof input.shopName !== 'string') throw new BadRequestException('Invalid shop name');
        input.shopName = input.shopName.trim();
        if (!input.shopName || input.shopName.length > 100) throw new BadRequestException('Invalid shop name');
    }

    private prepareMemberEmail(input: MemberInput | MemberUpdate): void {
        if (Object.prototype.hasOwnProperty.call(input, 'memberEmailVerified')) {
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        if (input.memberEmail === undefined) return;
        if (input.memberEmail !== null) {
            if (typeof input.memberEmail !== 'string') throw new BadRequestException('Invalid member email');
            input.memberEmail = input.memberEmail.trim().toLowerCase();
            if (!isEmail(input.memberEmail)) throw new BadRequestException('Invalid member email');
        }
        // An explicit email submission (including clearing it) always requires verification again.
        (input as T).memberEmailVerified = false;
    }

    private async checkSubscription(followerId: ObjectId, followingId: ObjectId): Promise<MeFollowed[]> {
        const result = await this.followModel.findOne({ followingId: followingId, followerId: followerId }).exec();
        return result ? [{ followerId: followerId, followingId: followingId, myFollowing: true }] : [];
    }

    public async memberStatsEditor(input: StatisticModifier, session?: ClientSession): Promise<Member> {
        const { _id, targetKey, modifier } = input;

        return await this.memberModel
            .findByIdAndUpdate(
                _id,
                {
                    $inc: { [targetKey]: modifier },
                },
                { new: true, session },
            )
            .exec();
    }
}
