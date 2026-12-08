import { ForbiddenException } from '@nestjs/common';
import { MemberType } from './enums/member.enum';

export function isCommunityEnabled(): boolean {
	return process.env.COMMUNITY_ENABLED !== 'false';
}

export function assertCommunityAvailable(memberType?: MemberType): void {
	if (!isCommunityEnabled() && memberType !== MemberType.ADMIN) {
		throw new ForbiddenException('Community is currently unavailable.');
	}
}
