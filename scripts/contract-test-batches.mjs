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

// Windows caps the full process command line at 32,767 UTF-16 characters.
// Leave room for Node, flags and quoting while keeping file order and coverage.
export function contractTestBatches(files, platform = process.platform) {
  if (platform !== "win32") return [files];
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
