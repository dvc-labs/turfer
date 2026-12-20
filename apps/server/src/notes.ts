// The note of a ride is the one free text a Turfer writes, so the database
// keeps it encrypted: whoever reads the database or a backup without the key
// sees no word of it. Better Auth does the encryption (XChaCha20-Poly1305);
// Turfer only hands it the keys from NOTE_KEYS. A stored note names the
// version of its key ($ba$<version>$...), so a new key can take over while
// notes of the old one stay readable.
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import type { NoteKeys } from "./config.ts";

export interface NoteCipher {
  seal(text: string): Promise<string>;
  open(stored: string): Promise<string>;
}

export function noteCipher({ current, keys }: NoteKeys): NoteCipher {
  // No legacy secret: a note without a version is refused, never guessed at.
  const key = { keys, currentVersion: current };
  return {
    seal: (text) => symmetricEncrypt({ key, data: text }),
    open: (stored) => symmetricDecrypt({ key, data: stored }),
  };
}
