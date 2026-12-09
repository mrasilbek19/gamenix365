import { Args, Context, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { MemberService } from './member.service';
import { AuthService, SessionMember } from '../auth/auth.service';
import { BadRequestException, ForbiddenException, SetMetadata, UseGuards } from '@nestjs/common';
import {
    AgentsInquiry,
    GoogleLoginInput,
    LinkGoogleInput,
    LoginInput,
    MemberInput,
    MembersInquiry,
    PasswordResetInput,
    PasswordResetRequestInput,
    PasswordResetVerifyInput,
} from '../../libs/dto/member/member.input';
import { AuthenticationOptions, Member, Members } from '../../libs/dto/member/member';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { ObjectId } from 'mongoose';
import { MemberStatus, MemberType } from '../../libs/enums/member.enum';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MemberUpdate } from '../../libs/dto/member/member.update';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { WithoutGuard } from '../auth/guards/without.guard';
import { Message } from '../../libs/enums/common.enum';
import { GraphQLUpload, FileUpload } from 'graphql-upload';
import type { Request, Response } from 'express';
import { browserOrigins } from '../../libs/browser-origins';
import { jwtSettings } from '../auth/auth.config';
import { join } from 'node:path';
import { randomUUID } from 'crypto';
import { mkdir, open, unlink } from 'fs/promises';
import { imageExtension, uploadDirectory, uploadMaxBytes, uploadMaxFiles } from '../../libs/uploads';

type AuthContext = { req: Request; res: Response };
const refreshCookie = 'gamenix_refresh';
const refreshCookieOptions = () => ({
    httpOnly: true,
    secure: jwtSettings().secure,
    sameSite: 'lax' as const,
    path: '/graphql',
});

@Resolver(() => Member)
export class MemberResolver {
    constructor(
        private readonly memberService: MemberService,
        private readonly authService: AuthService,
    ) {}

    // Applies to every Member result, including members loaded through aggregation lookups.
    @ResolveField(() => String, { nullable: true })
    public async memberEmail(@Parent() member: Member, @AuthMember('_id') memberId: ObjectId): Promise<string | null> {
        if (!memberId || String(memberId) !== String(member._id)) return null;
        const result = await this.memberService.getMemberEmail(memberId);
        return result?.memberEmail ?? null;
    }

