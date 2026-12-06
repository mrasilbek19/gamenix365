import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AuthService } from '../auth.service';

@Injectable()
export class WithoutGuard implements CanActivate {
	constructor(private readonly authService: AuthService) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const { req } = GqlExecutionContext.create(context).getContext();
		const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
		req.body.authMember = null;
		if (token) {
			try {
				req.body.authMember = await this.authService.authenticateMember(token, true);
			} catch (error) {
				if (!(error instanceof UnauthorizedException)) throw error;
			}
		}
		return true;
	}
}
