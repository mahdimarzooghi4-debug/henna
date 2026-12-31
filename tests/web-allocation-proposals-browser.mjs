// Real Next UI; fixtures intercept browser requests only and never seed a database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
const base = "http://127.0.0.1:3022";
const id = "b8b52eee-b4c3-4ae5-a72a-8a78dd1561c0";
const firstPartyId = "b8b52eee-b4c3-4ae5-a72a-8a78dd1561c2";
let web, browser, logs = "", mode = "normal", decision = null, postedReason = "";
let firstTraining = null, trainingAttempts = 0;
let firstRetention = null, retentionAttempts = 0, retentionEvent = null;
const retentionDigest = "a".repeat(64);
const trainingLabelIds = Array.from({ length: 40 }, (_, i) =>
  `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
try {
  web = spawn("npm", ["run", "start", "--workspace", "@hana/web-marketplace", "--", "--port", "3022"],
    { detached: true, env: { ...process.env, HANA_API_BASE_URL: "", NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  web.stdout.on("data", d => { logs += d; }); web.stderr.on("data", d => { logs += d; });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base + "/admin/allocation-proposals", { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, logs);
  assert.equal((await fetch(base + "/api/admin/allocation-proposals")).status, 401);
  assert.equal((await fetch(base + `/api/admin/allocation-proposals/${id}/review`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://untrusted.test" },
    body: JSON.stringify({ decision: "APPROVED", reason: "test" }) })).status, 403);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.log("Page error:", e.message); });
  mkdirSync("artifacts/henna-workforce",{recursive:true});
  const membership="ba000001-0000-4000-8000-000000000001",creditProgram="bc000001-0000-4000-8000-000000000001";
  await page.route("**/api/admin/workforce/capabilities",route=>route.fulfill(json({accountId:id,admin:true,support:true,operations:true,finance:true,displayName:"مدیر نمونه حنا",jobTitle:"مدیر کل حنا"})));
  const sponsorContract="bc000001-0000-4000-8000-000000000009",sponsorReservation="bc000001-0000-4000-8000-000000000010",sponsorDigest="3".repeat(64);let sponsorReady=false,sponsorCommits=0;
  await page.route("**/api/admin/finance/sponsored-bnpl-contracts",route=>route.fulfill(json({providerAvailable:sponsorReady,items:sponsorReady?[{contractId:sponsorContract,providerName:"ارائه‌دهنده آزمایشی",version:"v1",available:true}]:[]})));
  await page.route("**/api/admin/credit/**",route=>{
   const u=new URL(route.request().url()),kind=u.pathname.split("/").at(-1);assert.equal(route.request().headers()["x-hana-expected-actor"],id);
   if(kind==="overview")return route.fulfill(json({assessmentCount:10,trainingEligibleCount:4,trainingRunCount:1,active:false}));
   if(kind==="programs")return route.fulfill(json({page:1,pageSize:20,items:[{programId:creditProgram,name:"طرح معیشتی نمونه",organizationName:"سازمان نمونه",fundingOrigin:"HANA",programKind:"SUPPORTIVE",allocationMode:"HANA_MODEL",unallocatedRial:5000000,fundedRial:5000000,expiresAtUtc:"2027-01-30T00:00:00Z",state:"PREVIEW"}]}));
   if(kind==="candidates")return route.fulfill(json({page:1,pageSize:20,items:[{membershipId:membership,householdKey:id,householdReference:id.slice(0,8).toUpperCase(),organizationName:"سازمان نمونه",state:"DOCUMENTED_RESEARCH",assessmentId:firstPartyId,assessedAtUtc:"2026-10-04T12:00:00Z",monthlyReady:sponsorReady}]}));
   if(kind==="preview"){assert.equal(u.searchParams.get("programId"),creditProgram);assert.equal(u.searchParams.get("memberships"),membership);assert.equal(u.searchParams.get("poolRial"),"10000");return route.fulfill(json({programId:creditProgram,poolRial:10000,allocatedRial:10000,unallocatedRial:0,formulaVersion:"baseline",active:false,items:[{membershipId:membership,householdReference:id.slice(0,8).toUpperCase(),organizationName:"سازمان نمونه",assessmentId:firstPartyId,amountRial:10000,state:"RESEARCH_ONLY"}]}));}
   if(kind==="sponsored-preview"||kind==="sponsored-commit"){const body=route.request().postDataJSON();assert.equal(body.programId,creditProgram);assert.equal(body.contractId,sponsorContract);assert.equal(body.poolRial,10000);assert.deepEqual(body.membershipIds,[membership]);assert.ok(sponsorReady);if(kind==="sponsored-preview")return route.fulfill(json({programId:creditProgram,poolRial:10000,allocatedRial:10000,unallocatedRial:0,formulaVersion:"baseline",items:[{membershipId:membership,amountRial:10000}],mode:"SPONSORED_BNPL",contractId:sponsorContract,contractVersion:"v1",digest:sponsorDigest}));assert.equal(body.digest,sponsorDigest);sponsorCommits++;return route.fulfill(json({reservedRial:10000,items:[{reservationId:sponsorReservation,MembershipId:membership,MaximumRial:10000}],providerOfferSubmitted:false}));}
   if(kind==="comparison-sets")return route.fulfill(json({page:1,pageSize:20,items:[]}));
   return route.fulfill(json({},404));
  });

  await page.route(/\/api\/admin\/allocation-proposals(?:\/|\?|$)/, async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    assert.equal(request.headers().authorization, undefined);
    if(path.endsWith("/research/training-mode"))return route.fulfill(json({mode:"MANUAL",version:0,scheduledReady:false,engine:"XGBOOST",active:false}));
    if (path.includes("/research/runs")) {
      const run = { id, status: "PROPOSED", datasetVersion: "ui-dataset", modelVersion: "ui-model", proposalId: id, recordedAtUtc: "2026-10-04T00:00:00Z" };
      if (path.endsWith(id)) return route.fulfill(json({ ...run, active: false, cutoffUtc: "2026-10-03T00:00:00Z", poolRial:1000, sourceInstructionReference:"ui-source",rubricVersion:"ui-rubric",trainingCount:30,validationCount:10,learningMetrics:{BaselineValidationMse:.01,CandidateValidationMse:.001} }));
      return route.fulfill(json({ active:false,items:[run] }));
    }
    if (path.includes("/research/")) {
      if (path.endsWith("/retention/preview")) {
        const cutoffUtc = new URL(request.url()).searchParams.get("cutoffUtc");
        assert.equal(new Date(cutoffUtc).toISOString(), cutoffUtc);
        return route.fulfill(json({
          scope: "ATTRIBUTED_RESEARCH",
          cutoffUtc,
          totalEligibleSnapshotCount: 7,
          selectedSnapshotCount: 5,
          selectedOutcomeCount: 2,
          truncated: true,
          previewDigest: retentionDigest,
          active: false,
        }));
      }
      if (path.endsWith("/retention/events")) {
        return route.fulfill(json({
          items: retentionEvent ? [retentionEvent] : [],
          page: 1,
          active: false,
        }));
      }
      if (path.endsWith("/retention/purge")) {
        retentionAttempts++;
        const current = {
          key: request.headers()["idempotency-key"],
          body: request.postData(),
        };
        assert.match(current.key,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        const body = request.postDataJSON();
        assert.equal(body.previewDigest, retentionDigest);
        assert.equal(body.reason, "حذف پژوهشی مصوب در تست مرورگر");
        assert.equal(new Date(body.cutoffUtc).toISOString(), body.cutoffUtc);
        if (retentionAttempts === 1) {
          firstRetention = current;
          return route.fulfill(json({ message: "unknown retention outcome" }, 503));
        }
        assert.deepEqual(current, firstRetention,
          "retention retry after reload must retain exact key and body");
        retentionEvent = {
          id: current.key,
          actorAccountId: id,
          scope: "ATTRIBUTED_RESEARCH",
          cutoffUtc: body.cutoffUtc,
          deletedSnapshotCount: 5,
          deletedOutcomeCount: 2,
          reason: body.reason,
          recordedAtUtc: "2026-10-06T12:00:00.000Z",
        };
        return route.fulfill(json({
          eventId: current.key,
          deletedSnapshotCount: 5,
          deletedOutcomeCount: 2,
          previewDigest: retentionDigest,
          active: false,
        }));
      }
      if (path.endsWith("/assessments") && request.method() === "POST") {
        const input = request.postDataJSON();
        assert.equal(input.householdKey, id); assert.equal(input.organizationMembershipId,membership);assert.equal(input.allocatedRial,1000);assert.equal(input.scores.health, 3);
        assert.equal(input.evidenceReference, "approved-document-ui");
        return route.fulfill(json({ id: input.snapshotId, active: false }, 201));
      }
      if (path.endsWith("/assessments")) return route.fulfill(json({ active: false, items: [
        { id, datasetVersion: "ui-dataset", sourceInstructionReference: "ui-source", evidenceReference: "approved-document-ui", assessedAtUtc:"2026-10-04T00:00:00Z",
          health: 3, hardship: 0, age: 0, size: 0, care: 0, education: 0, trainingEligible: false },
        { id: firstPartyId, datasetVersion: "henna-first-party-v1", sourceInstructionReference: "ui-source",
          evidenceReference: null, assessedAtUtc:"2026-10-04T00:00:00Z", health: 2, hardship: 1, age: 0, size: 1, care: 0, education: 1, trainingEligible: true }
      ] }));
      if (path.endsWith("/outcomes")) return route.fulfill(json({active:false,page:1,items:[]}));
      if (path.endsWith("/labels") && request.method() === "POST") {
        assert.equal(request.postDataJSON().snapshotId, firstPartyId);
        assert.equal(request.postDataJSON().needScore, .8);
        return route.fulfill(json({ id, active: false }));
      }
      if (path.endsWith("/labels")) return route.fulfill(json({
        active: false,
        items: trainingLabelIds.map((labelId, i) => ({
          id: labelId, snapshotId: id, needScore: .8,
          partition: i < 30 ? 1 : 2,
        })),
      }));
      if (path.endsWith("/train")) {
        trainingAttempts++;
        const current = {
          key: request.headers()["idempotency-key"],
          body: request.postData(),
        };
        const submitted=request.postDataJSON();assert.equal(new Date(submitted.cutoffUtc).toISOString(),submitted.cutoffUtc);
        assert.deepEqual(submitted, {labelIds:trainingLabelIds,poolRial:1000,cutoffUtc:submitted.cutoffUtc});
        assert.match(current.key,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        if (trainingAttempts === 1) {
          firstTraining = current;
          return route.fulfill(json({ message: "unknown outcome" }, 503));
        }
        assert.deepEqual(current, firstTraining,
          "allocation training retry after reload must retain exact key and body");
        return route.fulfill(json({
          id: current.key,
          proposalId: id,
          status: "PROPOSED",
          active: false,
        }));
      }
    }
    if (mode === "forbidden") return route.fulfill(json({ message: "این صفحه فقط برای مدیر مجاز است." }, 403));
    if (mode === "empty") return route.fulfill(json({ items: [], active: false }));
    if (path.endsWith("/review")) {
      const input = request.postDataJSON(); decision = input.decision; postedReason = input.reason;
      return route.fulfill(json({ id, status: decision, active: false }));
    }
    if (path.endsWith(id)) return route.fulfill(json({ id, active: false, candidateVersion: "candidate-ui-test", rationale: "گزارش آزمایشی",
      status: decision ?? "PENDING_REVIEW", review: decision ? { decision, reason: postedReason } : null,
      weights: { Health: .3, Hardship: .25, Age: .18, Size: .12, Care: .1, Education: .05 },
      learningMetrics: { TrainingCount: 36, ValidationCount: 12, BaselineValidationMse: .001, CandidateValidationMse: .0001 },
      simulation: { Rows: [{ HouseholdKey: id, BaselineAmountRial: 100, ProposedAmountRial: 110 }] } }));
    return route.fulfill(json({ active: false, items: [{ id, candidateVersion: "candidate-ui-test", baselineVersion: "baseline", modelVersion: "model", createdAtUtc: "2026-10-04T00:00:00Z", decision }] }));
  });
  // AI workspace must expose only real existing routes, preserve research
  // boundaries and remain usable on narrow mobile screens.
  await page.goto(base + "/admin/allocation-ai");
  await page.getByRole("heading", { name: "وضعیت موتور تخصیص" }).waitFor();
  await page.getByText("یادگیری آزمایشی · تصمیم خودکار غیرفعال",{exact:true}).waitFor();await page.getByText("۱۰",{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/admin-ai-overview-desktop.png",fullPage:true});
  assert.equal(await page.getByRole("heading",{name:"قرارداد هفت‌شاخصی v1.1"}).count(),0);
  assert.match(await page.locator("main").innerText(), /برنده‌ای خودکار انتخاب نمی‌شود/);
  for (const destination of [
    "/admin/allocation-assessments",
    "/admin/allocation-credit",
    "/admin/allocation-outcomes",
    "/admin/allocation-training",
    "/admin/allocation-model-comparison",
    "/admin/allocation-training-runs",
    "/admin/allocation-shadow-benchmarks",
    "/admin/allocation-proposals",
    "/admin/allocation-retention",
  ]) {
    assert.equal(await page.locator(`main a[href="${destination}"]`).count() >= 1, true,
      `AI workspace should link to existing route ${destination}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true, "AI workspace must not overflow on mobile");
  await page.getByRole("link", { name: "آموزش و مدل‌ها",exact:true }).click();
  await page.getByRole("heading", { name: "آموزش آزمایشی تخصیص — شش‌شاخصی" }).waitFor();
  await page.getByRole("link", { name: "بازگشت به فضای کاری هوش حنا" }).click();
  await page.getByRole("heading", { name: "وضعیت موتور تخصیص" }).waitFor();
  await page.setViewportSize({ width: 1280, height: 900 });


  await page.goto(base + "/admin/allocation-proposals");
  await page.getByRole("button", { name: /candidate-ui-test/ }).click();
  try { await page.getByRole("heading", { name: "ضرایب پیشنهادی" }).waitFor(); }
  catch (error) { console.log("Review page state:", await page.locator("main").innerText()); throw error; }
  assert.equal(await page.getByRole("button", { name: "تأیید پیشنهاد", exact: true }).isEnabled(), false);
  await page.getByLabel("دلیل تصمیم").fill("بررسی گزارش و تأیید آزمایشی");
  await page.screenshot({path:"artifacts/henna-workforce/admin-ai-proposals-desktop.png",fullPage:true});
  await page.getByRole("button", { name: "تأیید پیشنهاد", exact: true }).click();
  await page.getByText("دلیل تصمیم ثبت‌شده:", { exact: false }).waitFor();
  assert.equal(decision, "APPROVED"); assert.ok(postedReason.includes("بررسی"));
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  mode = "forbidden"; await page.reload();
  await page.getByRole("alert").filter({ hasText: "این صفحه فقط برای مدیر مجاز است." }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "ضرایب پیشنهادی" }).count(), 0);
  mode = "empty"; await page.reload(); await page.getByText("هنوز پیشنهادی ثبت نشده است.").waitFor();
  mode = "normal";
  await page.goto(base + "/admin/allocation-assessments");
  await page.getByLabel("خانوار از پرونده سازمانی").selectOption(membership);
  await page.getByLabel("نسخه مجموعه ارزیابی").fill("ui-dataset");
  await page.getByLabel("مرجع دستور تأمین مالی").fill("ui-source");
  await page.getByLabel("مرجع سند ارزیابی").fill("approved-document-ui");
  await page.getByLabel("تاریخ و ساعت ارزیابی").fill("2026-10-01T10:00");
  await page.getByLabel("ضریب جغرافیایی مصوب").fill("1.1");
  await page.getByLabel("مبلغ تخصیص ثبت‌شده به تومان").fill("100");
  for (const name of ["سلامت و درمان", "فشار معیشتی", "سن و وابستگی", "اندازه خانوار", "مراقبت و حمایت", "تحصیلات"]) await page.getByLabel(name, { exact: true }).selectOption(name === "سلامت و درمان" ? "3" : "0");
  await page.getByRole("checkbox").check();
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/admin-ai-evidence-desktop.png",fullPage:true});
  await page.getByRole("button", { name: "ثبت ارزیابی مستند", exact: true }).click();
  await page.getByText("ارزیابی پژوهشی ثبت شد؛ این رکورد برای آموزش هوش حنا مجاز نیست.").waitFor();
  assert.equal(await page.getByLabel("خانوار از پرونده سازمانی").isDisabled(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto(base + "/admin/allocation-training");
  await page.getByRole("heading",{name:"مدل یادگیری حنا: XGBoost"}).waitFor();
  await page.getByLabel("نسخه معیار ارزیابی").fill("reviewed-rubric-v1");
  const assessmentSelect = page.getByLabel("ارزیابی خانوار");
  await assessmentSelect.selectOption(firstPartyId);
  assert.equal(await assessmentSelect.locator(`option[value="${id}"]`).isDisabled(), true);
  await page.getByLabel("امتیاز نیاز از صفر تا یک").fill("0.8");
  await page.getByRole("button", { name: "ثبت امتیاز", exact: true }).click();
  await page.getByText("امتیاز ثبت شد و قابل بازنویسی نیست.").waitFor();
  await page.getByRole("button", { name: "انتخاب همه موارد نمایش‌داده‌شده" }).click();
  await page.getByLabel("مبلغ شبیه‌سازی به تومان").fill("100");
  await page.screenshot({path:"artifacts/henna-workforce/admin-ai-training-desktop.png",fullPage:true});
  await page.getByRole("button", { name: "شروع آموزش آزمایشی" }).click();
  await page.getByText("نتیجه اجرای آموزش قطعی نیست.", {
    exact: false,
  }).waitFor();
  assert.equal(trainingAttempts, 1);

  await page.reload();
  await page.getByRole("heading", { name: "آموزش آزمایشی تخصیص — شش‌شاخصی" }).waitFor();
  await page.getByRole("button", {
    name: "تکرار امن اجرای آموزش قبلی",
  }).waitFor();
  assert.equal(await page.getByRole("button", {
    name: "ثبت امتیاز",
  }).isDisabled(), true);
  await page.getByRole("button", {
    name: "تکرار امن اجرای آموزش قبلی",
  }).click();
  await page.getByText("آموزش انجام شد؛ پیشنهاد برای بررسی انسانی ثبت شد.").waitFor();
  assert.equal(trainingAttempts, 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal((await fetch(base + "/api/admin/allocation-proposals/research/assessments")).status, 401);
  assert.equal((await fetch(base + "/api/admin/allocation-proposals/research/train", { method: "POST", headers: { Origin: "https://untrusted.test" } })).status, 403);
  await page.goto(base + "/admin/allocation-training-runs");
  await page.getByRole("button", { name: /پیشنهاد ثبت‌شده/ }).click();
  await page.getByText("معیار: ui-rubric").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole("link", { name:"بررسی پیشنهاد این اجرا" }).click();
  await page.getByRole("heading", { name:"ضرایب پیشنهادی" }).waitFor();
  assert.equal((await fetch(base + "/api/admin/allocation-proposals/research/runs")).status,401);

  const retentionPreviewUrl =
    base + "/api/admin/allocation-proposals/research/retention/preview" +
    "?cutoffUtc=2026-10-01T10%3A00%3A00.000Z";
  assert.equal((await fetch(retentionPreviewUrl)).status, 401);
  assert.equal((await fetch(
    base + "/api/admin/allocation-proposals/research/retention/purge",
    {
      method: "POST",
      headers: {
        Origin: "https://untrusted.test",
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        cutoffUtc: "2026-10-01T10:00:00.000Z",
        previewDigest: retentionDigest,
        reason: "test",
      }),
    },
  )).status, 403);

  await page.goto(base + "/admin/allocation-retention");
  await page.getByRole("heading", {
    name: "نگهداری داده پژوهشی",
  }).waitFor();
  await page.getByLabel("بازه پایان نگهداری").fill("2026-10-01T10:00");
  await page.getByRole("button", { name: "پیش‌نمایش رکوردهای واجد شرایط" }).click();
  await page.getByText("شناسه پیش‌نمایش:", { exact: false }).waitFor();
  await page.getByText("بیش از ۵۰۰۰ ارزیابی واجد شرایط است.", {
    exact: false,
  }).waitFor();
  await page.getByLabel("دلیل مصوب حذف").fill(
    "حذف پژوهشی مصوب در تست مرورگر",
  );
  await page.getByRole("checkbox").check();
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/admin-ai-retention-desktop.png",fullPage:true});
  await page.getByRole("button", {
    name: "حذف داده پژوهشی و ثبت سابقه",
  }).click();
  await page.getByText("نتیجه حذف پژوهشی قطعی نیست.", {
    exact: false,
  }).waitFor();
  assert.equal(retentionAttempts, 1);

  await page.reload();
  await page.getByRole("button", {
    name: "تکرار امن همان حذف قبلی",
  }).waitFor();
  assert.equal(await page.getByLabel("بازه پایان نگهداری").isDisabled(), true);
  await page.getByRole("button", {
    name: "تکرار امن همان حذف قبلی",
  }).click();
  await page.getByText("حذف پژوهشی انجام و ثبت شد:", {
    exact: false,
  }).waitFor();
  assert.equal(retentionAttempts, 2);
  await page.getByText("حذف پژوهشی مصوب در تست مرورگر").waitFor();
  assert.equal(await page.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth,
  ), true);

  await page.setViewportSize({width:1440,height:1000});await page.goto(base+"/admin/allocation-credit");await page.getByText("طرح معیشتی نمونه",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-ai-credit-programs-desktop.png",fullPage:true});await page.getByRole("button",{name:"بررسی",exact:true}).click();await page.getByLabel("بودجه مورد تخصیص (تومان)").fill("۱۰۰۰");await page.getByRole("checkbox").check();await page.getByRole("button",{name:"پیش‌نمایش محاسبه تخصیص"}).click();await page.getByText("مبلغی تخصیص نیافت.",{exact:false}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-ai-credit-preview-desktop.png",fullPage:true});
  await page.getByText("مسیر اعتبار اقساطی تا تأیید قرارداد و اتصال ارائه‌دهنده در دسترس نیست.").waitFor();assert.equal(await page.getByLabel("مسیر تخصیص").locator('option[value="SPONSORED_BNPL"]').evaluate(option=>option.disabled),true);
  sponsorReady=true;await page.goto(base+"/admin/allocation-credit");await page.getByRole("button",{name:"بررسی",exact:true}).click();await page.getByText("در مسیر اقساطی، فقط اصل اعتبار رزرو می‌شود؛ تعهد پس از خرید معتبر ثبت می‌شود.").waitFor();
  await page.getByLabel("مسیر تخصیص").selectOption("SPONSORED_BNPL");await page.getByLabel("ارائه‌دهنده اعتبار اقساطی").selectOption(sponsorContract);await page.getByLabel("بودجه مورد تخصیص (تومان)").fill("۱۰۰۰");await page.getByRole("checkbox").check();
  await page.getByRole("button",{name:"پیش‌نمایش محاسبه تخصیص"}).click();await page.getByText("نتیجه محاسبه، ارائه‌دهنده و رزرو اصل اعتبار را تأیید می‌کنم.").waitFor();
  await page.screenshot({path:"artifacts/henna-workforce/admin-ai-sponsored-credit-preview-desktop.png",fullPage:true});await page.getByLabel("نتیجه محاسبه، ارائه‌دهنده و رزرو اصل اعتبار را تأیید می‌کنم.").check();
  await page.getByRole("button",{name:"ثبت رزرو اعتبار حمایتی اقساطی"}).click();await page.getByText("رزرو اعتبار حمایتی اقساطی ثبت شد؛ ارسال به ارائه‌دهنده هنوز تأیید نشده است.").waitFor();assert.equal(sponsorCommits,1);
  await page.goto(base+"/admin/allocation-outcomes");await page.getByRole("heading",{name:"ثبت مشاهده نتیجه حمایت"}).waitFor();const startBox=await page.locator("#outcome-start").boundingBox(),endBox=await page.locator("#outcome-end").boundingBox();assert.ok(startBox&&endBox&&Math.abs(startBox.y-endBox.y)<3,"desktop date controls aligned");assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:"artifacts/henna-workforce/admin-ai-outcomes-desktop.png",fullPage:true});
  await page.goto(base+"/admin/allocation-model-comparison");await page.getByRole("heading",{name:"مقایسه مدل‌های تخصیص"}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-ai-comparison-desktop.png",fullPage:true});
  assert.deepEqual(errors, []);
  console.log("Allocation admin UI: proposal review, training durable retry and retention preview/reload-safe purge passed");
} finally {
  if (browser) await browser.close();
  if (web?.pid) { try { process.kill(-web.pid, "SIGTERM"); } catch {} }
}
