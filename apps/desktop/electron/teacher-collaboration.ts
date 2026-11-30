import type { TeacherCollaborationRequest, TeacherCollaborationResult } from '@classmemo/shared';
import { TeacherClient, inspectTeacherInvitation } from './teacher-client';
import { TeacherRoomHost } from './teacher-room-host';
import type { WorkerClient } from './worker-client';

export class DesktopTeacherCollaboration {
  private readonly host: TeacherRoomHost;
  private readonly client: TeacherClient;
  private readonly ready: Promise<void>;
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(dataDir: string, worker: WorkerClient) {
    this.host = new TeacherRoomHost(dataDir, worker);
    this.client = new TeacherClient(dataDir, worker);
    this.ready = this.host.start();
    // Startup errors belong to the private collaboration panel. Local teaching still works.
    void this.ready.catch(() => {});
    this.timer = setInterval(() => this.retry(), 30_000);
    this.timer.unref();
  }
  retry() {
    if (!this.closed) void this.client.sync().catch(() => {});
  }
  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.host.stop();
  }
  async handle(request: TeacherCollaborationRequest): Promise<TeacherCollaborationResult> {
    if (this.closed || !request || typeof request !== 'object') throw Error('教师协作暂不可用。');
    await this.ready;
    const extra: Partial<TeacherCollaborationResult> = {};
    switch (request.op) {
      case 'state': break;
      case 'sync': await this.client.sync(); break;
      case 'issue': extra.invitation = await this.host.issue(request); break;
      case 'inspect': extra.invitationScope = inspectTeacherInvitation(request.code); break;
      case 'join': await this.client.join(request.code, request.localClassId); break;
      case 'preview': extra.preview = await this.client.preview(request.membershipId, request.eventId); break;
      case 'send': await this.client.send(request.token, request.followUp, request.note); break;
      case 'cancel': await this.client.cancel(request.id); break;
      case 'withdraw': await this.client.withdraw(request.id); break;
      case 'revoke': await this.host.revoke(request.classId, request.memberId); break;
      case 'disconnect': await this.client.disconnect(request.membershipId); break;
      case 'todo': await this.host.followUp(request.classId, request.itemId, request.dueDate); break;
      case 'reply': await this.host.reply(request.classId, request.itemId, request.text); break;
      default: throw Error('未知的教师协作操作。');
    }
    const [host, client] = await Promise.all([this.host.list(), this.client.state()]);
    return { ...host, ...client, ...extra };
  }
}
