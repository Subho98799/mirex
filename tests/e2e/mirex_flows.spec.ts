import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(__dirname, "..", "..");
const PYTHON = process.platform === "win32" ? path.join(ROOT, ".venv", "Scripts", "python.exe") : path.join(ROOT, ".venv", "bin", "python");
const MEDIATOR_PASSWORD = "Mediator#12345";
const ADMIN_PASSWORD = "Admin#12345";

const consoleErrors = new WeakMap<Page, string[]>();

function resetDatabase() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL must be set for E2E. Run via `npm run e2e` (infra/dev/run_e2e.py) or export DATABASE_URL.");
  }
  execFileSync(PYTHON, [path.join(ROOT, "infra", "seed", "seed_demo.py"), "--reset", "--no-migrate"], {
    cwd: ROOT,
    env: process.env,
    stdio: "pipe",
    timeout: 90_000,
  });
}

// --- Tiny valid PNG generator (no external image deps) -----------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function makePng(rgb: [number, number, number] = [34, 211, 238], w = 64, h = 64): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * stride + 1 + x * 3;
      raw[o] = rgb[0];
      raw[o + 1] = rgb[1];
      raw[o + 2] = rgb[2];
    }
  }
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", zlib.deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}

function isoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// --- Page helpers -------------------------------------------------------------
async function buyerLogin(page: Page, email: string, name?: string) {
  await page.goto("/login");
  await expect(page.getByTestId("login-email")).toBeVisible();
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-send-email-otp").click();
  await expect(page.getByTestId("dev-otp")).toBeVisible();
  const otp = ((await page.getByTestId("dev-otp").textContent()) || "").trim();
  expect(otp).toMatch(/^\d{6}$/);
  await page.getByTestId("login-email-otp").fill(otp);
  await page.getByTestId("login-email-name").fill(name || "E2E Buyer");
  await page.getByTestId("login-verify-email").click();
  await page.waitForURL(/\/deals(\?.*)?$/);
}

async function staffLogin(page: Page, kind: "mediator" | "admin", email: string, password: string, home: RegExp) {
  await page.goto("/login");
  await page.getByTestId(`login-tab-${kind}`).click();
  await page.getByTestId(`${kind}-email`).fill(email);
  await page.getByTestId(`${kind}-password`).fill(password);
  await page.getByTestId(`${kind}-submit`).click();
  await page.waitForURL(home);
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL(/\/login/);
}

async function uploadProofViaChooser(page: Page, buttonTestId: string, rgb: [number, number, number]) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId(buttonTestId).click()]);
  await chooser.setFiles({ name: "proof.png", mimeType: "image/png", buffer: makePng(rgb) });
}

function unbilledCounter(page: Page) {
  return page.locator('[data-testid="unbilled-counter"]:visible, [data-testid="unbilled-counter-mobile"]:visible').first();
}

async function expectNoHorizontalOverflow(page: Page) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(sw, `page overflows horizontally (${sw}px > ${iw}px)`).toBeLessThanOrEqual(iw + 1);
}

async function expectNoConsoleErrors(page: Page) {
  const errs = consoleErrors.get(page) || [];
  expect(errs, `Console/page errors:\n${errs.join("\n")}`).toEqual([]);
}

