import { hintFor } from './pc-shortcuts';
import { OS } from './platform';

/** A shortcut hint written with macOS symbols ('⌘K'), shown in the label of the current OS. */
export const hint = (macHint: string): string => hintFor(macHint, OS);
