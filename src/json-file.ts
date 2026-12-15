/**
 * Parses a JSON file hashstack reads. A syntax error names only the file:
 * the parser's own message quotes the file's text, and that can travel to
 * the panel in a notice or an error.
 */
export function parseJson(text: string, where: string): any {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${where}: not valid JSON`);
  }
}
