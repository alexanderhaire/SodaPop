/**
 * What one change to a text box did: the character typed, "" when one was deleted, or null for anything bigger,
 * such as a paste or typing over a selection.
 */
export function keystroke(before: string, after: string): string | null {
  const [longer, shorter] = after.length > before.length ? [after, before] : [before, after];
  if (longer.length !== shorter.length + 1) return null;
  let at = 0;
  while (at < shorter.length && longer[at] === shorter[at]) at += 1;
  if (longer.slice(at + 1) !== shorter.slice(at)) return null;
  return after.length > before.length ? longer[at]! : "";
}
