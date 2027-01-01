async (page) => {
  const origin = "http://127.0.0.1:3485";
  const context = page.context();
  const assert = (value, label) => { if (!value) throw Error(label); };
  const fixtureRequest = (data) => context.request.post(origin + "/test-only/return", {
    headers: { "x-fixture": "return" }, data,
  });
  const fixture = await (await context.request.get(origin + "/test-only/organizer", {
    headers: { "x-fixture": "organizer" },
  })).json();
  let sends = 0;
  await context.route("https://soroban-testnet.stellar.org/**", async (route) => {
    const body = route.request().postDataJSON();
    if (body.method === "sendTransaction") sends++;
    const response = await fixtureRequest(body);
    assert(response.ok(), "RPC fixture failed: " + body.method);
    await route.fulfill({ response });
  });
  await context.addInitScript(({ wallet }) => {
    window.syntheticWallet = wallet;
    window.walletApproves = false;
    window.walletPrompts = 0;
    const makeUrl = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      if (blob.type.startsWith("text/csv")) window.latestCsv = blob.text();
      return makeUrl.call(URL, blob);
    };
    window.addEventListener("message", async (event) => {
      const request = event.data;
      if (event.source !== window || request?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      const response = {
        source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: request.messageId,
        isConnected: true, publicKey: window.syntheticWallet,
        networkDetails: { network: "TESTNET", networkPassphrase: "Test SDF Network ; September 2015" },
      };
      if (request.type === "SUBMIT_TRANSACTION") {
        window.walletPrompts++;
        if (!window.walletApproves) response.error = { message: "Canceled" };
        else {
          await new Promise((resolve) => { window.releaseApproval = resolve; });
          const signed = await fetch("/test-only/return", {
            method: "POST", headers: { "Content-Type": "application/json", "x-fixture": "return" },
            body: JSON.stringify({ method: "sign", params: { transaction: request.transactionXdr } }),
          }).then((result) => result.json());
          Object.assign(response, signed.result);
        }
      }
      window.postMessage(response, location.origin);
    });
  }, fixture);
  async function csv(name, suffix) {
    const ready = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    const file = await ready;
    assert(file.suggestedFilename().endsWith(suffix + ".csv"), "Incorrect CSV scope in filename");
    return (await page.evaluate(() => window.latestCsv)).trim().split("\r\n");
  }
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(origin + "/organizer");
  await page.getByText("1–8 of 25").waitFor();
  const campaigns = await csv("Export campaigns CSV", "-all");
  assert(campaigns.length === 26, "Campaign history export omitted a page");
  assert(campaigns.some((line) => line.includes(`"'=HYPERLINK(""https://example.invalid"",""Travel payout"")"`)), "Formula or quote escaping failed");
  assert(!campaigns.join().includes(fixture.otherWallet), "Wallet address leaked from a campaign title");
  assert(campaigns.some((line) => /"900719925\.4740993".*T\d+:\d+:\d+\.000Z/.test(line)), "Exact decimals or UTC timestamps missing");
  await page.getByLabel("Search campaigns").fill("Travel payout 25");
  const subset = await csv("Export filtered campaigns CSV", "-filtered");
  assert(subset.length === 2 && subset[1].startsWith('"filtered"') && subset[1].includes("Travel payout 25"), "Campaign filter export mismatch");
  await page.goto(origin + "/organizer?campaign=" + fixture.id);
  await page.getByRole("heading", { name: fixture.name }).waitFor();
  await page.getByRole("button", { name: "Refresh ledger" }).click();
  await page.getByText("Ledger refreshed.").waitFor();
  const review = page.getByRole("button", { name: "Review return", exact: true });
  const approve = page.getByRole("button", { name: "Continue to Varial", exact: true });
  assert(await review.isDisabled(), "Early return was enabled");
  const allocations = await csv("Export allocations CSV", "-all");
  assert(allocations.length === 3 && allocations[1].includes('"900719925.4740973"') &&
    allocations[2].includes('"0.000002"'), "Allocation totals differ from the exact ledger amounts");
  assert(!allocations.join().includes(fixture.wallet) && !allocations.join().includes(fixture.otherWallet) &&
    !/payout=|@|PASS-|session/i.test(allocations.join()), "Private information in allocations");
  await page.getByLabel("Allocation status").selectOption("unpaid");
  const unpaid = await csv("Export filtered allocations CSV", "-filtered");
  assert(unpaid.length === 2 && unpaid[1].includes('"claimable"') && unpaid[1].includes('"0.000002"'), "Unpaid export mismatch");
  assert(await page.getByText("View paid receipt", { exact: false }).count() === 0, "Paid allocation was visible in unpaid filter");
  await fixtureRequest({ method: "expire" });
  await page.getByRole("button", { name: "Refresh ledger" }).click();
  await page.getByText("Recoverable after expiry").waitFor();
  await review.focus();
  await page.keyboard.press("Enter");
  const preview = page.getByRole("heading", { name: "Return 0.000002 XLM on Stellar Testnet" });
  await preview.waitFor();
  assert(await preview.evaluate((element) => document.activeElement === element), "Preview did not receive keyboard focus");
  await page.screenshot({ path: "build/p01c-return-1440.png", fullPage: true });
  await page.setViewportSize({ width: 320, height: 850 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Return preview overflows at 320px");
  await page.screenshot({ path: "build/p01c-return-320.png", fullPage: true });
  await page.evaluate((wallet) => { window.syntheticWallet = wallet; }, fixture.otherWallet);
  await approve.click();
  await page.getByRole("alert").filter({ hasText: "wallet account changed" }).waitFor();
  assert(await page.evaluate(() => window.walletPrompts) === 0 && sends === 0, "Wrong wallet reached signing");
  await page.evaluate((wallet) => { window.syntheticWallet = wallet; }, fixture.wallet);
  await approve.click();
  await page.getByRole("alert").filter({ hasText: "wallet did not sign" }).waitFor();
  assert(await page.evaluate(() => window.walletPrompts) === 1 && sends === 0, "Canceled signature was submitted");
  const sibling = await context.newPage();
  await sibling.goto(origin + "/organizer?campaign=" + fixture.id);
  await sibling.getByRole("button", { name: "Review return", exact: true }).click();
  await page.evaluate(() => {
    window.walletApproves = true;
    const button = [...document.querySelectorAll("button")].find((button) => button.textContent === "Continue to Varial");
    button.click();
    button.click();
  });
  await page.waitForFunction(() => typeof window.releaseApproval === "function");
  await sibling.getByRole("button", { name: "Continue to Varial", exact: true }).click();
  await sibling.getByRole("alert").filter({ hasText: "A return is in progress in another tab." }).waitFor();
  assert(await sibling.evaluate(() => window.walletPrompts) === 0, "Second tab reached signing");
  await page.evaluate(() => window.releaseApproval());
  await sibling.close();
  await page.getByText("Confirmation is pending.", { exact: false }).waitFor();
  assert(await page.evaluate(() => window.walletPrompts) === 2 && sends === 1, "Double click caused another sign or submit");
  await page.reload();
  await page.getByRole("button", { name: "Check return confirmation" }).click();
  await page.getByText("Return confirmed on Stellar Testnet.").waitFor();
  await page.getByText("The unclaimed balance has been returned to the sponsor.").waitFor();
  const hash = (await page.getByRole("link", { name: "Verify return transaction" }).getAttribute("href")).split("/").pop();
  const returned = await csv("Export campaign CSV", "-campaign");
  assert(returned[1].includes('"returned","900719925.4740993","900719925.4740973","0","0.000002"') &&
    returned[1].endsWith('"' + hash + '"'), "Returned amounts or transaction proof differ");
  await page.screenshot({ path: "build/p01c-returned-320.png", fullPage: true });
  const fresh = await page.context().browser().newContext({
    viewport: { width: 320, height: 850 }, hasTouch: true, isMobile: true, reducedMotion: "reduce",
  });
  const recheck = await fresh.request.get(origin + "/test-only/organizer", { headers: { "x-fixture": "organizer" } });
  assert(recheck.ok(), "Second session unavailable");
  const reopened = await fresh.newPage();
  await reopened.goto(origin + "/organizer?campaign=" + fixture.id);
  await reopened.getByText("The unclaimed balance has been returned to the sponsor.").waitFor();
  assert(await reopened.getByRole("button", { name: "Review return" }).count() === 0 && sends === 1, "Already returned campaign allowed another transfer");
  await reopened.getByRole("button", { name: "Export allocations CSV", exact: true }).tap();
  await fresh.close();
  return "PASS: CSV scope, exact amounts, spreadsheet escaping, privacy, unpaid filter, early return, wrong signer, canceled signature, duplicate clicks, pending reload, confirmed return and second context.";
}
