import { Logger } from '@nestjs/common';
import { OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'ws';
import * as WebSocket from 'ws';
import { AuthService, SessionMember } from '../components/auth/auth.service';
import { Member } from '../libs/dto/member/member';
import { IncomingMessage } from 'http';
import { browserOrigins } from '../libs/browser-origins';
import { isCommunityEnabled } from '../libs/community';
import { Types } from 'mongoose';
import { Notification } from '../libs/dto/notification/notification';

type SocketMember = Pick<Member, '_id' | 'memberNick' | 'memberImage' | 'memberType'>;

interface MessagePayload {
  event: string;
  text: string;
  memberData: SocketMember;
}

interface InfoPayload {
  event: string;
  totalClients: number;
  memberData: SocketMember;
  action: string;
}

@WebSocketGateway({ maxPayload: 8192 })
export class SocketGateway implements OnGatewayInit {
  private logger: Logger = new Logger('SocketEventsGateway');
  private summaryClient: number = 0;
  private clientsAuthMap = new Map<WebSocket, SessionMember | null>();
  private messagesList: MessagePayload[] = [];

  constructor(private authService: AuthService) {}

  @WebSocketServer()
  server: Server;

  public afterInit(server: Server) {
    this.logger.verbose(`WebSocket Server Initialized & total [${this.summaryClient}]`);
  }

  public handleConnection(client: WebSocket, request: IncomingMessage) {
    if (!browserOrigins({ includePublicHttp: false }).includes(request.headers.origin ?? '')) {
      client.close(1008);
      return;
    }

    this.summaryClient++;
    this.clientsAuthMap.set(client, null);
    if (!isCommunityEnabled()) return;
    this.emitMessage({ event: 'info', totalClients: this.summaryClient, memberData: null, action: 'joined' });
    client.send(JSON.stringify({ event: 'getMessages', list: this.messagesList }));
  }

  @SubscribeMessage('authenticate')
  public async authenticate(client: WebSocket, token: unknown): Promise<void> {
    if (!this.clientsAuthMap.has(client) || this.clientsAuthMap.get(client)) return;
    try {
      if (typeof token !== 'string') throw new Error('Invalid session');
      const member = await this.authService.authenticateMember(token, true);
      if (client.readyState === WebSocket.OPEN && this.clientsAuthMap.get(client) === null) {
        this.clientsAuthMap.set(client, member);
      }
    } catch {
      client.close(1008);
    }
  }

  public handleDisconnect(client: WebSocket) {
    if (!this.clientsAuthMap.has(client)) return;
    const authMember = this.clientsAuthMap.get(client);
    this.summaryClient--;
    this.clientsAuthMap.delete(client);

    if (!isCommunityEnabled()) return;

    const infoMsg: InfoPayload = {
      event: 'info',
      totalClients: this.summaryClient,
      memberData: this.publicMember(authMember),
      action: 'left',
    };
    this.broadcastMessage(client, infoMsg);
  }

  @SubscribeMessage('message')
  public async handleMessage(client: WebSocket, payload: string): Promise<void> {
    if (
      !isCommunityEnabled() ||
      !this.clientsAuthMap.has(client) ||
      typeof payload !== 'string' ||
      !payload.trim() ||
      payload.length > 1000
    )
      return;
    const session = this.clientsAuthMap.get(client);
    let member: Member | null = null;
    if (session) {
      try {
        member = await this.authService.refreshSession(session, true);
      } catch {
        client.close(1008);
        return;
      }
    }
    const newMessage: MessagePayload = {
      event: 'message',
      text: payload.trim(),
      memberData: this.publicMember(member),
    };

    this.messagesList.push(newMessage);
    if (this.messagesList.length > 5) this.messagesList.splice(0, this.messagesList.length - 5);

    this.emitMessage(newMessage);
  }

  private broadcastMessage(sender: WebSocket, message: InfoPayload | MessagePayload) {
    this.server.clients.forEach((client) => {
      if (client !== sender && client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(message));
      }
    });
  }

  private emitMessage(message: InfoPayload | MessagePayload) {
    this.server.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(message));
      }
    });
  }

  private publicMember(member: Member): SocketMember {
    if (!member) return null;
    return {
      _id: member._id,
      memberNick: member.memberNick,
      memberImage: member.memberImage,
      memberType: member.memberType,
    };
  }

  public async sendNotification(receiverId: Types.ObjectId, notification: Notification): Promise<void> {
    const clients = [...this.clientsAuthMap].filter(
      ([client, member]) =>
        member?.exp &&
        member.exp * 1000 > Date.now() &&
        String(member._id) === String(receiverId) &&
        client.readyState === WebSocket.OPEN,
    );
    if (!clients.length) return;

    const payload = JSON.stringify({ event: 'notification', notification });
    for (const [client, session] of clients) {
      try {
        await this.authService.refreshSession(session, true);
      } catch {
        client.close(1008);
        continue;
      }
      if (client.readyState !== WebSocket.OPEN) continue;
      try {
        client.send(payload, (error) => {
          if (error) this.logger.warn('Notification socket delivery failed');
        });
      } catch {
        this.logger.warn('Notification socket delivery failed');
      }
    }
  }
}