    @ResolveField(() => Boolean, { nullable: true })
    public async memberEmailVerified(
        @Parent() member: Member,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<boolean | null> {
        if (!memberId || String(memberId) !== String(member._id)) return null;
        const result = await this.memberService.getMemberEmail(memberId);
        return result ? (result.memberEmailVerified ?? false) : null;
    }

    @ResolveField(() => String)
    public memberPhone(@Parent() member: Member): string {
        // Preserve the existing non-null GraphQL output for Google users without a phone.
        return member.memberPhone ?? '';
    }

    @Query(() => AuthenticationOptions)
    public authenticationOptions(): AuthenticationOptions {
        return this.memberService.authenticationOptions();
    }

    @UseGuards(AuthGuard)
    @Query(() => Boolean)
    public googleConnected(@AuthMember('_id') memberId: ObjectId): Promise<boolean> {
        return this.memberService.hasLinkedGoogle(memberId);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Boolean)
    public linkGoogleAccount(
        @Args('input') input: LinkGoogleInput,
        @AuthMember() member: SessionMember,
        @Context() context: AuthContext,
    ): Promise<boolean> {
        this.checkAuthOrigin(context);
        return this.memberService.linkGoogle(member, input);
    }

    @Mutation(() => Member)
    public async loginAndSignupWithGoogle(
        @Args('input') input: GoogleLoginInput,
        @Context() context: AuthContext,
    ): Promise<Member> {
        this.checkAuthOrigin(context);
        return this.startSession(
            await this.memberService.loginAndSignupWithGoogle(input.idToken, input.acceptPolicies),
            context,
        );
    }

    @Mutation(() => Member)
    public async signup(@Args('input') input: MemberInput, @Context() context: AuthContext): Promise<Member> {
        this.checkAuthOrigin(context);
        return this.startSession(await this.memberService.signup(input), context);
    }

    @Mutation(() => Member)
    public async login(@Args('input') input: LoginInput, @Context() context: AuthContext): Promise<Member> {
        this.checkAuthOrigin(context);
        return this.startSession(await this.memberService.login(input), context);
    }

    @Mutation(() => String)
    public async refreshAccessToken(@Context() context: AuthContext): Promise<string> {
        this.checkAuthOrigin(context);
        const session = await this.authService.rotateSession(this.readRefreshCookie(context.req));
        this.writeRefreshCookie(context.res, session);
        return session.accessToken;
    }

    @Mutation(() => Boolean)
    public async logout(@Context() context: AuthContext): Promise<boolean> {
        this.checkAuthOrigin(context);
        const accessToken = /^Bearer (\S+)$/i.exec(context.req.headers.authorization ?? '')?.[1];
        const ended = await this.authService.logout(this.readRefreshCookie(context.req), accessToken);
        context.res.clearCookie(refreshCookie, refreshCookieOptions());
        return ended;
    }

    private checkAuthOrigin({ req, res }: AuthContext): void {
        const origin = req.headers.origin;
        if (
            (origin || process.env.GAMENIX_AUTH_TEST_MODE === 'true') &&
            !browserOrigins({ includePublicHttp: false }).includes(origin ?? '')
        ) {
            throw new ForbiddenException(Message.AUTH_ORIGIN_NOT_ALLOWED);
        }
        res.setHeader('Cache-Control', 'no-store');
    }

    private readRefreshCookie(req: Request): string {
        const prefix = refreshCookie + '=';
        return (
            req.headers.cookie
                ?.split(';')
                .map((value) => value.trim())
                .find((value) => value.startsWith(prefix))
                ?.slice(prefix.length) ?? ''
        );
    }

    private writeRefreshCookie(res: Response, session: { refreshToken: string; expiresAt: number }): void {
        res.cookie(refreshCookie, session.refreshToken, {
            ...refreshCookieOptions(),
            expires: new Date(session.expiresAt * 1000),
        });
    }

    private async startSession(member: Member, context: AuthContext, previousExpiry?: number): Promise<Member> {
        const session = await this.authService.createSession(member, previousExpiry);
        this.writeRefreshCookie(context.res, session);
        member.accessToken = session.accessToken;
        return member;
    }

    @Mutation(() => Boolean)
    public async requestPasswordReset(@Args('input') input: PasswordResetRequestInput): Promise<boolean> {
        return await this.memberService.requestPasswordReset(input);
    }

    @Mutation(() => String)
    public async verifyPasswordResetCode(@Args('input') input: PasswordResetVerifyInput): Promise<string> {
        return await this.memberService.verifyPasswordResetCode(input);
    }

    @Mutation(() => Boolean)
    public async resetPassword(@Args('input') input: PasswordResetInput): Promise<boolean> {
        return await this.memberService.resetPassword(input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Member)
    @SetMetadata('allowPendingShop', true)
    public async updateMember(
        @Args('input') input: MemberUpdate,
        @AuthMember() session: SessionMember,
        @Context() context: AuthContext,
    ): Promise<Member> {
        this.checkAuthOrigin(context);
        if (input.shopName !== undefined && String(input._id) !== String(session._id)) {
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        delete input._id;
        const changedPassword = input.memberPassword !== undefined;
        const member = await this.memberService.updateMember(
            session._id,
            input,
            session.sessionVersion,
            session.memberStatus,
        );
        if (changedPassword) return this.startSession(member, context, session.sessionExpiresAt);
        member.accessToken = await this.authService.createToken(
            member,
            session.sessionId,
            session.sessionExpiresAt,
            session.exp,
        );
        return member;
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Boolean)
    @SetMetadata('allowPendingShop', true)
    public async revokeSessions(
        @AuthMember() member: SessionMember,
        @Context() context: AuthContext,
    ): Promise<boolean> {
        this.checkAuthOrigin(context);
        const ended = await this.authService.revokeSessions(member._id, member.sessionVersion);
        context.res.clearCookie(refreshCookie, refreshCookieOptions());
        return ended;
    }

    @UseGuards(AuthGuard)
    @Query(() => String)
    public async checkAuth(@AuthMember('memberNick') memberNick: string): Promise<string> {
        return `Hi ${memberNick}`;
    }

    @Roles(MemberType.USER, MemberType.SHOP)
    @UseGuards(RolesGuard)
    @Query(() => String)
    public async checkAuthRoles(@AuthMember() authmember: Member): Promise<string> {
        return `Hi ${authmember.memberNick} you are ${authmember.memberType} (memberId: ${authmember._id})`;
    }

    @UseGuards(WithoutGuard)
    @Query(() => Member)
    public async getMember(@Args('memberId') input: string, @AuthMember('_id') memberId: ObjectId): Promise<Member> {
        const targetId = shapeIntoMongoObjectId(input);
        return await this.memberService.getMember(memberId, targetId);
    }

    @UseGuards(WithoutGuard)
    @Query(() => Members)
    public async getAgents(
        @Args('input') input: AgentsInquiry,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Members> {
        return await this.memberService.getAgents(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Member)
    public async likeTargetMember(
        @Args('memberId') input: string,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Member> {
        const likeRefId = shapeIntoMongoObjectId(input);
        return await this.memberService.likeTargetMember(memberId, likeRefId);
    }

    /* ADMIN */
    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Query(() => Members)
    public async getAllMembersByAdmin(@Args('input') input: MembersInquiry): Promise<Members> {
        return await this.memberService.getAllMembersByAdmin(input);
    }
    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Mutation(() => Member)
    public async updateMemberByAdmin(@Args('input') input: MemberUpdate): Promise<Member> {
        return this.memberService.updateMemberByAdmin(input);
    }

    @UseGuards(AuthGuard)
    @SetMetadata('allowPendingShop', true)
    @Mutation(() => [String])
    public async imagesUploader(
        @Args('files', { type: () => [GraphQLUpload] }) files: Promise<FileUpload>[],
        @Args('target') target: string,
        @AuthMember() member: SessionMember,
    ): Promise<string[]> {
        if (member.memberStatus === MemberStatus.PENDING && (target !== 'member' || files.length !== 1)) {
            throw new ForbiddenException(Message.NOT_ALLOWED_REQUEST);
        }
        if (!['member', 'article', 'property', 'product', 'event'].includes(target)) {
            throw new BadRequestException('Invalid upload target');
        }
        if (!files.length || files.length > uploadMaxFiles) throw new BadRequestException('Invalid upload count');

        const directory = join(uploadDirectory(), target);
        await mkdir(directory, { recursive: true });
        const filenames: string[] = [];
        try {
            for (const file of files) {
                const { createReadStream } = await file;
                const chunks: Buffer[] = [];
                let bytes = 0;
                for await (const chunk of createReadStream()) {
                    bytes += chunk.length;
                    if (bytes > uploadMaxBytes) throw new BadRequestException('Image exceeds the size limit');
                    chunks.push(chunk);
                }
                const image = Buffer.concat(chunks, bytes);
                const extension = imageExtension(image);
                if (!extension) throw new BadRequestException(Message.PROVIDE_ALLOWED_FORMAT);
                const filename = randomUUID() + '.' + extension;
                const output = await open(join(directory, filename), 'wx');
                filenames.push(filename);
                try {
                    await output.writeFile(image);
                } finally {
                    await output.close();
                }
            }
            return filenames.map((filename) => 'uploads/' + target + '/' + filename);
        } catch (error) {
            await Promise.allSettled(filenames.map((filename) => unlink(join(directory, filename))));
            throw error;
        }
    }
}
