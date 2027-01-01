const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1360, 390, 320]) {
      const p = await b.newPage({
        viewport: { width, height: 900 },
        deviceScaleFactor: width > 800 ? 0.72 : 1,
        hasTouch: width < 500,
        reducedMotion: width === 390 ? "reduce" : "no-preference",
      });
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      const snap = async (name) => {
        await p.waitForTimeout(380);
        if (await p.evaluate(() => document.body.scrollWidth > innerWidth))
          throw Error("Overflow " + width + " " + name);
        if (process.env.RECALL_SHOTS)
          await p.screenshot({
            path: process.env.RECALL_SHOTS + "/" + name + width + ".jpg",
            fullPage: true,
            quality: 90,
          });
      };
      const click = async (name) =>
        p.getByRole("button", { name }).first().click();
      await p.goto("http://127.0.0.1:3472/");
      await p.locator(".lead button:enabled").first().waitFor();
      await p.getByText("Flight AX 204", { exact: false }).first().waitFor();
      await p.evaluate(() => document.fonts.ready);
      await snap("launch");
      // Check the transition itself. A settled screenshot misses stacked totals.
      await p.evaluate(async () => {
        const card = document.querySelector(".payout-sheet");
        const tabs = document.querySelector(".examples");
        const buttons = tabs.querySelectorAll("button");
        window.scrollTo({ top: 360, behavior: "instant" });
        const top = tabs.getBoundingClientRect().top;
        const height = card.getBoundingClientRect().height;
        const scroll = window.scrollY;
        const pill = tabs.querySelector(".current-example");
        const ink = tabs.querySelector(".example-ink");
        for (const index of [1, 2, 3, 0, 3, 1]) {
          let x = pill.getBoundingClientRect().left;
          const target = buttons[index].getBoundingClientRect().left;
          const direction = Math.sign(target - x);
          buttons[index].click();
          const start = performance.now();
          do {
            await new Promise(requestAnimationFrame);
            const displayed = parseInt(
              card.querySelector(".principal").textContent,
              10,
            );
            const shares = Array.from(
              card.querySelectorAll(".shares b"),
              (el) => parseInt(el.textContent, 10),
            );
            if (
              shares.length !== 3 ||
              displayed !== shares.reduce((sum, v) => sum + v, 0)
            )
              throw Error("Payout animation lost money during selection");
            const nextX = pill.getBoundingClientRect().left;
            if (
              !pill.isConnected ||
              tabs.querySelectorAll(".current-example").length !== 1 ||
              Math.abs(
                ink.getBoundingClientRect().left -
                  buttons[0].getBoundingClientRect().left,
              ) > 1 ||
              (performance.now() - start > 60 && (nextX - x) * direction < -1)
            ) {
              throw Error(
                "Selection indicator reversed or lost label alignment",
              );
            }
            x = nextX;
            if (
              card.querySelectorAll(".principal").length !== 1 ||
              Math.abs(card.getBoundingClientRect().height - height) > 1 ||
              Math.abs(tabs.getBoundingClientRect().top - top) > 1 ||
              Math.abs(window.scrollY - scroll) > 1
            ) {
              throw Error(
                "Payout example moved or duplicated during selection",
              );
            }
          } while (performance.now() - start < (index === 1 ? 500 : 100));
          if (
            index === 1 &&
            parseInt(card.querySelector(".principal").textContent, 10) !== 130
          )
            throw Error("Presale animation missed its final amount");
          if (index === 1 && Math.abs(x - target) > 1)
            throw Error("Indicator missed its destination");
        }
      });
      await click(/Try Presale example/);
      await p.getByText("130 XLM", { exact: true }).first().waitFor();
      await click(/Home/);
      await click(/^Flights$/);
      await click(/Try Flight refunds example/);
      await snap("bulk");
      await click(/Review 3/);
      await snap("check");
      await click(/Simulate funding 420/);
      await snap("book");
      await click(/Open claim page/);
      await p.getByLabel("Source").fill("Airline");
      await p.getByLabel("Reference").fill("AX-104");
      await click(/Check eligibility/);
      await p.getByText(/No eligible match/).waitFor();
      await p.getByLabel("Reference").fill("AX-101");
      await click(/Check eligibility/);
      await snap("eligible");
      await click(/Claim 120/);
      await snap("receiptNew");
      await click(/Done/);
      const id = await p.evaluate(
        () => JSON.parse(localStorage.getItem("recall.events.v1"))[0].id,
      );
      await p.goto("http://127.0.0.1:3472/?claim=" + id);
      await p.getByLabel("Source").fill("airline");
      await p.getByLabel("Reference").fill("AX-101");
      await click(/Check eligibility/);
      await p.getByText("Claim receipt").waitFor();
      await click(/Done/);
      await click(/1 of 3 claimed/);
      await p.getByText("300 XLM", { exact: true }).first().waitFor();
      await click(/Home/);
      await p.getByRole("button", { name: /Create a payout/ }).focus();
      await p.keyboard.press("Enter");
      await p.getByRole("button", { name: "Local sandbox" }).click();
      await p.getByLabel("Payout name").fill("Rebate 2026");
      await p.getByLabel("Purpose").selectOption("Other");
      const csv =
        "seller_id,order_id,recipient_address,amount_xlm,status\nTeam,X-1,ID1,0.0000001,ok\nTeam,X-2,ID2,8,ok";
      await p.getByLabel("Recipient list").fill(csv.replace("X-2", "X-1"));
      await p.getByText(/repeats an order/).waitFor();
      await p.locator("input[type=file]").setInputFiles({
        name: "list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csv),
      });
      await p.getByLabel("Who qualifies?").selectOption("ok");
      await click(/Review 2/);
      await click(/Simulate funding 8.0000001/);
      await snap("custom");
      if (errors.length) throw Error(errors.join());
      console.log(width, "passed");
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