test.beforeEach(async ({ page, context }) => {
  resetDatabase();
  const errs: string[] = [];
  consoleErrors.set(page, errs);
  page.on("console", (msg) => {
    if (msg.type() === "error") errs.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errs.push(`pageerror: ${err.message}`));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
});

test("full lifecycle: OTP login → invite join → slot → proofs → paid → unbilled → sheet sync → CSV exports", async ({ page }) => {
  const buyerPhone = "+919812345678";
  const buyerEmail = "e2e.buyer@example.test";

  // 1. Buyer Email OTP login + invite join
  await buyerLogin(page, buyerEmail, "E2E Buyer");
  await expect(page.getByText("No campaigns available yet")).toBeVisible();
  await page.goto("/join/ARCLIGHT25");
  await expect(page.getByRole("heading", { name: "Arclight Media" })).toBeVisible();
  await page.getByTestId("join-submit").click();
  await page.waitForURL(/\/deals/);
  await expect(page.getByTestId("deal-row").first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // 2. Request slot
  const dealRow = page.getByTestId("deal-row").filter({ hasText: "Amazon Home Essentials" });
  await expect(dealRow).toBeVisible();
  await dealRow.getByTestId("request-slot-button").click();
  await page.getByTestId("slot-reviewer").fill("E2E Buyer");
  await page.getByTestId("slot-note").fill("E2E lifecycle slot");
  await page.getByTestId("slot-submit").click();
  await expect(page.getByTestId("slot-requested-open-order")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await logout(page);

  // 3. Mediator approves slot
  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await page.goto("/mediator/campaigns");
  const slotRow = page.locator("tr").filter({ hasText: "E2E Buyer" }).first();
  await expect(slotRow).toBeVisible();
  await slotRow.getByTestId("slot-approve-button").click();
  await expect(page.getByText(/Slot approved\./)).toBeVisible();
  await logout(page);

  // 4. Buyer submits order details
  await buyerLogin(page, buyerEmail);
  await page.goto("/orders");
  await page.locator("tbody tr").filter({ hasText: "Amazon Home Essentials" }).first().click();
  await page.waitForURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.getByTestId("submit-order-form")).toBeVisible();
  await page.getByTestId("submit-marketplace-id").fill("AMZ-E2E-1");
  await page.getByTestId("submit-paid-amount").fill("1999");
  await page.getByTestId("submit-ordered-at").fill(isoDate(-1));
  await page.getByTestId("submit-upi").fill("e2e@okaxis");
  await page.getByTestId("submit-whatsapp").fill(buyerPhone);
  await page.getByTestId("submit-reviewer").fill("E2E Buyer");
  await page.getByTestId("submit-order-screenshot").setInputFiles({
    name: "order.png",
    mimeType: "image/png",
    buffer: makePng([80, 90, 200]),
  });
  await page.getByTestId("submit-order-button").click();
  await expect(page.getByTestId("order-status")).toContainText("Order submitted", { timeout: 30_000 });

  // 4b. Review/rating stays locked until the buyer marks the order delivered.
  await expect(page.getByTestId("upload-proof-review")).toHaveCount(0);
  await expect(page.getByTestId("mark-delivered-form")).toBeVisible();
  await page.getByTestId("mark-delivered-button").click();
  await expect(page.getByTestId("upload-proof-review")).toBeVisible({ timeout: 25_000 });

  // 5. Review/rating proof upload -> REVIEW_SUBMITTED
  await uploadProofViaChooser(page, "upload-proof-review", [10, 120, 200]);
  await expect(page.getByTestId("order-status")).toContainText("Review submitted", { timeout: 25_000 });
  await expect(page.getByText(/Uploaded review proof/)).toBeVisible();
  await logout(page);

  // 6. Mediator approves review proof
  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await page.goto("/mediator/queue");
  await page.getByTestId("queue-item").filter({ hasText: "AMZ-E2E-1" }).click();
  await expect(page.getByRole("heading", { name: "AMZ-E2E-1" })).toBeVisible();
  await page.getByTestId("proof-card-review").getByTestId("proof-approve-button").click();
  await expect(page.getByText(/Proof approved\./)).toBeVisible();
  await page.getByTestId("queue-tab-all").click();
  await expect(page.getByTestId("queue-item").filter({ hasText: "AMZ-E2E-1" })).toContainText("Return window");
  await logout(page);

  // 7. Buyer uploads final no-return proof -> FINAL_PROOF_SUBMITTED
  await buyerLogin(page, buyerEmail);
  await page.goto("/orders");
  await page.locator("tbody tr").filter({ hasText: "AMZ-E2E-1" }).first().click();
  await page.waitForURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.getByTestId("order-status")).toContainText("Return window");
  await uploadProofViaChooser(page, "upload-proof-final_no_return", [30, 160, 120]);
  await expect(page.getByTestId("order-status")).toContainText("Final proof submitted", { timeout: 25_000 });
  await logout(page);

  // 8. Mediator approves final proof -> SELLER_APPROVED -> mark PAID
  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await page.goto("/mediator/queue");
  await page.getByTestId("queue-item").filter({ hasText: "AMZ-E2E-1" }).click();
  await page.getByTestId("proof-card-final_no_return").getByTestId("proof-approve-button").click();
  await expect(page.getByText(/Proof approved\./)).toBeVisible();
  await expect(page.getByTestId("mark-paid-button")).toBeVisible();
  await page.getByTestId("mark-paid-button").click();
  await page.getByTestId("mark-paid-ref").fill("UTR-E2E-1");
  await page.getByTestId("mark-paid-submit").click();
  await page.getByTestId("queue-tab-all").click();
  await expect(page.getByTestId("queue-item").filter({ hasText: "AMZ-E2E-1" })).toContainText("Paid", { timeout: 20_000 });
  await expect(unbilledCounter(page)).toHaveText("3", { timeout: 20_000 });

  // 9. Sheet-to-portal dry-run + apply (seeded pending import: 2 matched, 6 conflicts)
  await page.goto("/mediator/import");
  const historyRow = page.locator("tr").filter({ hasText: "seller_payout_pending.csv" }).first();
  await expect(historyRow).toBeVisible();
  await historyRow.getByTestId("import-history-load").click();
  await expect(page.getByTestId("formula-warning")).toBeVisible();
  await expect(page.locator('table[aria-label="Import diff preview"] tbody tr')).toHaveCount(8);
  await page.getByTestId("import-apply-button").click();
  await expect(page.getByTestId("import-apply-success")).toContainText("Applied 2 rows");
  await expect(page.getByTestId("import-apply-success")).toContainText("AMZ-1002");
  await expect(page.getByTestId("import-apply-success")).toContainText("FLK-2003");
  await expect(unbilledCounter(page)).toHaveText("5", { timeout: 20_000 });
  await expectNoHorizontalOverflow(page);

  // 10. Seller CSV export
  await page.goto("/mediator/exports");
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  const [sellerDownload] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-download").click()]);
  expect(sellerDownload.suggestedFilename()).toBe("mirex-seller-export.csv");
  const sellerCsv = fs.readFileSync((await sellerDownload.path())!, "utf8");
  expect(sellerCsv).toContain("AMZ-E2E-1");
  expect(sellerCsv).toContain("AMZ-1002");
  expect(sellerCsv).toContain("FLK-2003");
  expect(sellerCsv).not.toContain("MYN-5002");
  await logout(page);

  // 11. Buyer order history metrics + buyer CSV export (own orders only)
  await buyerLogin(page, buyerEmail);
  await page.goto("/orders");
  await expect(page.getByTestId("metric-total-paid")).toContainText("₹1,999");
  await expect(page.getByTestId("metric-received")).toContainText("₹1,500");
  await expectNoHorizontalOverflow(page);
  const [buyerDownload] = await Promise.all([page.waitForEvent("download"), page.getByTestId("buyer-export-csv").click()]);
  expect(buyerDownload.suggestedFilename()).toBe("mirex-buyer-orders.csv");
  const buyerCsv = fs.readFileSync((await buyerDownload.path())!, "utf8");
  expect(buyerCsv).toContain("AMZ-E2E-1");
  expect(buyerCsv).not.toContain("AMZ-1001");

  await expectNoConsoleErrors(page);
});

test("appeal flow + admin soft/hard lock → unlock with audit trail", async ({ page }) => {
  // 1. Buyer opens appeal on seeded REVIEW_SUBMITTED order AMZ-1006 + uploads appeal proof
  await buyerLogin(page, "aarav@example.test");
  await page.goto("/orders");
  await page.locator("tbody tr").filter({ hasText: "AMZ-1006" }).first().click();
  await page.waitForURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.getByTestId("order-status")).toContainText("Review submitted");
  await page.getByTestId("open-appeal-button").click();
  await page.getByTestId("appeal-reason").fill("My review proof was rejected without a clear reason.");
  await page.getByTestId("appeal-submit").click();
  await expect(page.getByTestId("order-status")).toContainText("Appeal open");
  await uploadProofViaChooser(page, "appeal-proof-upload", [200, 60, 60]);
  await expect(page.getByText(/Uploaded appeal proof/)).toBeVisible({ timeout: 25_000 });
  await logout(page);

  // 2. Mediator resolves appeal in buyer's favour -> SELLER_APPROVED -> mark PAID
  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await page.goto("/mediator/queue");
  await page.getByTestId("queue-item").filter({ hasText: "AMZ-1006" }).click();
  await page.getByLabel("Resolution note").fill("Approved after manual review of the appeal proof.");
  await page.getByTestId("appeal-resolve-button").click();
  await expect(page.getByTestId("queue-item").filter({ hasText: "AMZ-1006" })).toContainText("Seller approved", { timeout: 20_000 });
  await page.getByTestId("mark-paid-button").click();
  await page.getByTestId("mark-paid-ref").fill("UTR-E2E-APPEAL");
  await page.getByTestId("mark-paid-submit").click();
  await page.getByTestId("queue-tab-all").click();
  await expect(page.getByTestId("queue-item").filter({ hasText: "AMZ-1006" })).toContainText("Paid", { timeout: 20_000 });
  await expect(unbilledCounter(page)).toHaveText("3", { timeout: 20_000 });
  await logout(page);

  // 3. Admin soft-locks Arclight; mediator write/export controls are blocked
  await staffLogin(page, "admin", "admin@mirex.test", ADMIN_PASSWORD, /\/admin$/);
  await page.goto("/admin/mediators");
  await page.getByTestId("lock-soft_locked-arclight").click();
  await expect(page.getByText(/lock state set to soft locked/)).toBeVisible();
  await logout(page);

  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await expect(page.getByTestId("lock-banner")).toContainText("Soft-locked");
  await page.goto("/mediator/campaigns");
  await expect(page.getByTestId("new-campaign-button")).toBeDisabled();
  await page.goto("/mediator/exports");
  await expect(page.getByTestId("export-download")).toBeDisabled();
  await logout(page);

  // 4. Admin hard-locks; mediator import/write controls are blocked
  await staffLogin(page, "admin", "admin@mirex.test", ADMIN_PASSWORD, /\/admin$/);
  await page.goto("/admin/mediators");
  await page.getByTestId("lock-hard_locked-arclight").click();
  await expect(page.getByText(/lock state set to hard locked/)).toBeVisible();
  await logout(page);

  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await expect(page.getByTestId("lock-banner")).toContainText("Hard-locked");
  await page.goto("/mediator/import");
  await expect(page.getByTestId("import-dry-run-button")).toBeDisabled();
  await logout(page);

  // 5. Admin unlocks; mediator writes work again (create a campaign)
  await staffLogin(page, "admin", "admin@mirex.test", ADMIN_PASSWORD, /\/admin$/);
  await page.goto("/admin/mediators");
  await page.getByTestId("lock-none-arclight").click();
  await expect(page.getByText(/lock state set to none/)).toBeVisible();
  await logout(page);

  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);
  await expect(page.getByTestId("lock-banner")).toHaveCount(0);
  await page.goto("/mediator/campaigns");
  await expect(page.locator("tr").filter({ hasText: "Amazon Home Essentials" }).first()).toBeVisible();
  await expect(page.getByTestId("new-campaign-button")).toBeEnabled();
  await page.getByTestId("new-campaign-button").click();
  await page.getByTestId("campaign-title").fill("E2E Unlocked Campaign");
  await page.getByTestId("campaign-submit").click();
  await expect(page.locator("tr").filter({ hasText: "E2E Unlocked Campaign" }).first()).toBeVisible({ timeout: 20_000 });
  await logout(page);

  // 6. Admin audit log records every lock transition
  await staffLogin(page, "admin", "admin@mirex.test", ADMIN_PASSWORD, /\/admin$/);
  await page.goto("/admin/alerts");
  await page.getByTestId("audit-filter-action").fill("LOCK_STATE_CHANGED");
  await page.getByTestId("audit-filter-apply").click();
  const auditRows = page.locator('table[aria-label="Audit logs"] tbody tr');
  await expect(auditRows.first()).toBeVisible();
  await expect.poll(async () => auditRows.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
  await expect(page.locator('table[aria-label="Audit logs"]')).toContainText("LOCK_STATE_CHANGED");

  await expectNoConsoleErrors(page);
});

