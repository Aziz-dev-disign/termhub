// Types for signing.mjs (consumed by tests/unit/release-tools.test.ts).
export declare const DEFAULT_SELF_SIGNED_NAME: string;
export interface SigningMode {
  mode: 'developer-id' | 'self-signed' | 'ad-hoc';
  identity: string | null;
  keychain: string | null;
  notarize: boolean;
}
export interface FoundIdentity {
  sha1: string;
  name: string;
  status: string | null;
}
export declare function resolveSigningMode(env: Record<string, string | undefined>): SigningMode;
export declare function parseFindIdentity(output: string): FoundIdentity[];
export declare function pickIdentity(identities: FoundIdentity[], wanted: string): FoundIdentity;
export declare function searchListKeychains(): string[];
export declare function resolveSelfSignedIdentity(wanted: string, keychain: string | null): FoundIdentity;
