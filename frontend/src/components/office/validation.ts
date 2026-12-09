/** Small helpers for turning schema failures into messages next to fields. */

interface IssueLike {
  path: readonly PropertyKey[];
  message: string;
}

/** The first message for each dotted field path ("terms.unitsTotal"). */
export function issuesByPath(issues: readonly IssueLike[]): Record<string, string> {
  const messages: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_";
    if (!(key in messages)) messages[key] = plainMessage(issue.message);
  }
  return messages;
}

/** Schema defaults such as "Invalid input: expected number, received null" are not fit for a form. */
export function plainMessage(message: string): string {
  // Limits first: "Too big: expected number to be <=140" also contains the words "expected number".
  if (/^Too small/i.test(message)) return /expected (string|array)/i.test(message) ? "That is too short" : "That is too low";
  if (/^Too big/i.test(message)) return /expected (string|array)/i.test(message) ? "That is too long" : "That is too high";
  if (/^Invalid option/i.test(message) || /^Invalid UUID/i.test(message)) return "Choose one";
  if (/^Invalid input/i.test(message)) return "Fill this in";
  return message;
}
