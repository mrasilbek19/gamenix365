import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Member } from '../../libs/dto/member/member';
import { T } from '../../libs/types/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model, ObjectId, Types } from 'mongoose';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { isEmail } from 'class-validator';
import { Message } from '../../libs/enums/common.enum';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';

@Injectable()
export class AuthService {
    private readonly googleClient = new OAuth2Client();

    public async verifyGoogleToken(idToken: string): Promise<TokenPayload> {
        const audience = process.env.GOOGLE_CLIENT_ID?.trim();
        if (!audience) throw new ServiceUnavailableException('Google sign-in is not configured.');
        if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
            throw new UnauthorizedException('Invalid or expired Google credential.');
        }
        try {
            // Google's official verifier checks the signature, audience, issuer and token times.
            const ticket = await this.googleClient.verifyIdToken({ idToken, audience });
            const payload = ticket.getPayload();
            if (
                !payload ||
                payload.aud !== audience ||
                !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss) ||
                !Number.isFinite(payload.exp) ||
                payload.exp * 1000 <= Date.now() ||
                typeof payload.sub !== 'string' ||
                !payload.sub.trim() ||
                payload.sub.length > 255 ||
                payload.email_verified !== true ||
                typeof payload.email !== 'string' ||
                !isEmail(payload.email)
            ) {
                throw new Error('Invalid Google claims');
            }
            return payload;
        } catch {
            // Provider errors may contain tokens; never log or return them.
            throw new UnauthorizedException('Invalid or expired Google credential.');
        }
    }

    constructor(
        private jwtService: JwtService,
        @InjectModel('Member') private readonly memberModel: Model<Member>,
    ) {}

    public async hashPassword(memberPassword: string): Promise<string> {
        const salt = await bcrypt.genSalt();
        return await bcrypt.hash(memberPassword, salt);
    }

    public async comparePassword(password: string, hashedpassword: string): Promise<boolean> {
        return await bcrypt.compare(password, hashedpassword);
    }

    public async createToken(member: Member): Promise<string> {
        const payload: T = {};
        Object.keys(member['_doc'] ? member['_doc'] : member).map((ele) => {
            payload[`${ele}`] = member[`${ele}`];
        });
        delete payload.memberPassword;
        delete payload.googleSubject;
        delete payload.memberEmail;
        delete payload.memberEmailVerified;
        delete payload.memberEmailVersion;
        delete payload.emailVerificationRequestedAt;
        delete payload.emailVerificationWindowStart;
        delete payload.emailVerificationRequests;
        delete payload.passwordResetRequestedAt;
        delete payload.passwordResetWindowStart;
        delete payload.passwordResetRequests;
        return await this.jwtService.signAsync(payload);
    }

    public async authenticateMember(token: string, allowPendingShop = false): Promise<Member & { exp?: number }> {
        const claims = await this.verifyToken(token);
        const member = await this.getSessionMember(claims._id, allowPendingShop);
        return { ...member, exp: claims.exp };
    }

    public async getSessionMember(memberId: ObjectId | Types.ObjectId, allowPendingShop = false): Promise<Member> {
        const member = await this.memberModel
            .findOne({ _id: memberId, deletedAt: null })
            .select('_id memberType memberStatus memberNick memberImage')
            .lean()
            .exec();
        if (
            !member ||
            (member.memberStatus !== MemberStatus.ACTIVE &&
                !(
                    allowPendingShop &&
                    member.memberType === MemberType.SHOP &&
                    member.memberStatus === MemberStatus.PENDING
                ))
        ) {
            throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
        }
        return member;
    }

    public async verifyToken(token: string): Promise<Member & { exp?: number }> {
        try {
            const member = await this.jwtService.verifyAsync(token);
            if (!/^[a-f\d]{24}$/i.test(String(member._id))) throw new Error('Invalid member id');
            member._id = shapeIntoMongoObjectId(member._id);
            return member;
        } catch {
            // JWT errors are authentication failures; never expose provider details or credentials.
            throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
        }
    }
}
