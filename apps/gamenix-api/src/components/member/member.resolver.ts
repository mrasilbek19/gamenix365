import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { MemberService } from './member.service';
import { AuthService, SessionMember } from '../auth/auth.service';
import { BadRequestException, SetMetadata, UseGuards } from '@nestjs/common';
import {
    AgentsInquiry,
    GoogleLoginInput,
    LoginInput,
    MemberInput,
    MembersInquiry,
    PasswordResetInput,
    PasswordResetRequestInput,
    PasswordResetVerifyInput,
} from '../../libs/dto/member/member.input';
import { Member, Members } from '../../libs/dto/member/member';
import { AuthGuard } from '../auth/guards/auth.guard';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { ObjectId } from 'mongoose';
import { MemberType } from '../../libs/enums/member.enum';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MemberUpdate } from '../../libs/dto/member/member.update';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { WithoutGuard } from '../auth/guards/without.guard';
import { Message } from '../../libs/enums/common.enum';
import { GraphQLUpload, FileUpload } from 'graphql-upload';
import { randomUUID } from 'crypto';
import { mkdir, open, unlink } from 'fs/promises';
import { imageExtension, uploadMaxBytes, uploadMaxFiles } from '../../libs/uploads';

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

    @Mutation(() => Member)
    public async loginAndSignupWithGoogle(@Args('input') input: GoogleLoginInput): Promise<Member> {
        return await this.memberService.loginAndSignupWithGoogle(input.idToken);
    }

    @Mutation(() => Member)
    public async signup(@Args('input') input: MemberInput): Promise<Member> {
        console.log('Mutation: signup');
        return await this.memberService.signup(input);
    }

    @Mutation(() => Member)
    public async login(@Args('input') input: LoginInput): Promise<Member> {
        console.log('Mutation: login');
        return await this.memberService.login(input);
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
    public async updateMember(
        @Args('input') input: MemberUpdate,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Member> {
        console.log('Mutation: updateMember');
        if (input.shopName !== undefined && String(input._id) !== String(memberId)) {
            throw new BadRequestException(Message.NOT_ALLOWED_REQUEST);
        }
        delete input._id;
        return await this.memberService.updateMember(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Boolean)
    @SetMetadata('allowPendingShop', true)
    public revokeSessions(@AuthMember() member: SessionMember): Promise<boolean> {
        return this.authService.revokeSessions(member._id, member.sessionVersion);
    }

    @UseGuards(AuthGuard)
    @Query(() => String)
    public async checkAuth(@AuthMember('memberNick') memberNick: string): Promise<string> {
        console.log('Query: checkAuth');
        console.log(' ----------------------> ', memberNick);
        return `Hi ${memberNick}`;
    }

    @Roles(MemberType.USER, MemberType.SHOP)
    @UseGuards(RolesGuard)
    @Query(() => String)
    public async checkAuthRoles(@AuthMember() authmember: Member): Promise<string> {
        console.log('Query: checkAuthRoles');
        console.log(' ----------------------> ', authmember.memberType);
        return `Hi ${authmember.memberNick} you are ${authmember.memberType} (memberId: ${authmember._id})`;
    }

    @UseGuards(WithoutGuard)
    @Query(() => Member)
    public async getMember(@Args('memberId') input: string, @AuthMember('_id') memberId: ObjectId): Promise<Member> {
        console.log('Query: getMember');
        const targetId = shapeIntoMongoObjectId(input);
        return await this.memberService.getMember(memberId, targetId);
    }

    @UseGuards(WithoutGuard)
    @Query(() => Members)
    public async getAgents(
        @Args('input') input: AgentsInquiry,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Members> {
        console.log('Query: getAgents');
        return await this.memberService.getAgents(memberId, input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => Member)
    public async likeTargetMember(
        @Args('memberId') input: string,
        @AuthMember('_id') memberId: ObjectId,
    ): Promise<Member> {
        console.log('Mutation: likeTargetMember');
        const likeRefId = shapeIntoMongoObjectId(input);
        return await this.memberService.likeTargetMember(memberId, likeRefId);
    }

    /* ADMIN */
    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Query(() => Members)
    public async getAllMembersByAdmin(@Args('input') input: MembersInquiry): Promise<Members> {
        console.log('Query: getAllMembersByAdmin');
        return await this.memberService.getAllMembersByAdmin(input);
    }
    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Mutation(() => Member)
    public async updateMemberByAdmin(@Args('input') input: MemberUpdate): Promise<Member> {
        console.log('Mutation: updateMember');
        return this.memberService.updateMemberByAdmin(input);
    }

    @UseGuards(AuthGuard)
    @Mutation(() => [String])
    public async imagesUploader(
        @Args('files', { type: () => [GraphQLUpload] }) files: Promise<FileUpload>[],
        @Args('target') target: string,
    ): Promise<string[]> {
        if (!['member', 'article', 'property', 'product', 'event'].includes(target)) {
            throw new BadRequestException('Invalid upload target');
        }
        if (!files.length || files.length > uploadMaxFiles) throw new BadRequestException('Invalid upload count');

        const directory = `uploads/${target}`;
        await mkdir(directory, { recursive: true });
        const paths: string[] = [];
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
                const path = `${directory}/${randomUUID()}.${extension}`;
                const output = await open(path, 'wx');
                paths.push(path);
                try {
                    await output.writeFile(image);
                } finally {
                    await output.close();
                }
            }
            return paths;
        } catch (error) {
            await Promise.allSettled(paths.map((path) => unlink(path)));
            throw error;
        }
    }
}