test("follow-ups wa.me queue, import wizard, queue verification, and billing breakdown", async ({ page }) => {
  await staffLogin(page, "mediator", "owner@arclight.test", MEDIATOR_PASSWORD, /\/mediator$/);

  // Follow-ups
  await page.goto("/mediator/followups");
  const followupTable = page.locator('table[aria-label="Follow-up queue"]');
  await expect(followupTable).toContainText("AMZ-1002");
  await expect(followupTable).toContainText("NYK-3005");
  await expectNoHorizontalOverflow(page);
  await page.getByTestId("followup-bucket-missing_upi").click();
  await expect(followupTable).toContainText("NYK-3005");
  await expect(followupTable).not.toContainText("AMZ-1002");
  const waLink = page.getByTestId("wa-link").first();
  await expect(waLink).toHaveAttribute("href", /^https:\/\/wa\.me\/919800000002\?text=/);
  await page.getByTestId("copy-message-button").first().click();
  await expect(page.getByTestId("copy-message-button").first()).toContainText("Copied");

  // Import wizard: seeded pending import
  await page.goto("/mediator/import");
  const historyRow = page.locator("tr").filter({ hasText: "seller_payout_pending.csv" }).first();
  await historyRow.getByTestId("import-history-load").click();
  await expect(page.getByTestId("formula-warning")).toBeVisible();
  await expect(page.locator('table[aria-label="Import diff preview"] tbody tr')).toHaveCount(8);
  await page.getByTestId("import-apply-button").click();
  await expect(page.getByTestId("import-apply-success")).toContainText("Applied 2 rows");

  // Verification queue: pending review proof preview + approve
  await page.goto("/mediator/queue");
  await page.getByTestId("queue-item").filter({ hasText: "AMZ-1006" }).click();
  const queueReviewCard = page.getByTestId("proof-card-review");
  await expect(queueReviewCard.getByAltText("Review proof")).toBeVisible();
  await queueReviewCard.getByTestId("proof-approve-button").click();
  await expect(page.getByText(/Proof approved\./)).toBeVisible();
  await page.getByTestId("queue-tab-all").click();
  await expect(page.getByTestId("queue-item").filter({ hasText: "AMZ-1006" })).toContainText("Return window");

  // Billing breakdown reflects live unbilled counter (2 seeded + 2 sheet-applied)
  await page.goto("/mediator/billing");
  await expect(page.getByTestId("billing-unbilled")).toContainText("4");
  await expect(page.getByTestId("billing-estimate")).toContainText("₹16");
  const unbilledTable = page.locator('table[aria-label="Unbilled completed deals"]');
  await expect(unbilledTable).toContainText("AMZ-1002");
  await expect(unbilledTable).toContainText("FLK-2003");

  await expectNoConsoleErrors(page);
});

