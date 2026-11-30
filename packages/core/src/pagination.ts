export interface KeysetPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface DedupeResult<T> {
  items: T[];
  duplicateIds: string[];
}

export function dedupeById<T>(items: readonly T[], idOf: (item: T) => string): DedupeResult<T> {
  const seen = new Set<string>();
  const unique: T[] = [];
  const duplicateIds: string[] = [];
  for (const item of items) {
    const id = idOf(item);
    if (seen.has(id)) {
      duplicateIds.push(id);
      continue;
    }
    seen.add(id);
    unique.push(item);
  }
  return { items: unique, duplicateIds };
}

export interface CursorWalk {
  cursor: string | null;
  seenCursors: ReadonlySet<string>;
}

export type CursorStep =
  | { action: "continue"; cursor: string }
  | { action: "stop"; reason: "end" | "repeated_cursor" };

/** Stop at a null cursor or a cursor that has already been requested. */
export function nextCursorStep(pageCursor: string | null | undefined, seenCursors: ReadonlySet<string>): CursorStep {
  if (pageCursor === null || pageCursor === undefined || pageCursor === "") return { action: "stop", reason: "end" };
  if (seenCursors.has(pageCursor)) return { action: "stop", reason: "repeated_cursor" };
  return { action: "continue", cursor: pageCursor };
}
