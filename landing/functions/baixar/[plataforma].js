// /baixar/<platform>: sends the visitor to the installer of the latest published release, so the site's buttons never go stale.
// Same repository as REPO in desktop/update-mac.mjs. Pages deploys this file on its own, so it imports nothing.
export const FALLBACK = "https://github.com/gacherubini/revy-releases/releases/latest";
const API = "https://api.github.com/repos/gacherubini/revy-releases/releases/latest";
const SUFFIX = { windows: "-instalador.exe", "mac-arm": "-arm64-mac.dmg", "mac-intel": "-x64-mac.dmg" };

export function pickDownload(release, platform) {
  const suffix = Object.hasOwn(SUFFIX, platform) ? SUFFIX[platform] : null;
  if (!suffix || !Array.isArray(release?.assets) || release.draft || release.prerelease) return FALLBACK;
  return release.assets.find((a) => a?.name?.endsWith(suffix))?.browser_download_url ?? FALLBACK;
}

// GitHub's answer stays in the edge cache for 10 minutes; a failure is never kept.
async function latestRelease({ fetch, cache }) {
  let res = await cache.match(API);
  if (!res) {
    const got = await fetch(API, { headers: { Accept: "application/vnd.github+json", "User-Agent": "revyapp-site" } });
    if (!got.ok) return null;
    const body = await got.text();
    JSON.parse(body);
    await cache.put(API, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } }));
    res = new Response(body);
  }
  return res.json();
}

export async function handle(platform, deps) {
  let url = FALLBACK;
  try { url = pickDownload(await latestRelease(deps), platform); } catch {}
  return new Response(null, { status: 302, headers: { Location: url } });
}

export async function onRequest(context) {
  return handle(context.params.plataforma, { fetch, cache: caches.default });
}
