import { useEffect } from 'react';

import { PrototypePage } from '@renderer/pages/PrototypePage';
import { useTerminalStore } from '@renderer/stores/terminal-store';

export function App() {
  useEffect(() => useTerminalStore.getState().init(), []);

  return <PrototypePage />;
}
