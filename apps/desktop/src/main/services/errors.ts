/** Errors raised by main-process services, mapped to IPC error codes. */
export class InvalidRequestError extends Error {
  override readonly name = 'InvalidRequestError';
}

export class ClientNotFoundError extends Error {
  override readonly name = 'ClientNotFoundError';
  constructor(clientId: string) {
    super(`Unknown terminal client: ${clientId}`);
  }
}
