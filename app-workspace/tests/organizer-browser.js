async (page) => {
  const origin = "http://127.0.0.1:3485";
  const proof = "0".repeat(63) + "1";
  const evidence = "docs/evidence/p01b/";
  const assert = (result, label) => { if (!result) throw Error(label); };
  const widthFits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const press = async (locator, key = "Enter") => {
    await locator.focus();
    await page.keyboard.press(key);
  };
  const bootstrap = async (context, empty = false) => {
    const result = await context.request.get(origin + "/test-only/" + (empty ? "empty-" : "") + "organizer", {
      headers: { "x-fixture": "organizer" },
    });
    assert(result.ok(), "Local signed session fixture was unavailable");
    return result.json();
  };
  const walletFixture = async (target, fixture) => {
    await target.addInitScript((address) => {
      window.syntheticWallet = address;
      window.addEventListener("message", (event) => {
        const request = event.data;
        if (event.source !== window || request?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        window.postMessage({
          source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
          messagedId: request.messageId,
          isConnected: true,
          publicKey: window.syntheticWallet,
          networkDetails: { network: "TESTNET", networkPassphrase: "Test SDF Network ; September 2015" },
        }, window.location.origin);
      });
    }, fixture.wallet);
  };

  const context = page.context();
  page.setDefaultTimeout(8000);
  const fixture = await bootstrap(context);
  await walletFixture(page, fixture);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.setViewportSize({ width: 1440, height: 990 });
  await page.goto(origin);
  await page.getByRole("button", { name: "Presale" }).click();
  await page.getByText("Orbit sale refunds", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "Find a claim", exact: true }).click();
  await page.getByRole("heading", { name: "Find your claim" }).waitFor();
  await press(page.getByRole("link", { name: "Organizer", exact: true }));
  await page.waitForURL("**/organizer");
  await page.getByText("1–8 of 25").waitFor();
  await page.locator(".organizer-money dd").filter({ hasText: "22,517,998,136.8524825 XLM" }).waitFor();
  await page.getByText("1 campaign needs sync.", { exact: false }).waitFor();
  await page.screenshot({ path: evidence + "dashboard-1440.png", fullPage: true });

  await press(page.getByRole("button", { name: "Next", exact: true }));
  await page.getByText("9–16 of 25").waitFor();
  await page.getByLabel("Search campaigns").fill("Travel payout 25");
  await page.getByRole("link", { name: "Travel payout 25" }).waitFor();
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("returned");
  await page.getByText("No campaigns match these filters.").waitFor();
  await press(page.getByRole("button", { name: "Clear filters" }));
  await page.getByRole("combobox", { name: "Funding date" }).selectOption("7");
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("title");
  const row = page.getByRole("link", { name: fixture.name });
  await press(row);
  await page.waitForURL("**/organizer?campaign=" + proof);
  await page.getByRole("heading", { name: fixture.name }).waitFor();
  await page.getByText("Showing the last verified snapshot.", { exact: false }).waitFor();
  assert(await page.getByText("Currently claimable", { exact: true }).count() === 0, "Stale balance should not be claimable");
  await page.reload();
  await page.getByRole("heading", { name: fixture.name }).waitFor();
  await press(page.getByRole("button", { name: "Refresh ledger" }));
  await page.getByText("Ledger refreshed.").waitFor();
  await page.getByText("Currently claimable", { exact: true }).waitFor();
  await press(page.getByRole("button", { name: "Copy claim link" }));
  await page.getByText("Claim link copied.").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert(copied === origin + "/?payout=" + fixture.wallet + "." + proof, "Copied the wrong claim URL");
  await page.getByLabel("Find by public allocation ID").fill("0".repeat(64));
  const receipt = page.locator("summary").filter({ hasText: "View paid receipt" });
  await press(receipt);
  await page.getByText("Paid status verified at").waitFor();
  await page.getByText("0.000002 XLM", { exact: true }).first().waitFor();
  await page.screenshot({ path: evidence + "detail-1440.png", fullPage: true });

  await context.setOffline(true);
  await page.getByText("You’re offline. Reconnect to update or retry.").waitFor();
  await press(page.getByRole("button", { name: "Refresh ledger" }));
  await page.getByRole("alert").filter({ hasText: "You’re offline." }).waitFor();
  await context.setOffline(false);
  await press(page.getByRole("button", { name: "Refresh ledger" }));
  await page.getByText("Ledger refreshed.").waitFor();
  await page.getByRole("link", { name: "Campaigns", exact: false }).first().click();
  await page.getByText("1–8 of 25").waitFor();
  await page.goBack();
  await page.getByRole("heading", { name: fixture.name }).waitFor();
  await page.getByRole("link", { name: "Campaigns", exact: false }).first().click();

  await press(page.getByRole("link", { name: "Create a payout" }));
  await page.waitForURL("**/organizer/new");
  await page.getByRole("heading", { name: "Create a payout" }).waitFor();
  await page.getByLabel("Payout name").fill("Synthetic volunteer travel");
  await page.getByLabel("Recipient list").fill("seller_id,order_id,recipient_address,amount_xlm,status\nSource,TEST-01," +
    fixture.otherWallet + ",1.0000001,approved");
  await page.getByRole("combobox", { name: "Who qualifies?" }).selectOption("approved");
  await page.getByRole("button", { name: "Review 1 eligible" }).click();
  await page.getByRole("heading", { name: "Review payout" }).waitFor();
  await page.getByText("1.0000001 XLM", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "Connect organizer wallet" }).waitFor();
  await page.screenshot({ path: evidence + "funding-review-1440.png", fullPage: true });
  await page.getByRole("button", { name: "Edit list" }).click();
  assert(await page.getByLabel("Payout name").inputValue() === "Synthetic volunteer travel", "Draft lost when returning to Edit list");
  await page.getByRole("button", { name: "Campaigns" }).click();
  await page.waitForURL("**/organizer");

  await press(page.locator("summary").filter({ hasText: "Account settings" }));
  await page.getByLabel("Organization name").fill("Northlight Test Organization");
  await press(page.getByRole("button", { name: "Save profile" }));
  await page.getByText("Organization profile saved.").waitFor();
  await page.reload();
  await page.getByText("Northlight Test Organization", { exact: true }).waitFor();
  await press(page.locator("summary").filter({ hasText: "Import a funded payout" }));
  await page.getByLabel("Testnet recovery code or link").fill(fixture.importCode);
  await press(page.getByRole("button", { name: "Verify and import" }));
  await page.getByText("Campaign saved to your account.").waitFor();
  await page.getByRole("button", { name: "Refresh ledger" }).waitFor();

  const mobile = await page.context().browser().newContext({
    viewport: { width: 320, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce",
  });
  await bootstrap(mobile);
  const phone = await mobile.newPage();
  phone.setDefaultTimeout(8000);
  await walletFixture(phone, fixture);
  for (const width of [320, 390, 768]) {
    await phone.setViewportSize({ width, height: 850 });
    await phone.goto(origin);
    await phone.getByRole("link", { name: "Organizer", exact: true }).tap();
    await phone.getByText("1–8 of 26").waitFor();
    assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "History overflows at " + width);
    assert(await phone.evaluate(() => getComputedStyle(document.querySelector(".organizer-hero .engraving")).transitionDuration === "0s"),
      "Reduced motion still transitions");
    await phone.screenshot({ path: evidence + "dashboard-" + width + ".png", fullPage: true });
    await phone.goto(origin + "/organizer?campaign=" + proof);
    await phone.getByRole("heading", { name: fixture.name }).waitFor();
    assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Campaign detail overflows at " + width);
    if (width === 320) await phone.screenshot({ path: evidence + "detail-320.png", fullPage: true });
  }

  await phone.evaluate((otherWallet) => { window.syntheticWallet = otherWallet; }, fixture.otherWallet);
  await phone.getByText("The active wallet or network changed.", { exact: false }).waitFor();
  assert(await phone.getByRole("heading", { name: fixture.name }).count() === 0, "Wallet switch retained private detail");
  await phone.getByRole("button", { name: "Sign out", exact: true }).tap();
  await phone.getByText("Signed out.", { exact: true }).waitFor();
  await phone.reload();
  await phone.getByRole("button", { name: "Sign in with Varial" }).waitFor();
  await mobile.close();

  await page.goto(origin + "/organizer?campaign=" + proof);
  await page.getByRole("heading", { name: fixture.name }).waitFor();
  assert(await widthFits(), "Desktop campaign detail overflows");
  const sibling = await context.newPage();
  await walletFixture(sibling, fixture);
  await sibling.goto(origin + "/organizer?campaign=" + proof);
  await sibling.getByRole("heading", { name: fixture.name }).waitFor();
  await press(page.locator("summary").filter({ hasText: "Account settings" }));
  await press(page.getByRole("button", { name: "Sign out", exact: true }));
  await page.getByText("Signed out.", { exact: true }).waitFor();
  await sibling.getByRole("button", { name: "Sign in with Varial" }).waitFor();
  assert(await sibling.getByRole("heading", { name: fixture.name }).count() === 0, "Cross-tab logout retained detail");
  const empty = await context.browser().newContext();
  await bootstrap(empty, true);
  const newAccount = await empty.newPage();
  newAccount.setDefaultTimeout(8000);
  await walletFixture(newAccount, { wallet: fixture.otherWallet });
  await newAccount.route("**/api/organizer/campaigns", (route) => route.fulfill({ status: 503, json: { error: "History unavailable." } }), { times: 1 });
  await newAccount.goto(origin + "/organizer");
  await newAccount.getByRole("alert").filter({ hasText: "History unavailable." }).waitFor();
  await newAccount.getByRole("button", { name: "Retry history" }).click();
  await newAccount.getByText("No campaigns attached to this wallet yet.", { exact: false }).waitFor();
  await newAccount.screenshot({ path: evidence + "empty.png", fullPage: true });
  await newAccount.goto(origin + "/organizer?campaign=" + proof);
  await newAccount.getByRole("alert").filter({ hasText: "Campaign unavailable." }).waitFor();
  assert(await newAccount.getByRole("heading", { name: fixture.name }).count() === 0, "Wrong wallet can view the campaign");
  await empty.close();
  await sibling.close();
  return "PASS: keyboard and touch navigation, 320/390/768/1440 layouts, exact totals, full-history search, sorting, filters, paging, detail reload, copied claim link, paid receipt, offline/error/retry, ledger refresh, profile save, import, signed-out and switched-wallet privacy, Testnet funding review and return.";
}
