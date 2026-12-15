import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const granted = "12345678-1000-4000-8000-000000000001";
const other = "12345678-1000-4000-8000-000000000002";
const source = ts.transpileModule(readFileSync("lib/accountingAccess.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test("the server requires the exact establishment and fails closed on malformed or unavailable grants", async () => {
  const moduleExports = {} as { hasAccountAccountingAccess: (accountId: string | null) => Promise<boolean> };
  let calls = 0;
  let result = () => Response.json([{ account_id: granted }]);
  new Function("exports", "require", "process", "fetch", source)(
    moduleExports, (id: string) => assert.equal(id, "server-only"),
    { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "test" } },
    (url: URL, init: RequestInit) => {
      calls++;
      assert.equal(url.pathname, "/rest/v1/accounting_access_grants");
      assert.equal(url.searchParams.get("select"), "account_id");
      assert.equal(url.searchParams.get("account_id"), "eq." + (calls === 2 ? other : granted));
      assert.equal(init.cache, "no-store");
      return result();
    },
  );
  const check = moduleExports.hasAccountAccountingAccess;
  for (const id of [null, "", "wrong", granted + ",other"]) assert.equal(await check(id), false);
  assert.equal(calls, 0);
  assert.equal(await check(granted), true);
  assert.equal(await check(other), false);
  for (const response of [
    () => Response.json([]), () => Response.json({ account_id: granted }),
    () => Response.json([{ account_id: granted }, { account_id: other }]),
    () => new Response(null, { status: 503 }), () => { throw new Error("offline"); },
  ]) {
    result = response;
    assert.equal(await check(granted), false);
  }
  assert.equal(calls, 7);
});
