// Short prefixed ids: `sc_k3j9x2fa`. The prefix names the kind, the suffix is random base36.

export type IdKind = 'project' | 'episode' | 'scene' | 'block' | 'shot' | 'character' | 'location' | 'asset';

const PREFIX: Record<IdKind, string> = {
  project: 'p',
  episode: 'ep',
  scene: 'sc',
  block: 'b',
  shot: 'sh',
  character: 'c',
  location: 'l',
  asset: 'a',
};

const KIND_BY_PREFIX: Record<string, IdKind> = Object.fromEntries(
  (Object.entries(PREFIX) as [IdKind, string][]).map(([kind, prefix]) => [prefix, kind]),
);

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function randomChunk(length: number): string {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    c.getRandomValues(bytes);
    return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
  }
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return out;
}

/** e.g. newId('scene') → 'sc_q7f2k9dz' */
export function newId(kind: IdKind): string {
  return `${PREFIX[kind]}_${randomChunk(8)}`;
}

export const ID_PATTERN = /^[a-z]{1,2}_[a-z0-9]{4,16}$/;

/** Which kind of entity an id names, or null when it does not look like one of ours. */
export function idKind(id: unknown): IdKind | null {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null;
  return KIND_BY_PREFIX[id.split('_')[0]] ?? null;
}
