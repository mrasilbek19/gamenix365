import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Member } from '../../libs/dto/member/member';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { jwtSettings } from './auth.config';
import { AuthSession } from '../../schemas/AuthSession.model';
import { InjectModel } from '@nestjs/mongoose';
import { Model, ObjectId, Types } from 'mongoose';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { isEmail } from 'class-validator';
import { Message } from '../../libs/enums/common.enum';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';

export type SessionMember = Member & { exp: number; sessionId: string; sessionExpiresAt: number };
type RefreshClaims = { sub: string; sid: string; exp: number; jti: string; tokenType: 'refresh' };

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
        @InjectModel('AuthSession') private readonly sessionModel: Model<AuthSession>,
    ) {}

    public async hashPassword(memberPassword: string): Promise<string> {
        const salt = await bcrypt.genSalt();
        return await bcrypt.hash(memberPassword, salt);
    }

    public async comparePassword(password: string, hashedpassword: string): Promise<boolean> {
        return await bcrypt.compare(password, hashedpassword);
    }

    public async createToken(
        member: Member,
        sessionId: string,
        sessionExpiresAt: number,
        previousAccessExpiry = sessionExpiresAt,
    ): Promise<string> {
        const { accessSecret, accessTtl } = jwtSettings();
        const exp = Math.min(Math.floor(Date.now() / 1000) + accessTtl, sessionExpiresAt, previousAccessExpiry);
        const payload = {
            _id: member._id,
            memberType: member.memberType,
            memberStatus: member.memberStatus,
            memberAuthType: member.memberAuthType,
            memberPhone: member.memberPhone,
            memberNick: member.memberNick,
            shopName: member.shopName,
            memberFullName: member.memberFullName,
            memberImage: member.memberImage,
            memberAddress: member.memberAddress,
            memberDesc: member.memberDesc,
            memberProducts: member.memberProducts,
            memberRank: member.memberRank,
            memberArticles: member.memberArticles,
            memberPoints: member.memberPoints,
            memberLikes: member.memberLikes,
            memberViews: member.memberViews,
            memberWarnings: member.memberWarnings,
            memberBlocks: member.memberBlocks,
            sessionVersion: member.sessionVersion ?? 0,
            sessionId,
            sessionExpiresAt,
            tokenType: 'access',
            exp,
        };
        return this.jwtService.signAsync(payload, { secret: accessSecret });
    }

    public async createSession(member: Member, previousExpiry?: number) {
        const { refreshTtl } = jwtSettings();
        const now = Math.floor(Date.now() / 1000);
        const expiresAt = previousExpiry ?? now + refreshTtl;
        if (expiresAt <= now) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);

        const sessionId = randomUUID();
        const [accessToken, refreshToken] = await Promise.all([
            this.createToken(member, sessionId, expiresAt),
            this.signRefresh(String(member._id), sessionId, expiresAt),
        ]);
        await this.sessionModel.create({
            _id: sessionId,
            memberId: member._id,
            sessionVersion: member.sessionVersion ?? 0,
            tokenHash: this.hashToken(refreshToken),
            expiresAt: new Date(expiresAt * 1000),
        });
        return { accessToken, refreshToken, expiresAt };
    }

    public async rotateSession(token: string) {
        const claims = await this.verifyRefresh(token);
        const member = await this.getSessionMember(shapeIntoMongoObjectId(claims.sub), true, true);
        const [accessToken, refreshToken] = await Promise.all([
            this.createToken(member, claims.sid, claims.exp),
            this.signRefresh(claims.sub, claims.sid, claims.exp),
        ]);
        const updated = await this.sessionModel
            .updateOne(
                {
                    _id: claims.sid,
                    memberId: member._id,
                    sessionVersion: member.sessionVersion ?? 0,
                    tokenHash: this.hashToken(token),
                    expiresAt: { $gt: new Date() },
                },
                { $set: { tokenHash: this.hashToken(refreshToken) } },
            )
            .exec();
        if (updated.modifiedCount !== 1) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
        return { accessToken, refreshToken, expiresAt: claims.exp };
    }

    public async logout(refreshToken: string, accessToken?: string): Promise<boolean> {
        let memberId: ObjectId | undefined;
        let version: number | undefined;
        try {
            const claims = await this.verifyRefresh(refreshToken);
            const session = await this.sessionModel
                .findOne({
                    _id: claims.sid,
                    memberId: claims.sub,
                    tokenHash: this.hashToken(refreshToken),
                    expiresAt: { $gt: new Date() },
                })
                .lean()
                .exec();
            if (session) {
                memberId = shapeIntoMongoObjectId(String(session.memberId));
                version = session.sessionVersion;
            }
        } catch (error) {
            if (!(error instanceof UnauthorizedException)) throw error;
        }
        if (!memberId && accessToken) {
            try {
                const claims = await this.verifyToken(accessToken);
                memberId = claims._id;
                version = claims.sessionVersion;
            } catch (error) {
                if (!(error instanceof UnauthorizedException)) throw error;
            }
        }
        return memberId ? this.revokeSessions(memberId, version) : true;
    }

    private signRefresh(memberId: string, sessionId: string, exp: number): Promise<string> {
        return this.jwtService.signAsync(
            { sub: memberId, sid: sessionId, exp, jti: randomUUID(), tokenType: 'refresh' },
            { secret: jwtSettings().refreshSecret },
        );
    }

    private async verifyRefresh(token: string): Promise<RefreshClaims> {
        const { refreshSecret } = jwtSettings();
        try {
            const claims = await this.jwtService.verifyAsync<RefreshClaims>(token, { secret: refreshSecret });
            if (claims.tokenType !== 'refresh' || !claims.sid || !claims.exp || !/^[a-f\d]{24}$/i.test(claims.sub)) {
                throw new Error('Invalid session');
            }
            return claims;
        } catch {
            throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
        }
    }

    private hashToken(token: string): string {
        return createHash('sha256').update(token).digest('hex');
    }

    public async authenticateMember(token: string, allowPendingShop = false): Promise<SessionMember> {
        const claims = await this.verifyToken(token);
        return this.refreshSession(claims, allowPendingShop);
    }

    public async refreshSession(session: SessionMember, allowPendingShop = false): Promise<SessionMember> {
        const member = await this.getSessionMember(session._id, allowPendingShop);
        if (
            (member.sessionVersion ?? 0) !== (session.sessionVersion ?? 0) ||
            !session.exp ||
            session.exp * 1000 <= Date.now()
        ) {
            throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
        }
        return {
            ...member,
            exp: session.exp,
            sessionId: session.sessionId,
            sessionExpiresAt: session.sessionExpiresAt,
        };
    }

    public async revokeSessions(memberId: ObjectId, sessionVersion = 0): Promise<boolean> {
        await this.memberModel
            .updateOne(
                { _id: memberId, sessionVersion: sessionVersion || { $in: [0, null] } },
                { $inc: { sessionVersion: 1 } },
            )
            .exec();
        return true;
    }

    public async getSessionMember(
        memberId: ObjectId | Types.ObjectId,
        allowPendingShop = false,
        full = false,
    ): Promise<Member> {
        const query = this.memberModel.findOne({ _id: memberId, deletedAt: null });
        if (!full) query.select('_id memberType memberStatus memberNick memberImage sessionVersion');
        const member = await query.lean().exec();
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

    public async verifyToken(token: string): Promise<SessionMember> {
        const { accessSecret } = jwtSettings();
        try {
            const member = await this.jwtService.verifyAsync(token, { secret: accessSecret });
            if (
                member.tokenType !== 'access' ||
                !member.sessionId ||
                !Number.isInteger(member.sessionExpiresAt) ||
                !Number.isInteger(member.exp) ||
                member.exp > member.sessionExpiresAt ||
                !/^[a-f\d]{24}$/i.test(String(member._id))
            ) {
                throw new Error('Invalid session');
            }
            member._id = shapeIntoMongoObjectId(member._id);
            return member;
        } catch {
            // JWT errors are authentication failures; never expose provider details or credentials.
            throw new UnauthorizedException(Message.NOT_AUTHENTICATED);
        }
    }
}
