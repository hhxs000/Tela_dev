// Small text helpers shared by UI and server code.

/** Split a user-typed list on the common Chinese/English separators (， , 、 ;) and drop empties. */
export const splitList = (s: string) => s.split(/[,，、;]/).map((x) => x.trim()).filter(Boolean);

/** The first non-empty line of a text, trimmed. */
export const firstLine = (text?: string | null): string => text?.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
