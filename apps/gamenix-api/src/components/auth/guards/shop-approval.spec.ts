import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { JwtService } from '@nestjs/jwt';
import { Types } from 'mongoose';
import { AuthService } from '../auth.service';
import { AuthGuard } from './auth.guard';
import { RolesGuard } from './roles.guard';
import { MemberStatus, MemberType } from '../../../libs/enums/member.enum';

describe('Current member authorization', () => {
    const id = new Types.ObjectId();
    const findOne = jest.fn();
    const auth = new AuthService(new JwtService({ secret: 'role-test-secret' }), { findOne } as any);
    const reflector = { get: jest.fn(), getAllAndOverride: jest.fn() };
    const guard = new RolesGuard(auth, reflector as any);
    const authGuard = new AuthGuard(auth, reflector as any);
    let request: { headers: { authorization?: string }; body: { authMember?: { memberType: MemberType } } };
    let context: ExecutionContextHost;

    const currentMember = (memberType: MemberType, memberStatus: MemberStatus, sessionVersion = 0) => {
        findOne.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            lean: jest.fn().mockReturnThis(),
            exec: async () => ({ _id: id, memberType, memberStatus, sessionVersion }),
        });
    };

    beforeEach(async () => {
        request = {
            headers: {
                authorization: `Bearer ${await auth.createToken({ _id: id, memberType: MemberType.ADMIN } as any)}`,
            },
            body: {},
        };
        context = new ExecutionContextHost([null, {}, { req: request }, {}], class TestResolver {}, () => {});
        context.setType('graphql');
        reflector.get.mockReturnValue([MemberType.ADMIN]);
        reflector.getAllAndOverride.mockReturnValue(false);
    });

    it.each([MemberType.USER, MemberType.SHOP])('rejects a former ADMIN now assigned %s', async (type) => {
        currentMember(type, MemberStatus.ACTIVE);
        await expect(guard.canActivate(context)).rejects.toThrow();
    });

    it('lets a current ADMIN continue and reads the current member identity', async () => {
        currentMember(MemberType.ADMIN, MemberStatus.ACTIVE);
        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(findOne).toHaveBeenCalledWith({ _id: id, deletedAt: null });
        expect(request.body.authMember.memberType).toBe(MemberType.ADMIN);
    });

    it.each([MemberStatus.BLOCK, MemberStatus.DELETE, MemberStatus.PENDING])('denies %s accounts', async (status) => {
        currentMember(MemberType.ADMIN, status);
        await expect(authGuard.canActivate(context)).rejects.toThrow();
    });

    it('rejects an otherwise valid token after server-side session invalidation', async () => {
        currentMember(MemberType.ADMIN, MemberStatus.ACTIVE, 1);
        await expect(guard.canActivate(context)).rejects.toThrow();
    });

    it('denies missing accounts', async () => {
        findOne.mockReturnValue({ select: () => ({ lean: () => ({ exec: async () => null }) }) });
        await expect(guard.canActivate(context)).rejects.toThrow();
    });

    it('allows a pending shop only for explicitly marked account operations', async () => {
        currentMember(MemberType.SHOP, MemberStatus.PENDING);
        reflector.get.mockReturnValue([MemberType.SHOP]);
        await expect(guard.canActivate(context)).rejects.toThrow();
        reflector.getAllAndOverride.mockReturnValue(true);
        await expect(authGuard.canActivate(context)).resolves.toBe(true);
        expect(request.body.authMember.memberType).toBe(MemberType.SHOP);
    });

    it('rejects missing and invalid tokens', async () => {
        delete request.headers.authorization;
        await expect(guard.canActivate(context)).rejects.toThrow();
        request.headers.authorization = 'Bearer invalid';
        await expect(guard.canActivate(context)).rejects.toThrow();
    });
});
