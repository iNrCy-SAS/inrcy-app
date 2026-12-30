import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { TOOLBAR_CONTRACTS, contractTestBatches, selectContractTestShard, selectContractTests } from "../../scripts/contract-test-batches.mjs";

const files = Array.from({ length: 650 }, (_, index) => `tests/representative-contract-suite/contract-regression-${index}.test.mts`);

test("the four original CI shards and the dedicated WebKit runner cover each real contract exactly once", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const jobs = workflow.split(/^  (?=[\w-]+:\s*$)/m);
  const matrix = jobs.find(job => job.startsWith("contracts:")) ?? "";
  const dedicated = jobs.find(job => job.startsWith("toolbar-browser:")) ?? "";
  const build = jobs.find(job => job.startsWith("build:")) ?? "";
  const indices = JSON.parse(matrix.match(/^\s*shard: (\[[\d, ]+\])/m)?.[1] ?? "[]");
  assert.deepEqual(indices, [1, 2, 3, 4]);
  assert.ok(matrix.includes("CONTRACT_TEST_SHARD: ${{ matrix.shard }}/${{ strategy.job-total }}"));
  assert.match(matrix, /CONTRACT_TEST_GROUP: sharded\s*$/m);
  assert.match(dedicated, /CONTRACT_TEST_GROUP: toolbar\s*$/m);
  assert.match(dedicated, /CONTRACT_TEST_CONCURRENCY: ["']?1["']?\s*$/m);
  assert.doesNotMatch(dedicated, /CONTRACT_TEST_SHARD|^\s*needs:/m);
  for (const job of [matrix, dedicated]) {
    assert.match(job, /run: npm run test:contracts\s*$/m);
    assert.match(job, /playwright install --with-deps chromium webkit/);
  }
  assert.match(build, /needs: \[checks, contracts, toolbar-browser, compile\]/);
  assert.match(build, /needs\.toolbar-browser\.result\s*\}\}" = success/);

  const contracts = readdirSync(new URL("../", import.meta.url), { recursive: true })
    .filter(file => /\.test\.m[jt]s$/i.test(file))
    .map(file => "tests/" + file.replaceAll("\\", "/"))
    .sort();
  const toolbar = selectContractTests(contracts, { group: "toolbar" });
  assert.equal(toolbar.length, 4);
  assert.deepEqual(toolbar, TOOLBAR_CONTRACTS);
  assert.deepEqual(selectContractTests(contracts), contracts);
  const regular = indices.flatMap(index => {
    const shard = `${index}/${indices.length}`;
    const original = selectContractTestShard(contracts, shard);
    const selected = selectContractTests(contracts, { group: "sharded", shard });
    assert.deepEqual(selected, original.filter(file => !TOOLBAR_CONTRACTS.includes(file)));
    return selected;
  });
  const assigned = [...regular, ...toolbar];
  const touch = "tests/dashboard/campaign-card-mobile-layout-browser.test.mts";
  const recharge = "tests/sites/site-workspace-recharge-browser.test.mjs";
  assert.ok(regular.includes(touch));
  assert.ok(regular.includes(recharge));
  for (const index of indices) {
    const original = selectContractTests(contracts, { group: "sharded", shard: `${index}/${indices.length}` });
    const batches = contractTestBatches(original, "linux");
    assert.deepEqual(batches.flat().sort(), original, "each Linux shard keeps exactly the same files");
    const first = [touch, recharge].filter(file => original.includes(file));
    assert.deepEqual(batches, [...first.map(file => [file]), original.filter(file => !first.includes(file))]);
  }
  assert.equal(new Set(assigned).size, assigned.length);
  assert.deepEqual(assigned.sort(), contracts);
});

test("the default run and a single shard both keep every contract in order", () => {
  const complete = [...files, ...TOOLBAR_CONTRACTS].sort();
  assert.deepEqual(selectContractTests(complete), complete);
  assert.deepEqual(selectContractTests(complete, { group: "all" }), complete);
  assert.deepEqual(selectContractTests(complete, { shard: "2/4" }), selectContractTestShard(complete, "2/4"));
  assert.deepEqual(selectContractTestShard(files), files);
  assert.deepEqual(selectContractTestShard(files, "1/1"), files);
});

test("invalid or empty contract groups cannot silently skip files or run an unintended suite", () => {
  const complete = [...files, ...TOOLBAR_CONTRACTS];
  for (const group of ["", " ", "unknown", "toolbar ", "shard", "ALL"]) {
    assert.throws(() => selectContractTests(complete, { group }), /CONTRACT_TEST_GROUP/);
  }
  assert.throws(() => selectContractTests(complete, { group: "sharded" }), /CONTRACT_TEST_SHARD/);
  for (const shard of ["", "1/1", "4/4"]) {
    assert.throws(() => selectContractTests(complete, { group: "toolbar", shard }), /CONTRACT_TEST_SHARD/);
  }
  assert.throws(() => selectContractTests([], { group: "all" }), /No contracts/);
  assert.throws(() => selectContractTests(TOOLBAR_CONTRACTS, { group: "sharded", shard: "1/1" }), /No contracts/);
});

test("each dedicated editor contract must be present exactly once in the inventory", () => {
  for (const file of TOOLBAR_CONTRACTS) {
    const others = TOOLBAR_CONTRACTS.filter(candidate => candidate !== file);
    for (const options of [{ group: "toolbar" }, { group: "sharded", shard: "1/4" }]) {
      assert.throws(() => selectContractTests([...files, ...others], options), /exactly one toolbar/);
      assert.throws(() => selectContractTests([...files, ...TOOLBAR_CONTRACTS, file], options), /exactly one toolbar/);
      // Replacing a missing contract with a duplicate must fail even when the total matches.
      assert.throws(() => selectContractTests([...files, ...others, others[0]], options), /exactly one toolbar/);
    }
  }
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

test("frame-sensitive contracts stay separate even if both land on the same Linux runner", () => {
  const touch = "tests/dashboard/campaign-card-mobile-layout-browser.test.mts";
  const recharge = "tests/sites/site-workspace-recharge-browser.test.mjs";
  assert.deepEqual(contractTestBatches([recharge, touch], "linux"), [[touch], [recharge]]);
  assert.deepEqual(contractTestBatches([files[0], recharge, touch, files[1]], "linux"), [[touch], [recharge], files.slice(0, 2)]);
  for (const file of [touch, recharge]) {
    assert.deepEqual(contractTestBatches([file], "linux"), [[file]]);
    assert.throws(() => contractTestBatches([file, files[0], file], "linux"), /Duplicate/);
  }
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
