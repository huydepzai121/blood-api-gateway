// The task logs: filters, tabs, columns, results, copying and the card about a person. The lists are stand-ins.
// Usage: node tools/tasks-flow.cjs http://127.0.0.1:3200 root password
const { chromium } = require("playwright");
const [base, name, password] = process.argv.slice(2);
let bad = 0;
const check = (ok, what) => { console.log(ok ? "ok  " : "BAD ", what); if (!ok) bad++; };
const until = async (what, test) => { for (let i = 0; i < 40; i++) { if (await test()) return check(true, what); await new Promise((r) => setTimeout(r, 100)); } check(false, what); };

(async () => {
  const browser = await chromium.launch();
  for (const phone of [false, true]) {
    const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, locale: "en-US", permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const asked = [];
    const drawing = (i, more) => ({ id: i, code: 1, action: "IMAGINE", mj_id: `17${i}`, prompt: "a cat", prompt_en: "a cat", submit_time: 1798500000000, finish_time: 1798500042000, image_url: base + "/missing.png", status: "SUCCESS", progress: "100%", fail_reason: "", channel_id: 1, ...more });
    const task = (i, more) => ({ id: i, task_id: `task_${i}`, platform: "55", user_id: 1, username: name, group: "default", channel_id: 1, quota: 500000, action: "text_to_video", status: "SUCCESS", fail_reason: "", submit_time: 1798500000, start_time: 1798500001, finish_time: 1798500030, progress: "100%", properties: {}, admin_info: { request_id: "r1", request_path: "/v1/videos", task_plugin: { key: "sora", name: "Sora", version: "1" } }, ...more });
    const page_of = (items) => ({ json: { success: true, message: "", data: { page: 1, page_size: 100, total: items.length, items } } });
    await context.route(/\/api\/mj/, (r) => { asked.push(r.request().url()); return r.fulfill(page_of([drawing(1), drawing(2, { status: "FAILURE", fail_reason: "too dark", image_url: "" })])); });
    await context.route(/\/api\/task(\/self|\/)?\?/, (r) => { asked.push(r.request().url()); return r.fulfill(page_of([task(1), task(2, { status: "QUEUED", finish_time: 0, progress: "" }), task(3, { platform: "suno", admin_info: undefined })])); });
    let tries = 0;
    await context.route(/\/api\/task\/task_1\/artifacts/, (r) => (++tries === 1 ? r.fulfill({ status: 500, json: { success: false, message: "down" } }) : r.fulfill({ json: { success: true, data: { task_id: "task_1", artifacts: [{ key: "video", type: "video", content_url: base + "/missing.mp4" }] } } })));
    await context.route(/\/api\/task\/task_3\/artifacts/, (r) => r.fulfill({ json: { success: true, data: { task_id: "task_3", artifacts: [], legacy_audio_clips: [{ audio_url: base + "/a.mp3", title: "Rain", metadata: { duration: 61.4, tags: "calm" } }] } } }));
    let loads = 0;
    await context.route(/missing\./, (r) => { loads++; return r.abort(); });
    const seen = (text) => page.getByText(text, { exact: true }).first().isVisible();
    const last = () => new URL(asked[asked.length - 1]).searchParams;

    await page.goto(base + "/sign-in");
    await page.fill("input[name=username]", name);
    await page.fill("input[name=password]", password);
    const agree = page.getByRole("checkbox");
    if (await agree.count()) await agree.first().click();
    await page.locator("button[type=submit]").click();
    await page.waitForURL((u) => !u.pathname.includes("sign-in"));
    await page.goto(base + "/usage-logs/task");
    await until("tasks are listed", () => seen("task_1"));
    check(last().get("start_timestamp").length === 10, "tasks are asked for in seconds");

    await page.getByRole("tab", { name: "Drawing Logs" }).click();
    await until("the tab opens the pictures", () => seen("171"));
    check(page.url().endsWith("/usage-logs/drawing"), "the address follows the tab");
    check(last().get("start_timestamp").length === 13, "pictures are asked for in milliseconds");

    if (phone) await page.getByRole("button", { name: "Filter" }).click();
    await page.getByLabel("Task ID").fill("1 7");
    await page.getByLabel("Channel ID").fill("9");
    await page.keyboard.press("Enter");
    await until("the filters are sent", async () => last().get("mj_id") === "1 7" && last().get("channel_id") === "9");
    if (phone) await page.getByRole("button", { name: "Filter" }).click();
    await page.getByRole("button", { name: "Reset" }).click();
    await until("Reset drops them", async () => !last().get("mj_id") && !last().get("channel_id"));
    await page.getByRole("tab", { name: "Only Mine" }).click();
    await until("Only Mine asks for one's own", async () => asked[asked.length - 1].includes("/api/mj/self?"));
    check(!(await seen("Submit Result")) && !(await page.getByText("Submitted", { exact: true }).count()), "and hides what is for administrators");
    await page.getByRole("tab", { name: "All" }).click();

    await until("a picture can be opened", async () => (await page.getByTitle("Click to view image").count()) === 1);
    await page.getByTitle("Click to view image").click();
    await until("a missing picture says so", () => seen("Failed to load image"));
    await page.keyboard.press("Escape");
    await page.getByTitle("Click to view full error message").click();
    await until("the reason of a failure opens", () => seen("Fail Reason Details"));
    await page.getByRole("dialog").getByTitle("Copy to clipboard").click();
    await until("and is copied", async () => (await page.evaluate(() => navigator.clipboard.readText())) === "too dark" && (await seen("Copied to clipboard")));
    await page.keyboard.press("Escape");

    await page.getByRole("tab", { name: "Task Logs" }).click();
    await until("back to the tasks", () => seen("task_1"));
    await page.getByTitle("Click to copy: task_1").click();
    await until("a click copies the task's name", async () => (await page.evaluate(() => navigator.clipboard.readText())) === "task_1");
    await page.getByRole("button", { name: "Artifacts" }).first().click();
    await until("results that fail to load say so", () => seen("Failed to load artifacts"));
    await page.getByRole("button", { name: "Retry" }).click();
    await until("Retry asks again, and the broken video says so", () => seen("Media preview failed. Please try again."));
    const before = loads;
    await page.getByRole("button", { name: "Retry" }).click();
    await until("Retry loads the video again", async () => loads > before && (await seen("Media preview failed. Please try again.")));
    await page.keyboard.press("Escape");
    await page.getByText("Click to preview audio").click();
    await until("a song shows its title and length", async () => (await seen("Rain")) && (await seen("1:01")) && (await seen("calm")));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "View details" }).first().click();
    await until("the details of a task open", async () => (await seen("Admin Only")) && (await seen("r1")) && (await seen("$1")));
    await page.keyboard.press("Escape");
    await page.locator("main").getByRole("button").filter({ hasText: new RegExp(`^R?${name}$`) }).first().click();
    await until("a name opens the card about the person", async () => (await seen("User Information")) && (await seen("Request Count")) && (await seen("Balance")));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Progress" }).click();
    await until("a column can be hidden", async () => (await page.getByText("100%", { exact: true }).count()) === 0);
    await page.reload();
    await until("and stays hidden", async () => (await seen("task_1")) && (await page.getByText("100%", { exact: true }).count()) === 0);
    await context.close();
  }
  await browser.close();
  console.log(bad ? `${bad} failed` : "all good");
  process.exit(bad ? 1 : 0);
})().catch((error) => { console.log("BAD ", error.message); process.exit(1); });
