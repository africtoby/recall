async (page) => {
  const origin = "http://127.0.0.1:3485";
  const endpoint = origin + "/test-only/walkthrough";
  const headers = { "x-fixture": "walkthrough" };
  const evidence = "build/p01d/";
  const assert = (value, label) => { if (!value) throw Error(label); };
  const context = page.context();
  const browser = context.browser();
  const mobile = await browser.newContext({
    viewport: { width: 320, height: 850 }, hasTouch: true, isMobile: true, reducedMotion: "reduce",
  });
  const other = await browser.newContext();
  const { sponsor, recipient } = await (await context.request.get(endpoint, { headers })).json();
  const errors = [];

  async function setup(target, wallet) {
    await target.route("https://soroban-testnet.stellar.org/**", async (route) => {
      const data = route.request().postDataJSON();
      const response = await target.request.post(endpoint, { headers, data });
      await route.fulfill({ response });
    });
    await target.addInitScript((address) => {
      window.latestCsv = "";
      window.activeFixtureWallet = address;
      const makeUrl = URL.createObjectURL;
      URL.createObjectURL = (blob) => {
        if (blob.type.startsWith("text/csv")) window.latestCsv = blob.text();
        return makeUrl.call(URL, blob);
      };
      window.addEventListener("message", async (event) => {
        const request = event.data;
        if (event.source !== window || request?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        const wallet = window.activeFixtureWallet;
        const response = {
          source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: request.messageId, isAllowed: true,
          isConnected: true, publicKey: wallet, signerAddress: wallet,
          networkDetails: { network: "TESTNET", networkPassphrase: "Test SDF Network ; September 2015" },
        };
        if (["SUBMIT_BLOB", "SUBMIT_TRANSACTION"].includes(request.type)) {
          const method = request.type === "SUBMIT_BLOB" ? "signMessage" : "signTransaction";
          const signed = await fetch("/test-only/walkthrough", {
            method: "POST", headers: { "Content-Type": "application/json", "x-fixture": "walkthrough" },
            body: JSON.stringify({ method, params: { wallet, message: request.blob, transaction: request.transactionXdr } }),
          }).then((result) => result.json());
          Object.assign(response, signed.result);
        }
        window.postMessage(response, location.origin);
      });
    }, wallet);
    target.on("page", inspect);
  }
  function inspect(tab) {
    tab.setDefaultTimeout(12000);
    tab.on("pageerror", (error) => errors.push(error.message));
  }
  const button = (tab, name) => tab.getByRole("button", { name });
  const settings = (tab) => tab.locator("summary").filter({ hasText: "Account settings" });
  const fits = (tab) => tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  async function signIn(tab) {
    await tab.goto(origin + "/organizer");
    await button(tab, "Sign in with Varial").click();
    await settings(tab).waitFor();
  }
  async function fund(tab, title) {
    await tab.getByLabel("Payout name").fill(title);
    await tab.getByLabel("Recipient list").fill(
      "seller_id,order_id,recipient_address,amount_xlm,status\nFixture,DIRECT," + recipient + ",1.0000001,approved",
    );
    await tab.getByRole("combobox", { name: "Who qualifies?" }).selectOption("approved");
    await button(tab, /Review 1 eligible/).click();
    await button(tab, "Connect organizer wallet").click();
    await button(tab, /Sign & fund 1\.0000001 XLM/).click();
  }
  try {
    await setup(context, sponsor);
    await setup(mobile, sponsor);
    await setup(other, recipient);
    inspect(page);
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.goto(origin);
    await page.getByRole("link", { name: "Organizer", exact: true }).focus();
    await page.screenshot({ path: evidence + "landing-1440.png" });
    await page.keyboard.press("Enter");
    await button(page, "Sign in with Varial").press("Enter");
    await settings(page).press("Enter");
    await page.getByLabel("Organization name").fill("Fixture Travel Office");
    await button(page, "Save profile").press("Enter");
    await page.getByText("Organization profile saved.").waitFor();
    await page.getByRole("link", { name: "Create a payout" }).first().click();
    await fund(page, "Fixture Travel Reimbursement");
    await page.waitForURL("**/organizer?campaign=*");
    await page.getByRole("heading", { name: "Fixture Travel Reimbursement" }).waitFor();
    const detail = page.url();
    const campaign = new URL(detail).searchParams.get("campaign");
    const claim = origin + "/?payout=" + sponsor + "." + campaign;
    await page.screenshot({ path: evidence + "funded-1440.png" });
    await settings(page).click();
    await button(page, "Sign out").click();
    await button(page, "Sign in with Varial").waitFor();
    assert((await context.request.get(origin + "/api/organizer/campaigns")).status() === 401, "Logout left history accessible");

    const phone = await mobile.newPage();
    await phone.goto(origin);
    assert(await fits(phone), "Landing overflow at 320px");
    await phone.screenshot({ path: evidence + "landing-320.png" });
    await signIn(phone);
    await phone.getByText("Fixture Travel Office", { exact: true }).waitFor();
    assert(await fits(phone), "History overflow at 320px");
    await phone.getByRole("link", { name: "Fixture Travel Reimbursement" }).tap();
    await phone.waitForURL(detail);
    assert(await fits(phone), "Detail overflow at 320px");
    assert(await phone.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), "Reduced motion missing");

    const recipientPage = await other.newPage();
    await recipientPage.goto(claim);
    await button(recipientPage, /Connect wallet.*check eligibility/).click();
    await button(recipientPage, /^Claim 1\.0000001 XLM$/).click();
    await recipientPage.getByText("Claimed ✓").waitFor();
    await recipientPage.getByRole("link", { name: /View claim transaction/ }).waitFor();
    await recipientPage.screenshot({ path: evidence + "recipient-paid.png" });
    await button(phone, "Refresh ledger").tap();
    await phone.getByText("Ledger refreshed.").waitFor();
    await phone.locator("summary").filter({ hasText: "View paid receipt" }).tap();
    await phone.getByText("Paid status verified at").waitFor();
    const download = phone.waitForEvent("download");
    await button(phone, "Export campaign CSV").tap();
    await (await download).saveAs(evidence + "reconciled.csv");
    const csv = await phone.evaluate(() => window.latestCsv);
    assert(csv.includes('"paid","1.0000001","1.0000001","0","0","0","0"'), "CSV balances do not reconcile");
    assert(!csv.includes(sponsor) && !csv.includes(recipient), "Wallet address in campaign report");
    await phone.screenshot({ path: evidence + "reconciled-320.png", fullPage: true });

    await signIn(recipientPage);
    await recipientPage.getByText(/No campaigns attached to this wallet/).waitFor();
    await recipientPage.goto(detail);
    await recipientPage.getByRole("alert").filter({ hasText: "Campaign unavailable." }).waitFor();

    await page.goto(origin);
    await button(page, /^Create a payout/).click();
    await button(page, /^Stellar Testnet$/).click();
    await page.route("**/api/organizer/session", (route) => route.fulfill({
      status: 503, json: { error: "Organizer accounts are temporarily unavailable." },
    }), { times: 1 });
    await fund(page, "Fixture Guest Funding");
    await page.waitForURL("**/?payout=*");
    assert(!page.url().includes("account-sync"), "Guest funding requested account recovery");
    const guestLink = page.url();
    await signIn(page);
    await page.locator("summary").filter({ hasText: "Import a funded payout" }).click();
    const local = page.getByLabel("Import from this browser");
    const option = await local.getByRole("option", { name: /^Fixture Guest Funding/ }).getAttribute("value");
    await local.selectOption(option);
    await button(page, "Verify and import").click();
    await page.getByText("Campaign saved to your account.").waitFor();
    const guest = await (await context.request.get(origin + "/api/organizer/campaigns")).json();
    assert(guest.campaigns.some((row) => guestLink.endsWith(row.code) && row.title === "Fixture Guest Funding" &&
      row.ledger.funded === "10000001"), "Guest funding or title was not recovered");

    await recipientPage.goto(origin);
    await button(recipientPage, "Find my claim").click();
    await recipientPage.getByText("Get a Recall ID without a wallet").click();
    await button(recipientPage, "Create my pass").click();
    const pass = await recipientPage.getByLabel("Private Recall pass", { exact: true }).inputValue();
    assert(/^PASS-/.test(pass), "Pass generation failed");
    const requests = [];
    recipientPage.on("request", (request) => requests.push(request.url() + (request.postData() || "")));
    await button(recipientPage, "Clear from screen").click();
    await recipientPage.getByLabel("Private Recall pass or public Stellar address").fill(pass);
    await button(recipientPage, "Find payouts").click();
    await recipientPage.getByText("No unclaimed payouts", { exact: true }).waitFor();
    assert(requests.every((request) => !request.includes(pass)), "Private pass left its browser");
    await recipientPage.goto(origin);
    await button(recipientPage, "Find my claim").click();
    await recipientPage.getByLabel("Booking email").fill("trip@example.invalid");
    await button(recipientPage, "Email me a code").click();
    await recipientPage.getByLabel("8-digit code").waitFor();
    const code = await (await other.request.get(origin + "/test-only/mail", { headers: { "x-fixture": "otp" } })).text();
    assert(/^\d{8}$/.test(code), "Local email code missing");
    await recipientPage.getByLabel(/Verification code|8-digit code/).fill(code);
    await button(recipientPage, "Verify and find payouts").click();
    await recipientPage.getByText("Booking email verified").waitFor();
    assert(errors.length === 0, errors.join("\n"));
    return "PASS: wallet sign-in and profile, funding, logout, new-context recovery, recipient claim, reconciliation, CSV, second organizer, guest funding and import, private pass and email verification.";
  } finally {
    await mobile.close();
    await other.close();
  }
}
