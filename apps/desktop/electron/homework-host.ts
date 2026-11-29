import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Enrollment, HomeworkScope } from '@classmemo/shared';
import type { WorkerClient } from './worker-client';
import { serveHomework, GrantUnavailable } from './homework-service';
import { grantId, HOMEWORK_PORT, homeworkPath, seal, unseal } from './homework-wire';

interface Grant extends HomeworkScope {
  id: string;
  key: string;
  revokedAt?: number;
}
export class HomeworkHost {
  private grants: Grant[] = [];
  private server?: Server;
  private retry?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private serial: Promise<unknown> = Promise.resolve();
  private readonly path: string;
  constructor(
    dir: string,
    private readonly worker: Pick<WorkerClient, 'request'>,
  ) {
    this.path = join(dir, 'homework-access.json');
  }
  async start() {
    try {
      this.grants = JSON.parse(await readFile(this.path, 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    this.grants = this.grants.filter((g) => !g.revokedAt || g.revokedAt > Date.now() - 30 * 86400_000);
    if (this.grants.length) await this.resume();
  }
  private async resume() {
    if (this.stopped) return;
    try {
      await this.listen();
    } catch {
      if (this.stopped) return;
      clearTimeout(this.retry);
      this.retry = setTimeout(() => {
        void this.run(() => this.resume());
      }, 15_000);
    }
  }
  status(scope: HomeworkScope) {
    return {
      listening: !!this.server?.listening,
      grants: this.grants.filter(
        (g) => !g.revokedAt && g.classId === scope.classId && g.assignmentId === scope.assignmentId,
      ).length,
    };
  }
  private async listen() {
    if (this.stopped) throw Error('作业登记服务已关闭。');
    if (this.server?.listening) return;
    const server = createServer(
      { requestTimeout: 10_000, headersTimeout: 8_000, maxHeaderSize: 4096 },
      async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'text/plain');
        const id = req.url?.slice(homeworkPath.length);
        const grant = grantId(id) && this.grants.find((g) => g.id === id);
        if (!grant || req.method !== 'POST' || req.url !== homeworkPath + id) {
          res.writeHead(404).end();
          return;
        }
        try {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 256_000) {
              res.writeHead(413).end();
              return;
            }
            chunks.push(chunk);
          }
          const input = unseal(grant.key, 'request:' + id, Buffer.concat(chunks).toString());
          if (!grantId(input.nonce)) {
            res.writeHead(400).end();
            return;
          }
          const output = await this.run(async () => {
            if (grant.revokedAt || !this.grants.includes(grant)) return { revoked: true };
            try {
              return await serveHomework(this.worker, grant, input.edits);
            } catch (e) {
              if (e instanceof GrantUnavailable) return { revoked: true };
              throw e;
            }
          });
          res.end(seal(grant.key, 'reply:' + input.nonce, output));
        } catch {
          res.writeHead(409).end();
        }
      },
    );
    server.maxConnections = 32;
    server.maxRequestsPerSocket = 20;
    server.setTimeout(12_000, (socket) => socket.destroy());
    await new Promise<void>((ok, fail) => {
      server.once('error', fail);
      server.listen(HOMEWORK_PORT, '0.0.0.0', () => {
        server.removeListener('error', fail);
        ok();
      });
    });
    if (this.stopped) {
      server.close();
      server.closeAllConnections();
      throw Error('作业登记服务已关闭。');
    }
    this.server = server;
  }
  private run<T>(work: () => Promise<T>) {
    const result = this.serial.then(work);
    this.serial = result.catch(() => {});
    return result;
  }
  private async persist(next: Grant[]) {
    await writeFile(this.path + '.tmp', JSON.stringify(next), { mode: 0o600 });
    await rename(this.path + '.tmp', this.path);
    this.grants = next;
  }
  issue(scope: HomeworkScope, destination: string) {
    return this.run(async () => {
      const { snapshot } = await serveHomework(this.worker, scope, []);
      const addresses = Object.values(networkInterfaces())
        .flat()
        .filter((n) => n?.family === 'IPv4' && !n.internal)
        .map((n) => n!.address);
      if (!addresses.length) throw Error('请先将教师电脑连接到校园网，再生成课代表入口。');
      await this.listen();
      const active = this.grants.find(
        (g) => !g.revokedAt && g.classId === scope.classId && g.assignmentId === scope.assignmentId,
      );
      const grant = active || {
        classId: scope.classId,
        assignmentId: scope.assignmentId,
        id: randomBytes(16).toString('hex'),
        key: randomBytes(32).toString('base64url'),
      };
      const packet: Enrollment = {
        format: 'ClassMemo-Homework-1',
        grant: grant.id,
        key: grant.key,
        endpoints: addresses.map((a) => 'http://' + a + ':' + HOMEWORK_PORT),
        snapshot,
      };
      await writeFile(destination, JSON.stringify(packet), { mode: 0o600 });
      if (!active) await this.persist([...this.grants, grant]);
    });
  }
  revoke(scope: HomeworkScope) {
    return this.run(async () => {
      // Retain the scoped key temporarily to authenticate the revocation notice to returning terminals.
      const now = Date.now();
      await this.persist(
        this.grants
          .filter((g) => !g.revokedAt || g.revokedAt > now - 30 * 86400_000)
          .map((g) =>
            !g.revokedAt && g.classId === scope.classId && g.assignmentId === scope.assignmentId
              ? { ...g, revokedAt: now }
              : g,
          ),
      );
    });
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = undefined;
  }
}
