export function sentenceIsOnPage(pageText: string, sentence: string): boolean {
  const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  const quote = norm(sentence);
  return quote.length >= 8 && norm(pageText).includes(quote);
}

export function keepQuotedValue<T>(pageText: string, value: T, sentence: unknown): { value: T | null; sentence: string | null } {
  if (typeof sentence !== "string" || !sentenceIsOnPage(pageText, sentence)) return { value: null, sentence: null };
  return { value, sentence: sentence.replace(/\s+/g, " ").trim() };
}
