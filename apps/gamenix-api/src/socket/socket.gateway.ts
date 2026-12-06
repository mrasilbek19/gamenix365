import { Logger } from '@nestjs/common';
import { OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'ws';
import * as WebSocket from 'ws';
import { AuthService } from '../components/auth/auth.service';
import { Member } from '../libs/dto/member/member';
import * as url from 'url';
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

@WebSocketGateway({ transports: ['websocket'], secure: false })
export class SocketGateway implements OnGatewayInit {
  private logger: Logger = new Logger('SocketEventsGateway');
  private summaryClient: number = 0;
  private clientsAuthMap = new Map<WebSocket, Member & { exp?: number }>();
  private messagesList: MessagePayload[] = [];

  constructor(private authService: AuthService) {}

  @WebSocketServer()
  server: Server;

  public afterInit(server: Server) {
    this.logger.verbose(`WebSocket Server Initialized & total [${this.summaryClient}]`);
  }

  public async handleConnection(client: WebSocket, req: any) {
    const { token } = url.parse(req.url, true).query;
    let authMember: (Member & { exp?: number }) | null = null;
    if (token) {
      try {
        if (typeof token !== 'string') throw new Error('Invalid token');
        authMember = await this.authService.authenticateMember(token, true);
      } catch {
        client.close(1008);
        return;
      }
    }
    if (client.readyState !== WebSocket.OPEN) return;
    this.summaryClient++;
    this.clientsAuthMap.set(client, authMember);

    const clientNick: string = authMember?.memberNick ?? 'Guest';
    this.logger.verbose(`Connection [${clientNick}] & total [${this.summaryClient}]`);

    const infoMsg: InfoPayload = {
      event: 'info',
      totalClients: this.summaryClient,
      memberData: this.publicMember(authMember),
      action: 'joined',
    };
    this.emitMessage(infoMsg);
    client.send(JSON.stringify({ event: 'getMessages', list: this.messagesList }));
  }

  public handleDisconnect(client: WebSocket) {
    if (!this.clientsAuthMap.has(client)) return;
    const authMember = this.clientsAuthMap.get(client);
    this.summaryClient--;
    this.clientsAuthMap.delete(client);

    const clientNick: string = authMember?.memberNick ?? 'Guest';
    this.logger.verbose(`Disconnection [${clientNick}] & total [${this.summaryClient}]`);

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
    if (!this.clientsAuthMap.has(client) || typeof payload !== 'string' || !payload.trim() || payload.length > 1000)
      return;
    const session = this.clientsAuthMap.get(client);
    let member: Member | null = null;
    if (session) {
      try {
        if (!session.exp || session.exp * 1000 <= Date.now()) throw new Error('Session expired');
        member = await this.authService.getSessionMember(session._id, true);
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

    await this.authService.getSessionMember(receiverId, true);
    const payload = JSON.stringify({ event: 'notification', notification });
    for (const [client] of clients) {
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
