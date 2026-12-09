/** English messages: agents (source catalog; fr/agents.ts must have the same shape). */
export const agents = {
  /** Short user-facing label of a detection status (AgentInfo['status']). */
  status: {
    available: 'Available',
    missing: 'Not installed',
    unsupported: 'Unsupported version',
    error: 'Detection failed',
  },
  validation: {
    enterConversationId: 'Enter a conversation id.',
    atMost: (n: number) => `At most ${n} characters.`,
    conversationIdCharset: 'Letters, digits, ".", "_" and "-" only, starting with a letter or a digit.',
  },
};
