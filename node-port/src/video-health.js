// PHP used these prefixes as a hard gate. This is only a diagnostic heuristic:
// Telegram file IDs are opaque and the list is not authoritative.
export function legacyPatternMatches(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{30,}$/.test(id) && ['BAACAgU', 'BAACAgQ', 'BAACAgI', 'BAACAgM'].some(p => id.startsWith(p));
}
export function videoHealth(videos) {
  const matching = videos.filter(legacyPatternMatches).length;
  return { total: videos.length, legacy_pattern_matching: matching, legacy_pattern_other: videos.length - matching };
}
