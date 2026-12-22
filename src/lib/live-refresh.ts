/**
 * Which queries a live "data" change leaves alone: reference lists, terms, the Code of Conduct,
 * company settings and chat file links. Case activity never changes them, so refetching them on
 * every chat message would only add load. Keys start with the user id (see useHear).
 */
const REFERENCE = new Set(["ref", "terms", "coc", "coc-draft", "company-settings", "chat-file"]);

export function isReferenceQuery(key: readonly unknown[]): boolean {
  return typeof key[1] === "string" && REFERENCE.has(key[1]);
}
