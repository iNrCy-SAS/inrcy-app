// Opt-in trial smoke test. Never log keys, user IDs, signed URLs or raw responses.
const env = process.env;
if (env.VERCEL_ENV === "preview" && env.EPIDEMIC_SOUND_MODE === "trial" &&
    env.VERCEL_GIT_COMMIT_REF === "codex/epidemic-sound-library" &&
    env.VERCEL_GIT_COMMIT_MESSAGE?.includes("[check-music]")) {
  let phase = "configuration";
  try {
    const account = env.EPIDEMIC_SOUND_ACCOUNTS?.trim();
    if (!account || account === "*" || account.includes(",") || !env.EPIDEMIC_SOUND_API_KEY) throw Error();
    const { runtimeModules } = await import("../tests/inragent/runtime-module-loader.mts");
    const api = runtimeModules()("lib/epidemicSound.ts");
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
    const url = await api.epidemicStream(account, id);
    phase = "HLS";
    const manifest = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!manifest.ok || !(await manifest.text()).trimStart().startsWith("#EXTM3U")) throw Error();
    console.log("Music trial: HLS playlist OK");
  } catch (error) {
    const code = /^epidemic_[a-z_]+$/.test(error?.code) ? error.code : "failed";
    console.error("Music trial:", phase, code);
    process.exitCode = 1;
  }
}
