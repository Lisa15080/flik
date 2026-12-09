const { chromium } = require("playwright"),
  assert = require("node:assert");
(async () => {
  const b = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-gpu"],
  });
  try {
    const c = await b.newContext({
      viewport: { width: 1366, height: 850 },
      locale: "ru-RU",
    });
    const p = await c.newPage(),
      errors = [];
    p.setDefaultTimeout(15000);
    p.on("pageerror", (e) => {
      errors.push(e);
      console.log("ERR", e);
    });
    p.on("console", (e) => {
      if (e.type() === "error") console.log(e.text());
    });
    const click = async (selector) => p.locator(selector).first().click(),
      fill = (s, v) => p.locator(s).first().fill(v),
      shot = async (name) => {
        await p.waitForTimeout(300);
        await p.screenshot({
          timeout: 30000,
          path: "/tmp/rich-" + name + ".png",
        });
      };
    const email = "qa" + Date.now() + "@example.com";
    await p.goto(process.env.RICH_TEST_URL || "http://127.0.0.1:8788");
    await p.waitForSelector("#pw");
    await shot("login");
    await click("[data-v=register]");
    await fill("[name=first]", "Иван");
    await fill("[name=last]", "Фролов");
    await click(".accountKind label:last-child");
    await p.selectOption("[name=role]", "chief");
    await fill("[name=agency]", "Квартал");
    await fill("[name=phone]", "+79991234567");
    await fill("#pw", "Testing123456");
    await shot("register");
    await click("form button.fill");
    await p.waitForSelector("[name=code]");
    await fill(
      "[name=code]",
      (await p.locator(".hint").innerText()).match(/\d{6}/)[0],
    );
    await click("form button.fill");
    await p.waitForSelector("#cards");
    await shot("empty");
    await click("nav [data-v=tasks]");
    await click("[data-a=newTask]");
    await fill("[name=title]", "Личная задача");
    await click("dialog .fill");
    await p.locator(".taskbox").check();
    await p.waitForSelector(".done .taskbox");
    await p.locator(".done .taskbox").uncheck();
    await p.waitForSelector(".task:not(.done)");
    await click("nav [data-v=mine]");
    await click(".title .primary");
    await p.selectOption('[data-f="main:0:type"]', "Коммерческая");
    await p.selectOption('[data-f="main:0:commercial"]', "Склад");
    await p.selectOption('[data-f="main:0:type"]', "Квартира");
    await p.selectOption('[data-f="main:0:rooms"]', "Студия");
    await fill('[data-f="main:0:ceiling"]', "2,75");
    await fill('[data-f="address:0:street"]', "Большая Морская");
    await fill('[data-f="address:0:house"]', "14");
    await click("#g-area summary");
    await fill('[data-f="area:0:area"]', "63.4");
    await p.locator('[data-f="area:0:area"]').press("ArrowUp");
    assert.equal(
      await p.locator('[data-f="area:0:area"]').inputValue(),
      "63,5",
    );
    await shot("edit");
    await click('aside [data-v="1"]');
    await p.locator("#g-rooms summary").click();
    await click("[data-a=addrow][data-v=rooms]");
    await fill('[data-f="rooms:0:name"]', "Кухня");
    await click('[data-a=attach][data-v="photos:0:"]');
    await p.locator("#files").setInputFiles("static/interior.jpg");
    await p.waitForSelector('.gallery img[src^="/api"]');
    await click('aside [data-v="2"]');
    await click("[data-a=addrow][data-v=owners]");
    await fill('[data-f="owners:0:name"]', "Первый собственник");
    await click("[data-a=addrow][data-v=owners]");
    await fill('[data-f="owners:1:name"]', "Второй собственник");
    await click('aside [data-v="3"]');
    await fill('[data-f="price:0:price"]', "13950000");
    await click("[data-v=draft][data-a=save]");
    await p.waitForSelector(".card");
    await p.reload();
    await click(".card a");
    await p.waitForSelector('[data-f="price:0:price"]');
    await fill('[data-f="price:0:price"]',"13250000");
    await click("[data-a=save][data-v=save]");
    await p.waitForSelector(".summary");
    await click('[data-a=detail][data-v="2"]');
    await p.waitForSelector(".chart circle");
    await shot("chart");
    await click('[data-a=detail][data-v="0"]');
    await click("[data-a=mark]");
    await p.locator("#picker").click({ position: { x: 120, y: 105 } });
    await click("[data-a=pinSave]");
    await p.waitForSelector("#objectMap .pin");
    await click("nav [data-v=mine]");
    await click("[data-a=view][data-v=map]");
    await p.waitForSelector("#portfolioMap .leaflet-tile-loaded");
    await shot("map");
    await p.locator("#portfolioMap .pin").click();
    await p.waitForSelector(".summary");
    await shot("detail");
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("mobile");
    const fits = async () =>
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    await fits();
    await click("[data-a=remind]");
    assert.equal(await p.locator("[name=interval]").count(), 0);
    await shot("reminder");
    await click("dialog .fill");
    await p.waitForSelector(".task");
    await fits();
    await click("[data-a=meeting]");
    await fill("[name=content]", "Проверка встречи");
    await click("dialog .fill");
    await p.waitForSelector(".timeline");
    await click("[data-a=pdf]");
    await click("dialog .fill");
    await p.waitForSelector("a[download]");
    await click("dialog [data-a=close]");
    await click("[data-a=share]");
    await click("dialog .fill");
    await p.waitForSelector("[name=url]");
    await click("[data-a=close]");
    await click("nav [data-v=mine]");
    await click("[data-a=view][data-v=grid]");
    await p.waitForSelector(".card");
    await shot("list");
    await fits();
    await click("nav [data-v=new]");
    await p.waitForSelector("#g-address");
    await fits();
    await p.evaluate(() => navigator.serviceWorker.ready);
    await c.setOffline(true);
    await fill('[data-f="address:0:street"]', "Офлайн");
    await click('aside [data-v="1"]');
    await click('[data-a=attach][data-v="photos:0:"]');
    await p.locator("#files").setInputFiles("static/interior.jpg");
    await p.waitForSelector('.gallery img[src^="blob"]');
    await p.waitForTimeout(500);
    await p.reload();
    await p.waitForSelector('.gallery img[src^="blob"]');
    await click('aside [data-v="0"]');
    await p.waitForSelector("#g-address");
    assert.equal(
      await p.locator('[data-f="address:0:street"]').inputValue(),
      "Офлайн",
    );
    await c.setOffline(false);
    await p.waitForTimeout(1800);
    await click("[data-a=back]");
    await click("[data-a=tab][data-v=draft]");
    await p.locator(".card").filter({ hasText: "Офлайн" }).first().waitFor();
    await p
      .locator(".card")
      .filter({ hasText: "Офлайн" })
      .locator('img[src^="/api"]')
      .waitFor();
    await click("nav [data-v=profile]");
    await click("[data-a=invite]");
    await click("dialog .fill");
    await p.waitForSelector("[name=inviteCode]");
    await click("dialog [data-a=close]");
    await p.selectOption("[name=theme]", "dark");
    await click("form .fill");
    await shot("profile");
    await fits();
    assert.equal(errors.length, 0);
    console.log("Browser OK");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
