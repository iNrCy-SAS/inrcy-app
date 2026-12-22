// Opt-in trial smoke test. Never log keys, user IDs, signed URLs or raw responses.
const env = process.env;
if (env.VERCEL_ENV !== "preview" || env.EPIDEMIC_SOUND_MODE !== "trial" || !env.VERCEL_URL ||
    process.argv[2] !== "--confirm-one-preview") {
  console.error("Music trial: requires a trial preview and --confirm-one-preview (100 Free credits)");
  process.exitCode = 1;
} else {
  let phase = "configuration";
  try {
    const account = env.EPIDEMIC_SOUND_ACCOUNTS?.trim();
    if (!account || account === "*" || account.includes(",") || !env.EPIDEMIC_SOUND_API_KEY) throw Error();
    const { runtimeModules } = await import("../tests/inragent/runtime-module-loader.mts");
    const api = runtimeModules()("lib/epidemicSound.ts");
    phase = "rate-limit service";
    if (!env.KV_REST_API_URL || !env.KV_REST_API_TOKEN) throw Error();
    const { Redis } = await import("@upstash/redis");
    const client = new Redis({ url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN });
    if (await client.ping() !== "PONG") throw Error();
    console.log("Music trial: rate-limit service OK");
    phase = "browse";
    const page = await api.searchEpidemic(account, "", 0);
    if (!page.soundtracks.length) throw Error();
    console.log("Music trial: browse OK", page.soundtracks.length, "next page", !!page.nextOffset);
    phase = "search";
    const results = await api.searchEpidemic(account, "piano", 0);
    if (!results.soundtracks.length) throw Error();
    console.log("Music trial: search OK", results.soundtracks.length);
    phase = "metadata";
    const { id } = results.soundtracks[0];
    await api.epidemicTrack(account, id);
    console.log("Music trial: metadata OK");
    phase = "preview";
    let url = await api.epidemicStream(account, id);
    phase = "HLS";
    const origin = "https://" + env.VERCEL_URL;
    for (let depth = 0; depth < 3; depth++) {
      const response = await fetch(url, { headers: { Origin: origin }, redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok || !["*", origin].includes(response.headers.get("access-control-allow-origin"))) throw Error();
      const playlist = (await response.text()).trim();
      if (!playlist.startsWith("#EXTM3U")) throw Error();
      const next = playlist.split(/\r?\n/).find(line => line && !line.startsWith("#"));
      if (!next) throw Error();
      url = api.validateEpidemicUrl(new URL(next, url).href);
      if (playlist.includes("#EXTINF:")) break;
      if (depth === 2) throw Error();
    }
    phase = "audio segment";
    const segment = await fetch(url, { headers: { Origin: origin }, redirect: "error", signal: AbortSignal.timeout(10000) });
    const reader = segment.body?.getReader();
    try {
      if (!segment.ok || !["*", origin].includes(segment.headers.get("access-control-allow-origin")) ||
          !(await reader?.read())?.value?.length) throw Error();
    } finally { await reader?.cancel(); }
    console.log("Music trial: HLS playlist, audio segment and CORS OK");
  } catch (error) {
    const code = /^epidemic_[a-z_]+$/.test(error?.code) ? error.code : "failed";
    console.error("Music trial:", phase, code);
    process.exitCode = 1;
  }
}
