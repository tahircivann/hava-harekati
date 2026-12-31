/** What this browser remembers about somebody it has met in a room. */
export interface Rival {
  readonly key: string;
  readonly name: string;
  /** How often this player shot them down. */
  readonly won: number;
  /** How often they shot this player down. */
  readonly lost: number;
}

export interface Tally {
  readonly won: number;
  readonly lost: number;
}

const STORE = 'hava-harekati-rivals';
const KEY = /^[a-z0-9]{12}$/;
/** Whoever has not been met for the longest time is forgotten first. */
const MOST_RIVALS = 100;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => LETTERS[byte % LETTERS.length]).join('');

/** Short, because players send it to themselves: the own key, then every rival. */
type Written = readonly [me: string, ...rivals: (readonly [key: string, name: string, won: number, lost: number])[]];

const count = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0);

/** Null when this was never one of ours. */
const read = (text: string | null): { me: string; rivals: Rival[] } | null => {
  try {
    const [me, ...rows] = JSON.parse(text ?? '') as unknown[];
    if (typeof me !== 'string' || !KEY.test(me)) return null;
    const rivals = rows.flatMap((row): Rival[] => {
      if (!Array.isArray(row)) return [];
      const [key, name, won, lost] = row as unknown[];
      return typeof key === 'string' && KEY.test(key) && typeof name === 'string' ? [{ key, name: name.slice(0, 20), won: count(won), lost: count(lost) }] : [];
    });
    return { me, rivals };
  } catch {
    return null;
  }
};

/**
 * The score against every friend, from one evening to the next. It lives in this browser only.
 * Friends are recognised by a random key, not by their name.
 */
export class RivalBook {
  private me: string;
  /** Met longest ago first. */
  private readonly byKey = new Map<string, Rival>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = browserStorage()) {
    const stored = read(this.load());
    this.me = stored?.me ?? newKey();
    for (const rival of stored?.rivals ?? []) this.byKey.set(rival.key, rival);
    // From now on it has to stay the same.
    if (!stored) this.save();
  }

  /** Under which friends' browsers know this player. */
  get ownKey(): string {
    return this.me;
  }

  /** Met last first. */
  get rivals(): readonly Rival[] {
    return [...this.byKey.values()].reverse();
  }

  /** Null for strangers. */
  against(key: string | undefined): Tally | null {
    return (key && this.byKey.get(key)) || null;
  }

  /** One more, for the side that won. */
  record(key: string, name: string, won: boolean): void {
    // The same browser in two tabs is nobody's rival.
    if (key === this.me || !KEY.test(key)) return;
    const before = this.byKey.get(key) ?? { won: 0, lost: 0 };
    this.byKey.delete(key);
    this.byKey.set(key, { key, name, won: before.won + Number(won), lost: before.lost + Number(!won) });
    for (const oldest of [...this.byKey.keys()].slice(0, -MOST_RIVALS)) this.byKey.delete(oldest);
    this.save();
  }

  forget(): void {
    this.byKey.clear();
    this.save();
  }

  /** Everything as one word that survives a chat message. */
  backup(): string {
    return btoa(String.fromCharCode(...new TextEncoder().encode(this.write())));
  }

  /** Takes over a backup from another browser. Where both know somebody, the longer history counts. */
  restore(code: string): boolean {
    let found: ReturnType<typeof read>;
    try {
      found = read(new TextDecoder().decode(Uint8Array.from(atob(code.replace(/\s/g, '')), (c) => c.charCodeAt(0))));
    } catch {
      return false;
    }
    if (!found) return false;
    this.me = found.me;
    for (const rival of found.rivals) {
      const own = this.byKey.get(rival.key);
      if (!own || own.won + own.lost < rival.won + rival.lost) this.byKey.set(rival.key, rival);
    }
    this.byKey.delete(this.me);
    this.save();
    return true;
  }

  private write(): string {
    const written: Written = [this.me, ...[...this.byKey.values()].map(({ key, name, won, lost }) => [key, name, won, lost] as const)];
    return JSON.stringify(written);
  }

  private load(): string | null {
    try {
      return this.storage?.getItem(STORE) ?? null;
    } catch {
      return null;
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(STORE, this.write());
    } catch {
      // Private windows may refuse storage. The score then lasts until the page is closed.
    }
  }
}

const browserStorage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
