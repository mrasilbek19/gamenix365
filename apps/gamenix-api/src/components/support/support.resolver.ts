import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ObjectId } from 'mongoose';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MemberType } from '../../libs/enums/member.enum';
import {
    SupportContentInput,
    SupportEntries,
    SupportEntry,
    SupportInquiryInput,
    SupportListInput,
    SupportPageInput,
    SupportReplyInput,
} from '../../libs/dto/support/support';
import { SupportService } from './support.service';

@Resolver()
export class SupportResolver {
    constructor(private readonly supportService: SupportService) {}

    @Query(() => SupportEntries)
    public getPublicSupport(@Args('input') input: SupportListInput): Promise<SupportEntries> {
        return this.supportService.getPublicSupport(input.kind, input.page);
    }

    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Query(() => SupportEntries)
    public getSupportByAdmin(@Args('input') input: SupportListInput): Promise<SupportEntries> {
        return this.supportService.getSupportByAdmin(input.kind, input.page);
    }

    @Roles(MemberType.USER, MemberType.SHOP)
    @UseGuards(RolesGuard)
    @Query(() => SupportEntries)
    public getMySupportInquiries(
        @AuthMember('_id') ownerId: ObjectId,
        @Args('input') input: SupportPageInput,
    ): Promise<SupportEntries> {
        return this.supportService.getMySupportInquiries(ownerId, input.page);
    }

    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Mutation(() => SupportEntry)
    public saveSupportContent(
        @AuthMember('_id') ownerId: ObjectId,
        @Args('input') input: SupportContentInput,
    ): Promise<SupportEntry> {
        return this.supportService.saveSupportContent(ownerId, input);
    }

    @Roles(MemberType.USER, MemberType.SHOP)
    @UseGuards(RolesGuard)
    @Mutation(() => SupportEntry)
    public createSupportInquiry(
        @AuthMember('_id') ownerId: ObjectId,
        @Args('input') input: SupportInquiryInput,
    ): Promise<SupportEntry> {
        return this.supportService.createSupportInquiry(ownerId, input);
    }

    @Roles(MemberType.ADMIN)
    @UseGuards(RolesGuard)
    @Mutation(() => SupportEntry)
    public replySupportInquiry(@Args('input') input: SupportReplyInput): Promise<SupportEntry> {
        return this.supportService.replySupportInquiry(input);
    }
}
