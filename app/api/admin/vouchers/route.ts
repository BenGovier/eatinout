// app/api/admin/vouchers/route.ts
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { randomBytes } from "crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { verifyAdminToken } from "@/lib/auth-admin";
import { resolveStripeCouponCheckoutName } from "@/lib/stripe-coupon-display-name";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

// Supabase row -> same shape the Mongoose voucher had (so the code below stays unchanged)
function toLegacyVoucher(r: any) {
  if (!r) return r;
  const iso = (v: any) => (v ? new Date(v).toISOString() : v);
  const expiryDate = iso(r.expiry_date);
  return {
    _id: r.id,
    code: r.code,
    discountType: r.discount_type,
    discountValue: r.discount_value,
    maxUses: r.max_uses,
    currentUses: r.current_uses,
    expiryDate,
    validityDays: r.validity_days,
    isActive: r.is_active,
    description: r.description,
    stripeCouponId: r.stripe_coupon_id,
    stripeCouponName: r.stripe_coupon_name,
    stripePromotionCodeId: r.stripe_promotion_code_id,
    duration: r.duration,
    durationInMonths: r.duration_in_months,
    calculatedPercentOff: r.calculated_percent_off,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    // virtual: expiryDate if set, otherwise createdAt + validityDays days, otherwise null
    resolvedExpiry: expiryDate
      ? expiryDate
      : r.validity_days
        ? new Date(new Date(r.created_at).getTime() + r.validity_days * 24 * 60 * 60 * 1000).toISOString()
        : null,
  };
}

type ValidatedCouponDuration =
  | { ok: true; duration: "once" | "repeating" | "forever"; durationInMonths?: number }
  | { ok: false; message: string };

function validateCouponDuration(data: {
  duration?: unknown;
  durationInMonths?: unknown;
}): ValidatedCouponDuration {
  const d = data.duration;
  if (d !== "once" && d !== "repeating" && d !== "forever") {
    return {
      ok: false,
      message: 'duration is required and must be "once", "repeating", or "forever"',
    };
  }
  if (d === "repeating") {
    const n = Number(data.durationInMonths);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
      return {
        ok: false,
        message: "durationInMonths is required for repeating duration (positive whole number)",
      };
    }
    return { ok: true, duration: d, durationInMonths: n };
  }
  return { ok: true, duration: d };
}

type ValidatedDuration = Extract<ValidatedCouponDuration, { ok: true }>;

/** Persist only schema fields; sanitizes 0/invalid validityDays so Mongoose min validators don’t drop saves. */
function buildVoucherFieldsFromAdminPayload(
  data: Record<string, unknown>,
  durationCheck: ValidatedDuration,
  opts: {
    code: string;
    stripeCouponId: string;
    stripePromotionCodeId: string;
    calculatedPercentOff: number;
    currentUses: number;
    stripeCouponName?: string | null;
  },
) {
  const rawValidity = data.validityDays;
  const vd =
    rawValidity != null && rawValidity !== ""
      ? Number(rawValidity)
      : NaN;
  const validityDays =
    Number.isFinite(vd) && vd >= 1 ? Math.floor(vd) : null;

  const expiryRaw = data.expiryDate;
  const expiryParsed =
    expiryRaw != null && String(expiryRaw).trim()
      ? new Date(String(expiryRaw))
      : null;
  const expiryDate =
    expiryParsed && !isNaN(expiryParsed.getTime()) ? expiryParsed : null;

  return {
    code: opts.code,
    discountType: data.discountType as "percentage" | "fixed",
    discountValue: Number(data.discountValue),
    maxUses: Math.max(1, Number(data.maxUses) || 1),
    currentUses: opts.currentUses,
    expiryDate,
    validityDays,
    isActive: data.isActive !== false,
    description: String(data.description ?? ""),
    stripeCouponId: opts.stripeCouponId,
    stripePromotionCodeId: opts.stripePromotionCodeId,
    stripeCouponName: opts.stripeCouponName ?? null,
    calculatedPercentOff: opts.calculatedPercentOff,
    duration: durationCheck.duration,
    durationInMonths:
      durationCheck.duration === "repeating"
        ? durationCheck.durationInMonths!
        : null,
  };
}

