import { BadRequestException, CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AuthService } from '../auth.service';
import { Message } from '../../../libs/enums/common.enum';

@Injectable()
export class AuthGuard implements CanActivate {
	constructor(
		private readonly authService: AuthService,
		protected readonly reflector: Reflector,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const { req } = GqlExecutionContext.create(context).getContext();
		const authorization = req.headers.authorization;
		if (!authorization) throw new BadRequestException(Message.TOKEN_NOT_EXIST);
		const token = /^Bearer (\S+)$/i.exec(authorization)?.[1];
		if (!token) throw new UnauthorizedException(Message.NOT_AUTHENTICATED);

		const allowPendingShop = this.reflector.getAllAndOverride<boolean>('allowPendingShop', [
			context.getHandler(),
			context.getClass(),
		]);
		req.body.authMember = await this.authService.authenticateMember(token, allowPendingShop);
		return true;
	}
}
