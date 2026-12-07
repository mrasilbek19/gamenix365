import { Field, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
	IsBoolean,
	IsEnum,
	IsInt,
	IsIn,
	IsMongoId,
	IsOptional,
	IsString,
	Length,
	Max,
	MaxLength,
	Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { Types } from 'mongoose';

export enum SupportKind {
	FAQ = 'FAQ',
	NOTICE = 'NOTICE',
	INQUIRY = 'INQUIRY',
}
registerEnumType(SupportKind, { name: 'SupportKind' });

const faqCategories = ['Products', 'Orders', 'Account', 'Events', 'Support'];

@ObjectType()
export class SupportEntry {
	@Field(() => String)
	_id: Types.ObjectId;

	@Field(() => String)
	title: string;

	@Field(() => String)
	content: string;

	@Field(() => Boolean)
	published: boolean;

	@Field(() => String, { nullable: true })
	category?: string;

	@Field(() => String, { nullable: true })
	reply?: string;

	@Field(() => Date, { nullable: true })
	createdAt: Date;
}

@ObjectType()
export class SupportEntries {
	@Field(() => [SupportEntry])
	list: SupportEntry[];

	@Field(() => Int)
	total: number;
}

@InputType()
export class SupportInquiryInput {
	@IsString()
	@Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
	@Length(1, 120)
	@Field(() => String)
	title: string;

	@IsString()
	@Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
	@Length(1, 4000)
	@Field(() => String)
	content: string;
}

@InputType()
export class SupportContentInput extends SupportInquiryInput {
	@IsOptional()
	@IsMongoId()
	@Field(() => String, { nullable: true })
	_id?: string;

	@IsEnum(SupportKind)
	@Field(() => SupportKind)
	kind: SupportKind;

	@IsBoolean()
	@Field(() => Boolean)
	published: boolean;
}

@InputType()
export class SupportReplyInput {
	@IsMongoId()
	@Field(() => String)
	_id: string;

	@IsString()
	@Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
	@Length(1, 4000)
	@Field(() => String)
	reply: string;
}

@InputType()
export class SupportPageInput {
	@IsInt()
	@Min(1)
	@Max(10000)
	@Field(() => Int)
	page: number;
}

@InputType()
export class SupportListInput extends SupportPageInput {
	@IsOptional()
	@IsString()
	@MaxLength(120)
	@Field(() => String, { nullable: true })
	search?: string;

	@IsOptional()
	@IsIn(faqCategories)
	@Field(() => String, { nullable: true })
	category?: string;

	@IsOptional()
	@IsIn(['en', 'kr', 'ru'])
	@Field(() => String, { nullable: true })
	locale?: 'en' | 'kr' | 'ru';

	@IsEnum(SupportKind)
	@Field(() => SupportKind)
	kind: SupportKind;
}
