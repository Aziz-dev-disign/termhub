import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app, nativeImage } from 'electron';
import type { Logger } from '../logger';

/**
 * Development builds run inside the stock Electron.app, whose Dock icon is
 * Electron's. Show the TermHub icon there too. A packaged TermHub gets its
 * icon from the bundle (`build/icon.icns`, Phase 10), so nothing is done.
 */
export function applyDevDockIcon(logger: Logger): void {
  if (process.platform !== 'darwin' || app.isPackaged || !app.dock) return;
  const file = join(app.getAppPath(), 'build', 'icon.png');
  if (!existsSync(file)) return;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) {
    logger.warn('dock icon could not be loaded');
    return;
  }
  app.dock.setIcon(image);
}
