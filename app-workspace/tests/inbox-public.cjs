// Public, read-only smoke test. Requires Chrome and Playwright. No signer or test credentials.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const url = "https://recall-payouts.glowingbook256.chatgpt.site";
    for (const width of [390, 1360]) {
      const p = await b.newPage({ viewport: { width, height: 840 } });
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(url);
      await p.getByRole("button", { name: "Find my claim" }).click();
      await p.getByText("Get a Recall ID without a wallet").click();
      await p.getByRole("button", { name: "Create my pass" }).click();
      const rid = await p
        .getByLabel("Public Recall ID", { exact: true })
        .inputValue();
      assert.match(rid, /^RID-G[A-Z2-7]{55}$/);
      const pass = await p
        .getByLabel("Private Recall pass", { exact: true })
        .inputValue();
      let leaked = false;
      p.on("request", (r) => {
        if ((r.url() + (r.postData() || "")).includes(pass)) leaked = true;
      });
      await p.getByRole("button", { name: "Clear from screen" }).click();
      const input = p.getByLabel(
        "Private Recall pass or public Stellar address",
      );
      await input.fill("PASS-invalid");
      await p.getByRole("button", { name: "Find payouts" }).click();
      await p.getByText(/Enter a valid private Recall pass/).waitFor();
      await input.fill(pass);
      await p.getByRole("button", { name: "Find payouts" }).click();
      await p
        .getByText("No unclaimed payouts", { exact: true })
        .waitFor({ timeout: 50000 });
      assert(!leaked);
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      assert.deepEqual(errors, []);
      console.log(width, "wallet-free empty and invalid lookup passed");
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