test("admin invoice generator, anonymized alerts, buyer tenant isolation, anti-slop visual contract", async ({ page }) => {
  // Admin overview + invoice generation + mark paid
  await staffLogin(page, "admin", "admin@mirex.test", ADMIN_PASSWORD, /\/admin$/);
  await expect(page.getByTestId("overview-unbilled")).toContainText("3");
  await page.goto("/admin/billing");
  await page.getByTestId("invoice-mediator").selectOption({ label: "Arclight Media (2 unbilled)" });
  await page.getByTestId("invoice-period-start").fill(isoDate(-30));
  await page.getByTestId("invoice-period-end").fill(isoDate(0));
  await page.getByTestId("invoice-generate").click();
  await expect(page.getByText(/Invoice generated: 2 deals/)).toBeVisible();
  await expect(page.getByText(/₹8\b/).first()).toBeVisible();
  await page.getByTestId("mark-invoice-paid-button").first().click();
  await page.getByTestId("mark-invoice-ref").fill("INV-E2E-001");
  await page.getByTestId("mark-invoice-submit").click();
  await expect(page.locator('table[aria-label="Billing periods"]')).toContainText("Settled");
  await expectNoHorizontalOverflow(page);

  // Anonymized alerts + audit viewer
  await page.goto("/admin/alerts");
  const alertsTable = page.locator('table[aria-label="Collision alerts"]');
  await expect(alertsTable).toContainText("Order ID collision");
  await expect(alertsTable).toContainText("Proof hash collision");
  const alertsText = (await alertsTable.innerText()) || "";
  for (const forbidden of ["Arclight", "Northstar", "AMZ-1002", "MYN-5002", "+9198"]) {
    expect(alertsText).not.toContain(forbidden);
  }
  await page.locator('table[aria-label="Audit logs"] tbody tr').first().click();
  await expect(page.getByRole("dialog", { name: "Audit entry" })).toBeVisible();
  await expect(page.getByText("Before", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await logout(page);

  // Buyer tenant isolation: Northstar-only buyer never sees Arclight campaigns
  await buyerLogin(page, "rohan@example.test");
  await expect(page.getByTestId("deal-row").filter({ hasText: "Amazon Kitchen" })).toBeVisible();
  await expect(page.getByTestId("deal-row").filter({ hasText: "Amazon Home Essentials" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  // Visual contract: warm paper canvas, no glassmorphism blur, no oversized bento radius blocks
  const styles = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll("body *"));
    const blurred = els.filter((el) => {
      const cs = getComputedStyle(el);
      return cs.backdropFilter && cs.backdropFilter !== "none";
    }).length;
    const bento = els.filter((el) => {
      const cs = getComputedStyle(el);
      const radius = parseFloat(cs.borderRadius || "0");
      return radius >= 24 && (el as HTMLElement).clientWidth > 120 && (el as HTMLElement).clientHeight > 80;
    }).length;
    return { bg: getComputedStyle(document.body).backgroundColor, blurred, bento };
  });
  expect(styles.bg).toBe("rgb(255, 251, 240)");
  expect(styles.blurred).toBe(0);
  expect(styles.bento).toBe(0);

  await expectNoConsoleErrors(page);
});

test("₹0 auth launch: Google OAuth primary button, Email OTP fallback, dormant SMS hidden", async ({ page }) => {
  await page.goto("/login");
  const googleBtn = page.getByTestId("google-login-button");
  await expect(googleBtn).toBeVisible();
  await expect(googleBtn).toContainText("Continue with Google");
  await expect(page.getByTestId("login-email")).toBeVisible();
  // AUTH_ENABLE_SMS_OTP=false: phone/SMS UI is not rendered at all.
  await expect(page.getByTestId("login-phone")).toHaveCount(0);
  await expect(page.getByTestId("otp-method-toggle")).toHaveCount(0);
  await expect(page.getByTestId("google-dev-note")).toBeVisible();

  await googleBtn.click();
  await page.waitForURL(/\/deals/);
  await expect(page.getByText("No campaigns available yet")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Google-created buyer can still join via invite and browse campaigns.
  await page.goto("/join/ARCLIGHT25");
  await page.getByTestId("join-submit").click();
  await page.waitForURL(/\/deals/);
  await expect(page.getByTestId("deal-row").first()).toBeVisible();
  await expectNoConsoleErrors(page);
});
