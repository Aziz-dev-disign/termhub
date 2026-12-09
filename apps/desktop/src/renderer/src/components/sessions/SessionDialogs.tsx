import { StopSessionDialog } from '@renderer/components/workspace/StopSessionDialog';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { AdoptSessionDialog } from './dialogs/AdoptSessionDialog';
import { DeleteSessionDialog } from './dialogs/DeleteSessionDialog';
import { NewSessionDialog } from './dialogs/NewSessionDialog';
import { RenameSessionDialog } from './dialogs/RenameSessionDialog';
import { RestartSessionDialog } from './dialogs/RestartSessionDialog';

/** Renders the open session dialog, if any (state lives in the sessions store). */
export function SessionDialogs() {
  const dialog = useSessionsStore((s) => s.dialog);
  const closeDialog = useSessionsStore((s) => s.closeDialog);
  const session = useSessionsStore((s) =>
    dialog && 'sessionId' in dialog ? s.sessions.find((x) => x.id === dialog.sessionId) : undefined,
  );

  if (!dialog) return null;
  switch (dialog.kind) {
    case 'new':
      return <NewSessionDialog initialProjectId={dialog.projectId} onClose={closeDialog} />;
    case 'adopt':
      return <AdoptSessionDialog key={dialog.sessionName} sessionName={dialog.sessionName} onClose={closeDialog} />;
    case 'stop-unlinked':
      return (
        <StopSessionDialog
          key={dialog.sessionName}
          target={{ kind: 'unlinked', tmuxSessionName: dialog.sessionName }}
          currentCommand={null}
          onClose={closeDialog}
        />
      );
    default:
      break;
  }
  // The session vanished (deleted elsewhere): nothing left to act on.
  if (!session) return null;
  switch (dialog.kind) {
    case 'rename':
      return <RenameSessionDialog key={session.id} session={session} onClose={closeDialog} />;
    case 'restart':
      return (
        <RestartSessionDialog
          key={session.id}
          session={session}
          initialAgentAction={dialog.agentAction}
          onClose={closeDialog}
        />
      );
    case 'delete':
      return (
        <DeleteSessionDialog key={session.id} session={session} initialError={dialog.error ?? null} onClose={closeDialog} />
      );
    case 'stop':
      return (
        <StopSessionDialog
          key={session.id}
          target={{
            kind: 'linked',
            sessionId: session.id,
            name: session.name,
            tmuxSessionName: session.tmuxSessionName,
          }}
          currentCommand={null}
          onClose={closeDialog}
        />
      );
  }
}