// fields above -> Supabase column names
function toVoucherRow(f: ReturnType<typeof buildVoucherFieldsFromAdminPayload>) {
  return {
    code: f.code,
    discount_type: f.discountType,
    discount_value: f.discountValue,
    max_uses: f.maxUses,
    current_uses: f.currentUses,
    expiry_date: f.expiryDate ? f.expiryDate.toISOString() : null,
    validity_days: f.validityDays,
    is_active: f.isActive,
    description: f.description,
    stripe_coupon_id: f.stripeCouponId,
    stripe_promotion_code_id: f.stripePromotionCodeId,
    stripe_coupon_name: f.stripeCouponName,
    calculated_percent_off: f.calculatedPercentOff,
    duration: f.duration,
    duration_in_months: f.durationInMonths,
  };
}

// GET: Fetch all vouchers
export async function GET(req: Request) {
  try {
    const adminCheck = await verifyAdminToken(req);
    if (!adminCheck.success) {
      return NextResponse.json(
        { message: adminCheck.message },
        { status: 401 }
      );
    }

    // Get pagination params from query
    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const skip = (page - 1) * limit;
    const searchQuery = searchParams.get('search') || '';

    // Build search filter
    const applySearchFilter = (q: any) => {
      if (!searchQuery.trim()) return q;
      const like = `%${searchQuery.replace(/[\\%_]/g, "\\$&")}%`.replace(/[\\"]/g, "\\$&");
      return q.or(`code.ilike."${like}",description.ilike."${like}"`);
    };

    // Get total count with search filter
    const { count: totalVouchersCount, error: countError } = await applySearchFilter(
      supabaseAdmin.from("vouchers").select("id", { count: "exact", head: true })
    );
    if (countError) throw new Error(countError.message);
    const totalVouchers = totalVouchersCount || 0;

    // Get paginated vouchers with search filter
    const { data: voucherRows, error: voucherError } = await applySearchFilter(
      supabaseAdmin.from("vouchers").select("*")
    )
      .order("created_at", { ascending: false })
      .range(skip, skip + limit - 1);
    if (voucherError) throw new Error(voucherError.message);
    const vouchers = (voucherRows || []).map(toLegacyVoucher); // Include resolvedExpiry virtual + all schema paths

    // Fetch Stripe promo codes (all of them for now, can optimize later)
    const stripePromoCodes = await stripe.promotionCodes.list({ limit: 100 });

    // Optimize: Batch fetch all coupon data that needs to be retrieved
    const couponIdsToFetch: string[] = [];
    stripePromoCodes.data.forEach(promo => {
      if (typeof promo.coupon === "string") {
        couponIdsToFetch.push(promo.coupon);
      }
    });

    // Fetch all coupons in parallel
    const couponDataArray = await Promise.all(
      couponIdsToFetch.map(couponId => stripe.coupons.retrieve(couponId))
    );

    // Create a map of fetched coupons
    const fetchedCouponsMap = new Map<string, any>();
    couponDataArray.forEach(coupon => {
      fetchedCouponsMap.set(coupon.id, coupon);
    });

    // Build a lookup table for Stripe promo codes by ID
    const promoCodeMap = new Map<string, any>();

    for (const promo of stripePromoCodes.data) {
      let couponData = promo.coupon;
      if (typeof promo.coupon === "string") {
        couponData = fetchedCouponsMap.get(promo.coupon) || promo.coupon;
      }

      promoCodeMap.set(promo.id, {
        id: promo.id,
        code: promo.code,
        active: promo.active,
        created: promo.created,
        max_redemptions: promo.max_redemptions,
        times_redeemed: promo.times_redeemed,
        expires_at: promo.expires_at,
        coupon: {
          id: couponData.id,
          amount_off: couponData.amount_off,
          percent_off: couponData.percent_off,
          duration: couponData.duration,
          duration_in_months: couponData.duration_in_months,
          valid: couponData.valid,
        },
      });
    }

    // Merge Stripe redemption count + coupon duration when DB predates those fields
    const enrichedVouchers = vouchers.map((voucher: any) => {
      const matchedPromo = voucher.stripePromotionCodeId
        ? promoCodeMap.get(voucher.stripePromotionCodeId)
        : null;

      const coupon = matchedPromo?.coupon;
      const stripeDur = coupon?.duration as string | undefined;
      const stripeMonths = coupon?.duration_in_months as number | undefined | null;

      return {
        ...voucher, // Already plain object due to .lean()
        currentUses: matchedPromo
          ? matchedPromo.times_redeemed
          : voucher.currentUses,
        duration: voucher.duration ?? stripeDur ?? "once",
        durationInMonths:
          voucher.durationInMonths ??
          (stripeDur === "repeating" && stripeMonths != null
            ? stripeMonths
            : null),
      };
    });

    return NextResponse.json({
      success: true,
      vouchers: enrichedVouchers,
      pagination: {
        page,
        limit,
        total: totalVouchers,
        totalPages: Math.ceil(totalVouchers / limit),
        hasMore: skip + vouchers.length < totalVouchers,
      },
      stripePromotionCodes: Array.from(promoCodeMap.values()),
    });
  } catch (error: any) {
    console.error("Error fetching vouchers or Stripe data:", error);
    return NextResponse.json(
      { success: false, message: error.message || "Failed to fetch data" },
      { status: 500 }
    );
  }
}

// POST: Create a new voucher
// POST: Create a new voucher
export async function POST(req: Request) {
  try {
    const adminCheck = await verifyAdminToken(req);
    if (!adminCheck.success) {
      return NextResponse.json({ message: adminCheck.message }, { status: 401 });
    }

    const data = await req.json();

    // Check DB first
    const { data: existingVoucher, error: existingError } = await supabaseAdmin
      .from("vouchers")
      .select("id")
      .eq("code", data.code.toUpperCase())
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existingVoucher) {
      return NextResponse.json(
        { success: false, message: "Voucher code already exists in database" },
        { status: 400 }
      );
    }

    // ✅ Check Stripe for existing promotion code
    const existingPromotion = await stripe.promotionCodes.list({
      code: data.code.toUpperCase(),
      limit: 1,
    });
    if (existingPromotion.data.length > 0) {
      const existingPromo = existingPromotion.data[0];
      const status = existingPromo.active ? "active" : "inactive";
      return NextResponse.json(
        { 
          success: false, 
          message: `Voucher code already exists in Stripe (${status}). Please use a different code.` 
        },
        { status: 400 }
      );
    }

    const basePrice = 4.99;
    let percentOff = 0;
    if (data.discountType === "percentage") {
      percentOff = Number(data.discountValue);
    } else if (data.discountType === "fixed") {
      percentOff = Number(((data.discountValue / basePrice) * 100).toFixed(2));
    }
    percentOff = Math.min(percentOff, 100);

    const durationCheck = validateCouponDuration({
      duration: data.duration,
      durationInMonths: data.durationInMonths,
    });
    if (!durationCheck.ok) {
      return NextResponse.json(
        { success: false, message: durationCheck.message },
        { status: 400 },
      );
    }

    const validatedDuration = durationCheck as ValidatedDuration;

    // Resolve expiry
    let expiresAtUnix: number | undefined;
    if (data.validityDays) {
      const resolvedDate = new Date(Date.now() + data.validityDays * 24 * 60 * 60 * 1000);
      expiresAtUnix = Math.floor(resolvedDate.getTime() / 1000);
    } else if (data.expiryDate) {
      expiresAtUnix = Math.floor(new Date(data.expiryDate).getTime() / 1000);
    }

    const upperCode = data.code.toUpperCase();
    const couponName = resolveStripeCouponCheckoutName(upperCode, null);

    // Create Stripe coupon
    const coupon = await stripe.coupons.create({
      name: couponName,
      percent_off: percentOff,
      duration: durationCheck.duration,
      ...(durationCheck.duration === "repeating" && durationCheck.durationInMonths
        ? { duration_in_months: durationCheck.durationInMonths }
        : {}),
    });

    // Create Stripe promotion code safely
    const promotionCode = await stripe.promotionCodes.create({
      coupon: coupon.id,
      code: upperCode,
      ...(data.maxUses ? { max_redemptions: data.maxUses } : {}),
      ...(expiresAtUnix ? { expires_at: expiresAtUnix } : {}),
    });

    const fields = buildVoucherFieldsFromAdminPayload(
      data,
      validatedDuration,
      {
        code: upperCode,
        stripeCouponId: coupon.id,
        stripePromotionCodeId: promotionCode.id,
        calculatedPercentOff: percentOff,
        currentUses: 0,
        stripeCouponName: null,
      },
    );
    const { data: savedRow, error: saveError } = await supabaseAdmin
      .from("vouchers")
      .insert({ id: randomBytes(12).toString("hex"), ...toVoucherRow(fields) })
      .select()
      .single();
    if (saveError) throw new Error(saveError.message);
    const voucher = toLegacyVoucher(savedRow);

    return NextResponse.json(
      { success: true, message: "Voucher created successfully", voucher },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Error creating voucher:", error);
    return NextResponse.json(
      { success: false, message: error.message || "Failed to create voucher" },
      { status: 500 }
    );
  }
}



// PUT: Update an existing voucher// PUT: Update an existing voucher
export async function PUT(req: Request) {
  try {
    const adminCheck = await verifyAdminToken(req);
    if (!adminCheck.success) {
      return NextResponse.json({ message: adminCheck.message }, { status: 401 });
    }

    const data = await req.json();

    const { data: voucherRow, error: voucherError } = await supabaseAdmin
      .from("vouchers")
      .select("*")
      .eq("id", data._id)
      .maybeSingle();
    if (voucherError) throw new Error(voucherError.message);
    const voucher = toLegacyVoucher(voucherRow);
    if (!voucher) {
      return NextResponse.json(
        { success: false, message: "Voucher not found" },
        { status: 404 }
      );
    }

    const basePrice = 4.99;
    let percentOff = 0;
    if (data.discountType === "percentage") {
      percentOff = Number(data.discountValue);
    } else if (data.discountType === "fixed") {
      percentOff = Number(((data.discountValue / basePrice) * 100).toFixed(2));
    }
    percentOff = Math.min(percentOff, 100);

    const durationCheck = validateCouponDuration({
      duration: data.duration,
      durationInMonths: data.durationInMonths,
    });
    if (!durationCheck.ok) {
      return NextResponse.json(
        { success: false, message: durationCheck.message },
        { status: 400 },
      );
    }

    const validatedDuration = durationCheck as ValidatedDuration;

    // ✅ Resolve expiry again
    let expiresAtUnix: number | undefined;
    if (data.validityDays) {
      const resolvedDate = new Date(Date.now() + data.validityDays * 24 * 60 * 60 * 1000);
      expiresAtUnix = Math.floor(resolvedDate.getTime() / 1000);
    } else if (data.expiryDate) {
      expiresAtUnix = Math.floor(new Date(data.expiryDate).getTime() / 1000);
    }

    const upperCode = data.code.toUpperCase();
    const couponName = resolveStripeCouponCheckoutName(upperCode, null);

    // Create new coupon in Stripe
    const newCoupon = await stripe.coupons.create({
      name: couponName,
      percent_off: percentOff,
      duration: durationCheck.duration,
      ...(durationCheck.duration === "repeating" && durationCheck.durationInMonths
        ? { duration_in_months: durationCheck.durationInMonths }
        : {}),
    });

    // Deactivate old promo if exists
    if (voucher.stripePromotionCodeId) {
      try {
        await stripe.promotionCodes.update(voucher.stripePromotionCodeId, { active: false });
      } catch (e) {
        console.warn("Failed to deactivate old promo code:", e);
      }
    }

    // Create new promo code
    const newPromo = await stripe.promotionCodes.create({
      coupon: newCoupon.id,
      code: upperCode,
      ...(data.maxUses ? { max_redemptions: data.maxUses } : {}),
      ...(expiresAtUnix ? { expires_at: expiresAtUnix } : {}),
    });

    const currentUses = Number.isFinite(Number(data.currentUses))
      ? Number(data.currentUses)
      : Number(voucher.currentUses) || 0;

    const fields = buildVoucherFieldsFromAdminPayload(
      data,
      validatedDuration,
      {
        code: upperCode,
        stripeCouponId: newCoupon.id,
        stripePromotionCodeId: newPromo.id,
        calculatedPercentOff: percentOff,
        currentUses,
        stripeCouponName: null,
      },
    );
    const { data: savedRow, error: saveError } = await supabaseAdmin
      .from("vouchers")
      .update(toVoucherRow(fields))
      .eq("id", voucher._id)
      .select()
      .single();
    if (saveError) throw new Error(saveError.message);
    Object.assign(voucher, toLegacyVoucher(savedRow));

    return NextResponse.json({
      success: true,
      message: "Voucher and Stripe coupon updated successfully",
      voucher,
    });
  } catch (error: any) {
    console.error("Error updating voucher:", error);
    return NextResponse.json(
      { success: false, message: error.message || "Failed to update voucher" },
      { status: 500 }
    );
  }
}