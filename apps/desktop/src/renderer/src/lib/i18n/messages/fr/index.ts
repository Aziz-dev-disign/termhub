/* One file per area, owned by one team at a time. */
import type { en } from '../en';
import { common } from './common';
import { layout } from './layout';
import { workspace } from './workspace';
import { terminal } from './terminal';
import { sessions } from './sessions';
import { projects } from './projects';
import { home } from './home';
import { search } from './search';
import { recovery } from './recovery';
import { onboarding } from './onboarding';
import { updates } from './updates';
import { git } from './git';
import { changes } from './changes';
import { skills } from './skills';
import { commands } from './commands';
import { inspector } from './inspector';
import { shellHistory } from './shellHistory';
import { agents } from './agents';
import { settings } from './settings';
import { shortcuts } from './shortcuts';
import { errors } from './errors';

export const fr: typeof en = {
  common,
  layout,
  workspace,
  terminal,
  sessions,
  projects,
  home,
  search,
  recovery,
  onboarding,
  updates,
  git,
  changes,
  skills,
  commands,
  inspector,
  shellHistory,
  agents,
  settings,
  shortcuts,
  errors,
};
