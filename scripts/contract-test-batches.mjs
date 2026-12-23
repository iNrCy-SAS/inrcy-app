// Keep the full set of shared editor browser tests on the same sequential runner.
export const TOOLBAR_CONTRACTS = Object.freeze([
  "tests/dashboard/booster-content-links-browser.test.mts",
  "tests/dashboard/campaign-template-editor-browser.test.mts",
  "tests/dashboard/mailbox-publication-editor-browser.test.mts",
  "tests/dashboard/rich-mail-links-browser.test.mts",
]);
const toolbarPaths = new Set(TOOLBAR_CONTRACTS);

// Split the same sorted file list on each runner before any platform-specific batching.
export function selectContractTestShard(files, shard) {
  if (shard === undefined) return files;
  if (typeof shard !== "string" || !/^[1-9]\d*\/[1-9]\d*$/.test(shard)) {
    throw new Error("CONTRACT_TEST_SHARD must be a one-based index/count, e.g. 1/4.");
  }
  const [index, count] = shard.split("/").map(Number);
  if (index > count || count > files.length) {
    throw new Error(`Invalid CONTRACT_TEST_SHARD ${shard} for ${files.length} files. Each shard must contain at least one file.`);
  }
  return files.filter((_, position) => position % count === index - 1);
}

export function selectContractTests(files, { group = "all", shard } = {}) {
  if (!["all", "sharded", "toolbar"].includes(group)) {
    throw new Error("CONTRACT_TEST_GROUP must be all, sharded or toolbar.");
  }
  if (group === "toolbar" && shard !== undefined) {
    throw new Error("The toolbar group must not set CONTRACT_TEST_SHARD.");
  }
  if (group === "sharded" && shard === undefined) {
    throw new Error("The sharded group requires CONTRACT_TEST_SHARD.");
  }
  if (group !== "all") {
    if (!toolbarPaths.size || toolbarPaths.size !== TOOLBAR_CONTRACTS.length) {
      throw new Error("The toolbar contract list must contain distinct paths.");
    }
    for (const file of toolbarPaths) {
      const position = files.indexOf(file);
      if (position === -1 || position !== files.lastIndexOf(file)) {
        throw new Error(`Expected exactly one toolbar contract for ${file}.`);
      }
    }
    if (group === "toolbar") return files.filter(file => toolbarPaths.has(file));
  }

  // Assign positions first so every other file stays on its original runner.
  const assigned = selectContractTestShard(files, shard);
  const selected = group === "sharded" ? assigned.filter(file => !toolbarPaths.has(file)) : assigned;
  if (!selected.length) throw new Error(`No contracts selected for CONTRACT_TEST_GROUP=${group}.`);
  return selected;
}

// The dashboard touch test measures consecutive WebKit frames. On hosted
// Linux runners, run it before other browser processes in its original shard.
// This does not change shard membership, timeouts or the remaining concurrency.
const dashboardTouchContract = "tests/dashboard/campaign-card-mobile-layout-browser.test.mts";

export function contractTestBatches(files, platform = process.platform) {
  if (platform === "linux" && files.length > 1 && files.includes(dashboardTouchContract)) {
    const remaining = files.filter(file => file !== dashboardTouchContract);
    if (remaining.length !== files.length - 1) throw new Error("Duplicate dashboard touch contract.");
    return [[dashboardTouchContract], remaining];
  }
  if (platform !== "win32") return [files];
  // Windows caps the full process command line at 32,767 UTF-16 characters.
  // Leave room for Node, flags and quoting while keeping file order and coverage.
  const batches = [];
  let batch = [];
  let length = 0;
  for (const file of files) {
    const argumentLength = file.length + 3;
    if (batch.length && length + argumentLength > 24_000) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(file);
    length += argumentLength;
  }
  if (batch.length) batches.push(batch);
  return batches;
}
