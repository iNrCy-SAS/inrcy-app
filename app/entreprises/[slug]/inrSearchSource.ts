export function detectSource(search: string, referringUrl: string) {
  const params = new URLSearchParams(search);
  const explicit = String(params.get("utm_source") || params.get("source") || "").toLowerCase();
  const referrer = referringUrl.toLowerCase();
  const haystack = `${explicit} ${referrer}`;

  if (/chatgpt|openai/.test(haystack)) return "chatgpt";
  if (/perplexity/.test(haystack)) return "perplexity";
  if (/gemini|bard\.google/.test(haystack)) return "gemini";
  if (/copilot|bing\.com\/chat/.test(haystack)) return "copilot";
  if (/google\./.test(haystack)) return "google";
  if (/bing\./.test(haystack)) return "bing";
  if (/facebook|instagram|linkedin|x\.com|twitter\.com|tiktok|youtube|pinterest/.test(haystack)) return "social";
  if (!referringUrl && !explicit) return "direct";
  return "other";
}
