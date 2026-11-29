// Choreography playlist links (C-19). A playlist is paid content: it is delivered in the buyer's email and
// must never reach a public page. This is the one place that says what a valid link is, so the catalogue
// build (scripts/build-catalogue.mjs) and the unit tests use the same rule.

export const MAX_PLAYLIST_URL_LENGTH = 200;

/**
 * Returns null when `value` is an https YouTube playlist link (youtube.com or www.youtube.com, path
 * /playlist, one query parameter `list` with a playlist id) of at most 200 characters; otherwise a short
 * reason. Nothing else is allowed: no credentials, port, fragment, other parameters or other hosts.
 */
export function playlistUrlProblem(value) {
  if (typeof value !== 'string') return 'must be text';
  if (value.length > MAX_PLAYLIST_URL_LENGTH) return `must be ${MAX_PLAYLIST_URL_LENGTH} characters or fewer`;
  if (value !== value.trim() || /[\u0000- \u007f]/.test(value)) return 'must not contain spaces or control characters';
  let u;
  try { u = new URL(value); } catch { return 'is not a web address'; }
  if (u.protocol !== 'https:') return 'must start with https://';
  if (u.hostname !== 'youtube.com' && u.hostname !== 'www.youtube.com') return 'must be on youtube.com or www.youtube.com';
  if (u.username || u.password || u.port || u.hash) return 'must not have a login, port or # part';
  if (u.pathname !== '/playlist') return 'must be a YouTube playlist address (/playlist?list=...)';
  const keys = [...u.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== 'list' || u.searchParams.getAll('list').length !== 1) return 'must have only the list parameter';
  const id = u.searchParams.get('list');
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(id)) return 'has an invalid playlist id';
  if (value !== `https://${u.hostname}/playlist?list=${id}`) return 'must be written as https://www.youtube.com/playlist?list=<id>';
  return null;
}
