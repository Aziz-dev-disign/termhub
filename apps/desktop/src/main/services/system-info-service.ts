import type { DatabaseStatus, SystemInfo } from '@termhub/shared';

export interface SystemInfoServiceDeps {
  appVersion: string;
  socketName: string;
  getTmuxStatus: () => Promise<SystemInfo['tmux']>;
  getDatabaseStatus: () => DatabaseStatus;
}

/** Builds the `system:get-info` payload from the other services. */
export class SystemInfoService {
  constructor(private readonly deps: SystemInfoServiceDeps) {}

  async getInfo(): Promise<SystemInfo> {
    return {
      appVersion: this.deps.appVersion,
      platform: process.platform,
      arch: process.arch,
      versions: {
        electron: process.versions.electron ?? 'unknown',
        node: process.versions.node,
        chrome: process.versions.chrome ?? 'unknown',
      },
      tmux: await this.deps.getTmuxStatus(),
      socketName: this.deps.socketName,
      database: this.deps.getDatabaseStatus(),
    };
  }
}
