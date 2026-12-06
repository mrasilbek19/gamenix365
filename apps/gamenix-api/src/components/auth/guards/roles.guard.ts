import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AuthService } from '../auth.service';
import { AuthGuard } from './auth.guard';
import { Message } from '../../../libs/enums/common.enum';

@Injectable()
export class RolesGuard extends AuthGuard {
	constructor(authService: AuthService, reflector: Reflector) {
		super(authService, reflector);
	}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		await super.canActivate(context);
		const { req } = GqlExecutionContext.create(context).getContext();
		const roles = this.reflector.get<string[]>('roles', context.getHandler());
		if (!roles?.includes(req.body.authMember.memberType)) {
			throw new ForbiddenException(Message.ONLY_SPECIFIC_ROLES_ALLOWED);
		}
		return true;
	}
}
