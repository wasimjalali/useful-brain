// The browser's own file storage as the `Folder` the model store writes to. For a worker: only there can a file be
// written in place.
import type { Folder } from "./model-files";
import { MODEL_ROOT } from "./on-this-computer";

/** In every browser's workers, but only in TypeScript's worker library, which the app's program doesn't load. */
interface WritableInPlace {
  createSyncAccessHandle(): Promise<{
    write(bytes: Uint8Array, options: { at: number }): number;
    truncate(size: number): void;
    flush(): void;
    close(): void;
  }>;
}
/** The same goes for listing a folder: the app's program has no async iterables of the DOM. */
interface Listed {
  keys(): AsyncIterable<string>;
}
const missing = (error: unknown): boolean => error instanceof DOMException && error.name === "NotFoundError";

function folderOf(dir: FileSystemDirectoryHandle): Folder {
  return {
    async size(name) {
      try {
        return (await (await dir.getFileHandle(name)).getFile()).size;
      } catch (error) {
        if (missing(error)) return 0;
        throw error;
      }
    },
    async open(name) {
      const handle = (await dir.getFileHandle(name, { create: true })) as unknown as WritableInPlace;
      const file = await handle.createSyncAccessHandle();
      return {
        write(bytes, at) {
          // A full disk can write part of it and say so only by the count.
          if (file.write(bytes, { at }) !== bytes.length) {
            throw new DOMException("The file could not be written whole", "QuotaExceededError");
          }
        },
        truncate: (size) => file.truncate(size),
        close: () => {
          file.flush();
          file.close();
        },
      };
    },
    read: async (name) => (await dir.getFileHandle(name)).getFile(),
    async remove(name) {
      try {
        await dir.removeEntry(name);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    },
  };
}

/** The folder of one version of the model, made if it isn't there. */
export async function openFolder(version: string): Promise<Folder> {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(MODEL_ROOT, { create: true });
  return folderOf(await root.getDirectoryHandle(version, { create: true }));
}

/** The same folder, or null when nothing was ever kept here. Looking leaves nothing behind. */
export async function findFolder(version: string): Promise<Folder | null> {
  try {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(MODEL_ROOT);
    return folderOf(await root.getDirectoryHandle(version));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

/** Deletes every version but `keep`. Null deletes them all, and the folder they were in. */
export async function removeVersions(keep: string | null): Promise<void> {
  const storage = await navigator.storage.getDirectory();
  if (keep === null) {
    try {
      await storage.removeEntry(MODEL_ROOT, { recursive: true });
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return;
  }
  const root = await storage.getDirectoryHandle(MODEL_ROOT, { create: true });
  const names: string[] = [];
  for await (const name of (root as unknown as Listed).keys()) if (name !== keep) names.push(name);
  for (const name of names) await root.removeEntry(name, { recursive: true });
}
