import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { contractTestBatches, selectContractTestShard } from "../../scripts/contract-test-batches.mjs";

const files = Array.from({ length: 650 }, (_, index) => `tests/representative-contract-suite/contract-regression-${index}.test.mts`);

test("the CI matrix assigns every discovered contract to exactly one runner", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const indices = JSON.parse(workflow.match(/^\s*shard: (\[[\d, ]+\])/m)?.[1] ?? "[]");
  assert.ok(indices.length > 0);
  assert.ok(workflow.includes("CONTRACT_TEST_SHARD: ${{ matrix.shard }}/${{ strategy.job-total }}"));
  const contracts = readdirSync(new URL("../", import.meta.url), { recursive: true })
    .filter(file => /\.test\.m[jt]s$/i.test(file)).sort();
  const assigned = indices.flatMap(index => selectContractTestShard(contracts, `${index}/${indices.length}`));
  assert.deepEqual(assigned.sort(), contracts);
});

test("the default run and a single shard both keep every contract in order", () => {
  assert.deepEqual(selectContractTestShard(files), files);
  assert.deepEqual(selectContractTestShard(files, "1/1"), files);
});

test("one-based contract shards cover each file exactly once before Windows batching", () => {
  const sorted = [...files].sort();
  const shards = [1, 2, 3, 4].map((index) => selectContractTestShard(sorted, `${index}/4`));
  assert.deepEqual(shards.map((shard) => shard.length), [163, 163, 162, 162]);
  for (const [position, file] of sorted.entries()) {
    assert.equal(shards[position % 4][Math.floor(position / 4)], file);
  }
  const batched = shards.flatMap((shard) => contractTestBatches(shard, "win32")).flat();
  assert.equal(new Set(batched).size, batched.length);
  assert.deepEqual(batched.sort(), sorted);
});

test("invalid shard values cannot silently skip contracts or start a full run", () => {
  for (const shard of ["", " ", "1", "0/4", "1/0", "5/4", "1/651", "-1/4", "1.5/4", "1/4x", "1/4/2", "1/4 "]) {
    assert.throws(() => selectContractTestShard(files, shard), /CONTRACT_TEST_SHARD/, shard);
  }
  assert.throws(() => selectContractTestShard([], "1/1"), /CONTRACT_TEST_SHARD/);
});

test("Windows batches every contract file without exceeding command-line headroom", () => {
  const batches = contractTestBatches(files, "win32");
  assert.ok(batches.length > 1);
  assert.deepEqual(batches.flat(), files);
  assert.ok(batches.every((batch) => batch.reduce((size, file) => size + file.length + 3, 0) <= 24_000));
});

test("Linux CI retains one complete test runner and small Windows suites stay together", () => {
  assert.deepEqual(contractTestBatches(files, "linux"), [files]);
  assert.deepEqual(contractTestBatches(files.slice(0, 4), "win32"), [files.slice(0, 4)]);
});
