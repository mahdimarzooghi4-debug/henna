import assert from "node:assert/strict";
import test from "node:test";
import { combineEnrollmentName, splitEnrollmentName, combineEnrollmentPlace, splitEnrollmentPlace, loadVerifiedSellerContact } from "../apps/web-marketplace/lib/seller-enrollment-contact.ts";

test("existing draft text retains required name and place without new API fields", () => {
  assert.equal(combineEnrollmentName("علی", "محمدی"), "علی محمدی");
  assert.deepEqual(splitEnrollmentName("علی محمدی"), { givenName: "علی", familyName: "محمدی" });
  assert.deepEqual(splitEnrollmentName("مسئول پنجره دوم"), { givenName: "مسئول", familyName: "پنجره دوم" });
  const place = combineEnrollmentPlace("تهران", "شهر نمونه");
  assert.equal(place, "شهر نمونه، تهران");
  assert.deepEqual(splitEnrollmentPlace(place), { province: "تهران", cityName: "شهر نمونه" });
  assert.deepEqual(splitEnrollmentPlace("شهر قدیمی"), { province: "", cityName: "شهر قدیمی" });
});
test("verified contact is authenticated, uncached and fails closed", async () => {
  assert.deepEqual(await loadVerifiedSellerContact(async (url, init) => {
    assert.equal(url, "/api/seller/registration/verified-contact");
    assert.equal(init.cache, "no-store");
    return Response.json({ phone: "09000000000" });
  }), { status: "verified", phone: "09000000000" });
  for (const response of [Response.json({ phone: "1234" }), Response.json({}, { status: 503 })])
    assert.deepEqual(await loadVerifiedSellerContact(async () => response), { status: "unavailable" });
  assert.deepEqual(await loadVerifiedSellerContact(async () => Response.json({}, { status: 401 })),
    { status: "signedOut" });
});
