import type { agents as en } from '../en/agents';

/** Messages français : agents (même forme que en/agents.ts, vérifiée par TypeScript). */
export const agents: typeof en = {
  status: {
    available: 'Disponible',
    missing: 'Non installé',
    unsupported: 'Version non prise en charge',
    error: 'Échec de la détection',
  },
  validation: {
    enterConversationId: 'Saisissez un identifiant de conversation.',
    atMost: (n: number) => `${n} caractères au maximum.`,
    conversationIdCharset:
      'Lettres, chiffres, « . », « _ » et « - » uniquement, en commençant par une lettre ou un chiffre.',
  },
};
