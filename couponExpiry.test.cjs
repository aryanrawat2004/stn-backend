const { test } = require("node:test");
const assert = require("node:assert/strict");
const db = require("./dist/db");
const { validateCouponForOrder } = require("./dist/routes/coupons");

test("checkout stops accepting a coupon at its exact expiry", async (t) => {
  const expires_at = "2026-09-30T19:16:00+05:30";
  const coupon = { code: "TEST", active: true, discount_type: "percent", discount_value: 10, expires_at };
  const original = db.supabase;
  t.after(() => { db.supabase = original; });
  db.supabase = {
    from() { return this; }, select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: coupon }; },
  };
  const clock = t.mock.method(Date, "now", () => Date.parse(expires_at) - 1);
  const check = () => validateCouponForOrder("TEST", "pro-plus", 10000);
  assert.equal((await check()).valid, true);
  clock.mock.mockImplementation(() => Date.parse(expires_at));
  assert.equal((await check()).error, "Coupon has expired");
});
