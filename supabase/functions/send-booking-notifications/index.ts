// Supabase Edge Function: send-booking-notifications
// Sends booking confirmation to Customer (Email + WhatsApp)
// and new booking alerts to Admin (Email + SMS + WhatsApp),
// then stores delivery status back into public.bookings.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface BookingPayload {
  booking_ref: string;
  customer_name: string;
  customer_email: string;
  customer_mobile: string;
  pickup_address: string;
  trip_type: string;
  pickup_location: string;
  drop_location?: string;
  stops?: string[];
  departure_date: string;
  return_date?: string;
  pickup_time: string;
  package_details?: string;
  distance_km?: number;
  vehicle_type: string;
  vehicle_model: string;
  seats: string;
  total_fare: number;
  payment_type: string;
  paid_amount: number;
  balance_amount: number;
  interstate_permit_charge?: number;
  razorpay_payment_id: string;
}

function normalizeIndianPhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.startsWith("91") && digits.length === 12) return `+${digits}`;
  if (String(raw).startsWith("+")) return String(raw).trim();
  return `+${digits}`;
}

async function sendResendEmail(to: string, subject: string, html: string) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM") || "Need Drop Taxi <bookings@needdroptaxi.com>";
  const replyTo = Deno.env.get("ADMIN_EMAIL") || "contact@needdroptaxi.com";
  if (!apiKey) return { sent: false, skipped: true, reason: "RESEND_API_KEY not configured" };

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], reply_to: replyTo, subject, html }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { sent: false, provider: "resend", error: data };
  return { sent: true, provider: "resend", id: data.id || null };
}

async function sendWhatsAppMessage(toPhone: string, messageText: string) {
  const formatted = normalizeIndianPhone(toPhone);

  // Option 1: Meta WhatsApp Cloud API
  const waToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const waPhoneId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  if (waToken && waPhoneId) {
    const res = await fetch(`https://graph.facebook.com/v19.0/${waPhoneId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${waToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: formatted.replace("+", ""),
        type: "text",
        text: { preview_url: false, body: messageText },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const tplName = Deno.env.get("WHATSAPP_TEMPLATE_NAME");
      const tplLang = Deno.env.get("WHATSAPP_TEMPLATE_LANG") || "en_US";
      if (tplName && data?.error?.code === 131047) {
        const tRes = await fetch(`https://graph.facebook.com/v19.0/${waPhoneId}/messages`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${waToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: formatted.replace("+", ""),
            type: "template",
            template: { name: tplName, language: { code: tplLang } },
          }),
        });
        const tData = await tRes.json().catch(() => ({}));
        if (tRes.ok) return { sent: true, provider: "meta-template", id: tData?.messages?.[0]?.id || null };
        return { sent: false, provider: "meta-template", error: tData };
      }
      return { sent: false, provider: "meta", error: data };
    }
    return { sent: true, provider: "meta", id: data?.messages?.[0]?.id || null };
  }

  // Option 2: Twilio WhatsApp
  const twSid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const twAuth = Deno.env.get("TWILIO_AUTH_TOKEN");
  const twWaFrom = Deno.env.get("TWILIO_WHATSAPP_FROM"); // e.g. "whatsapp:+14155238886"
  if (twSid && twAuth && twWaFrom) {
    const body = new URLSearchParams({
      From: twWaFrom.startsWith("whatsapp:") ? twWaFrom : `whatsapp:${twWaFrom}`,
      To: `whatsapp:${formatted}`,
      Body: messageText,
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${twSid}:${twAuth}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { sent: false, provider: "twilio-whatsapp", error: data };
    return { sent: true, provider: "twilio-whatsapp", sid: data.sid || null };
  }

  return { sent: false, skipped: true, reason: "WhatsApp API credentials not configured" };
}

async function sendAdminSms(toPhone: string, smsText: string) {
  const formatted = normalizeIndianPhone(toPhone);

  // Option 1: Twilio SMS
  const twSid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const twAuth = Deno.env.get("TWILIO_AUTH_TOKEN");
  const twSmsFrom = Deno.env.get("TWILIO_SMS_FROM");
  if (twSid && twAuth && twSmsFrom) {
    const body = new URLSearchParams({
      From: twSmsFrom,
      To: formatted,
      Body: smsText,
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${twSid}:${twAuth}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { sent: false, provider: "twilio-sms", error: data };
    return { sent: true, provider: "twilio-sms", sid: data.sid || null };
  }

  // Option 2: MSG91 SMS
  const msg91Key = Deno.env.get("MSG91_AUTH_KEY");
  const msg91TemplateId = Deno.env.get("MSG91_TEMPLATE_ID");
  if (msg91Key && msg91TemplateId) {
    const res = await fetch("https://control.msg91.com/api/v5/flow/", {
      method: "POST",
      headers: {
        authkey: msg91Key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        template_id: msg91TemplateId,
        short_url: "0",
        recipients: [{ mobiles: formatted.replace("+", ""), message: smsText }],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { sent: false, provider: "msg91", error: data };
    return { sent: true, provider: "msg91", data };
  }

  // Option 3: TextBee SMS (txb_... API key)
  const textbeeKey = Deno.env.get("TEXTBEE_API_KEY");
  const textbeeDeviceId = Deno.env.get("TEXTBEE_DEVICE_ID");
  if (textbeeKey && textbeeDeviceId) {
    const res = await fetch(`https://api.textbee.dev/api/v1/gateway/devices/${textbeeDeviceId}/send-sms`, {
      method: "POST",
      headers: {
        "x-api-key": textbeeKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipients: [formatted],
        message: smsText,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { sent: false, provider: "textbee", error: data };
    return { sent: true, provider: "textbee", data };
  }

  return { sent: false, skipped: true, reason: "SMS API credentials not configured" };
}

function escHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtInr(n: number | undefined): string {
  return Number(n || 0).toLocaleString("en-IN");
}

function buildBookingEmailHtml(b: BookingPayload, isAdmin: boolean): string {
  const route = b.drop_location
    ? `${escHtml(b.pickup_location)} &rarr; ${escHtml(b.drop_location)}`
    : escHtml(b.pickup_location);
  const stopsRow =
    Array.isArray(b.stops) && b.stops.length > 0
      ? `<tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Stops</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:13px;">${b.stops.map(escHtml).join(", ")}</td></tr>`
      : "";
  const distText =
    b.distance_km && b.distance_km > 0
      ? `${escHtml(b.trip_type)} (${b.distance_km} km)`
      : escHtml(b.trip_type);
  const returnRow = b.return_date
    ? `<tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Return Date</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:13px;">${escHtml(b.return_date)}</td></tr>`
    : "";
  const permitRow =
    b.interstate_permit_charge && b.interstate_permit_charge > 0
      ? `<tr><td style="padding:6px 0;color:#4f46e5;font-size:13px;">Inter-State Permit</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#4f46e5;font-size:13px;">&#8377;${fmtInr(b.interstate_permit_charge)}</td></tr>`
      : "";

  if (isAdmin) {
    const title = `New Cab Booking Alert - ${escHtml(b.booking_ref)}`;
    return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <div style="background:#facc15;padding:20px 24px;color:#111827;">
        <h2 style="margin:0;font-size:20px;">${title}</h2>
        <p style="margin:4px 0 0;font-size:13px;">Need Drop Taxi &bull; +91 8122211865</p>
      </div>
      <div style="padding:24px;background:#ffffff;color:#1f2937;font-size:14px;line-height:1.5;">
        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="padding:6px 0;color:#6b7280;">Booking Ref</td><td style="padding:6px 0;text-align:right;font-weight:700;">${escHtml(b.booking_ref)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Customer Name</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escHtml(b.customer_name)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Mobile Number</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escHtml(b.customer_mobile)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Email</td><td style="padding:6px 0;text-align:right;">${escHtml(b.customer_email)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Pickup Address</td><td style="padding:6px 0;text-align:right;">${escHtml(b.pickup_address)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Route</td><td style="padding:6px 0;text-align:right;font-weight:600;">${route}</td></tr>
          ${stopsRow}
          <tr><td style="padding:6px 0;color:#6b7280;">Trip Type</td><td style="padding:6px 0;text-align:right;">${distText}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Date &amp; Time</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escHtml(b.departure_date)} at ${escHtml(b.pickup_time)}</td></tr>
          ${returnRow}
          <tr><td style="padding:6px 0;color:#6b7280;">Vehicle</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escHtml(b.vehicle_type)} (${escHtml(b.vehicle_model)})</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Seats</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escHtml(b.seats)} Seats</td></tr>
          ${permitRow}
          <tr style="border-top:1px solid #e5e7eb;"><td style="padding:10px 0 6px;color:#6b7280;">Total Fare</td><td style="padding:10px 0 6px;text-align:right;font-weight:700;">&#8377;${fmtInr(b.total_fare)}</td></tr>
          <tr><td style="padding:6px 0;color:#16a34a;">Paid (${escHtml(b.payment_type)})</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#16a34a;">&#8377;${fmtInr(b.paid_amount)}</td></tr>
          <tr><td style="padding:6px 0;color:#ea580c;">Balance to Driver</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#ea580c;">&#8377;${fmtInr(b.balance_amount)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">Razorpay Payment ID</td><td style="padding:6px 0;text-align:right;font-family:monospace;">${escHtml(b.razorpay_payment_id)}</td></tr>
        </table>
      </div>
    </div>`;
  }

  const bookingDateStr = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  const payTypeLabel = b.payment_type === "ADVANCE" ? "Amount Paid (Advance)" : "Amount Paid (Full)";
  const waConfirmUrl = `https://wa.me/918122211865?text=${encodeURIComponent(`Hello Need Drop Taxi, my booking is confirmed! Ref: ${b.booking_ref}, Route: ${b.pickup_location} to ${b.drop_location || ""}, Date: ${b.departure_date} at ${b.pickup_time}.`)}`;
  const myBookingsUrl = "https://needdroptaxi.com/my-bookings/";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Booking Confirmed - ${escHtml(b.booking_ref)}</title>
  <style>
    @media only screen and (max-width: 600px) {
      .ndt-wrap { width: 100% !important; padding: 8px !important; }
      .ndt-card { border-radius: 14px !important; }
      .ndt-pad { padding: 14px !important; }
      .ndt-col { display: block !important; width: 100% !important; padding-left: 0 !important; padding-right: 0 !important; margin-bottom: 12px !important; }
      .ndt-btn-cell { display: block !important; width: 100% !important; padding: 0 0 10px 0 !important; }
      .ndt-h1 { font-size: 24px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;">
    <tr>
      <td align="center" class="ndt-wrap" style="padding:20px 12px;">
        <table role="presentation" class="ndt-card" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:18px;border:1px solid #e2e8f0;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td class="ndt-pad" style="padding:18px 24px 10px;background-color:#fffbeb;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <img src="https://needdroptaxi.com/images/logo.png" alt="Need Drop Taxi" height="36" style="display:block;height:36px;width:auto;border:0;" />
                  </td>
                  <td align="right" valign="middle" style="font-size:13px;font-weight:700;color:#0f172a;">
                    &#9993; Booking Confirmation
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Illustration + Success Heading -->
          <tr>
            <td align="center" style="padding:4px 20px 18px;background-color:#fffbeb;border-bottom:1px solid #f1f5f9;">
              <img src="https://needdroptaxi.com/images/auth-hero-illustration.png" alt="Tamil Nadu landmarks and Need Drop Taxi" width="420" style="display:block;max-width:100%;height:auto;margin:0 auto 10px;border:0;" />
              <div style="display:inline-block;width:44px;height:44px;line-height:44px;border-radius:50%;background-color:#16a34a;color:#ffffff;font-size:22px;font-weight:700;text-align:center;margin-bottom:8px;">&#10003;</div>
              <h1 class="ndt-h1" style="margin:0 0 4px;font-size:26px;font-weight:800;color:#0f172a;line-height:1.2;">Booking Confirmed!</h1>
              <p style="margin:0;font-size:14px;color:#475569;">Your taxi has been successfully booked with Need Drop Taxi.</p>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td class="ndt-pad" style="padding:20px 24px;">
              <!-- Booking Reference Banner -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;margin-bottom:16px;">
                <tr>
                  <td class="ndt-col" width="55%" style="padding:12px 16px;vertical-align:middle;">
                    <div style="font-size:11px;color:#047857;font-weight:700;text-transform:uppercase;">Booking Reference</div>
                    <div style="font-size:17px;font-weight:800;color:#065f46;margin-top:2px;">${escHtml(b.booking_ref)}</div>
                  </td>
                  <td class="ndt-col" width="45%" style="padding:12px 16px;vertical-align:middle;border-left:1px solid #a7f3d0;">
                    <div style="font-size:11px;color:#475569;font-weight:700;text-transform:uppercase;">Booking Date</div>
                    <div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:2px;">${bookingDateStr}</div>
                  </td>
                </tr>
              </table>

              <!-- Trip Details & Fare Summary -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:14px;">
                <tr>
                  <td class="ndt-col" width="50%" valign="top" style="padding-right:7px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
                      <tr><td style="background-color:#fefce8;padding:10px 14px;border-bottom:1px solid #fef08a;font-size:14px;font-weight:700;color:#0f172a;">Trip Details</td></tr>
                      <tr><td style="padding:10px 14px;">
                        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                          <tr><td style="padding:5px 0;color:#64748b;font-size:12px;">Route</td><td style="padding:5px 0;text-align:right;font-weight:700;color:#0f172a;font-size:12px;">${route}</td></tr>
                          ${stopsRow}
                          <tr><td style="padding:5px 0;color:#64748b;font-size:12px;">Trip Date &amp; Time</td><td style="padding:5px 0;text-align:right;font-weight:700;color:#0f172a;font-size:12px;">${escHtml(b.departure_date)} at ${escHtml(b.pickup_time)}</td></tr>
                          ${returnRow}
                          <tr><td style="padding:5px 0;color:#64748b;font-size:12px;">Vehicle</td><td style="padding:5px 0;text-align:right;font-weight:700;color:#0f172a;font-size:12px;">${escHtml(b.vehicle_type)} (${escHtml(b.vehicle_model)})</td></tr>
                          <tr><td style="padding:5px 0;color:#64748b;font-size:12px;">Seats</td><td style="padding:5px 0;text-align:right;font-weight:700;color:#0f172a;font-size:12px;">${escHtml(b.seats)} Seats</td></tr>
                          <tr><td style="padding:5px 0;color:#64748b;font-size:12px;">Trip Type</td><td style="padding:5px 0;text-align:right;font-weight:700;color:#0f172a;font-size:12px;">${distText}</td></tr>
                        </table>
                      </td></tr>
                    </table>
                  </td>
                  <td class="ndt-col" width="50%" valign="top" style="padding-left:7px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
                      <tr><td style="background-color:#fefce8;padding:10px 14px;border-bottom:1px solid #fef08a;font-size:14px;font-weight:700;color:#0f172a;">Fare &amp; Payment Summary</td></tr>
                      <tr><td style="padding:10px 14px;">
                        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                          ${permitRow}
                          <tr><td style="padding:5px 0;color:#64748b;font-size:13px;">Total Trip Fare</td><td style="padding:5px 0;text-align:right;font-weight:700;color:#0f172a;font-size:13px;">&#8377;${fmtInr(b.total_fare)}</td></tr>
                          <tr><td style="padding:5px 0;color:#16a34a;font-size:13px;font-weight:700;">${payTypeLabel}</td><td style="padding:5px 0;text-align:right;font-weight:800;color:#16a34a;font-size:14px;">&#8377;${fmtInr(b.paid_amount)}</td></tr>
                          <tr><td style="padding:5px 0;color:#ea580c;font-size:13px;font-weight:700;">Balance to Driver</td><td style="padding:5px 0;text-align:right;font-weight:800;color:#ea580c;font-size:14px;">&#8377;${fmtInr(b.balance_amount)}</td></tr>
                          <tr><td colspan="2" style="padding-top:8px;border-top:1px solid #f1f5f9;font-size:11px;color:#64748b;">Payment Ref: <span style="font-family:monospace;color:#0f172a;font-weight:700;">${escHtml(b.razorpay_payment_id)}</span></td></tr>
                        </table>
                      </td></tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Customer & Pickup Info -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:14px;">
                <tr>
                  <td class="ndt-col" width="50%" valign="top" style="padding-right:7px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
                      <tr><td style="background-color:#fefce8;padding:10px 14px;border-bottom:1px solid #fef08a;font-size:14px;font-weight:700;color:#0f172a;">Customer Information</td></tr>
                      <tr><td style="padding:10px 14px;font-size:12px;line-height:1.6;">
                        <div><span style="color:#64748b;">Name:</span> <strong style="color:#0f172a;">${escHtml(b.customer_name)}</strong></div>
                        <div><span style="color:#64748b;">Mobile:</span> <strong style="color:#0f172a;">${escHtml(b.customer_mobile)}</strong></div>
                        <div><span style="color:#64748b;">Email:</span> <strong style="color:#0f172a;">${escHtml(b.customer_email)}</strong></div>
                      </td></tr>
                    </table>
                  </td>
                  <td class="ndt-col" width="50%" valign="top" style="padding-left:7px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
                      <tr><td style="background-color:#fefce8;padding:10px 14px;border-bottom:1px solid #fef08a;font-size:14px;font-weight:700;color:#0f172a;">Pickup Information</td></tr>
                      <tr><td style="padding:10px 14px;font-size:12px;line-height:1.6;color:#0f172a;">
                        ${escHtml(b.pickup_address)}
                      </td></tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- What Happens Next -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;margin-bottom:16px;">
                <tr>
                  <td style="padding:12px 16px;">
                    <div style="font-size:14px;font-weight:700;color:#166534;margin-bottom:6px;">&#10003; What Happens Next?</div>
                    <div style="font-size:12px;color:#15803d;line-height:1.6;">
                      &bull; You will receive booking updates via Email.<br/>
                      &bull; Your booking details are available on WhatsApp.<br/>
                      &bull; Our team will contact you if there are any changes.
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Action Buttons -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td class="ndt-btn-cell" width="33%" style="padding-right:6px;">
                    <a href="${myBookingsUrl}" target="_blank" style="display:block;background-color:#facc15;color:#0f172a;text-decoration:none;font-weight:700;font-size:13px;text-align:center;padding:12px 10px;border-radius:9999px;">View My Bookings</a>
                  </td>
                  <td class="ndt-btn-cell" width="34%" style="padding:0 3px;">
                    <a href="${myBookingsUrl}" target="_blank" style="display:block;background-color:#ffffff;color:#0f172a;border:1px solid #cbd5e1;text-decoration:none;font-weight:700;font-size:13px;text-align:center;padding:11px 10px;border-radius:9999px;">Download Receipt</a>
                  </td>
                  <td class="ndt-btn-cell" width="33%" style="padding-left:6px;">
                    <a href="${waConfirmUrl}" target="_blank" style="display:block;background-color:#f0fdf4;color:#15803d;border:1px solid #86efac;text-decoration:none;font-weight:700;font-size:13px;text-align:center;padding:11px 10px;border-radius:9999px;">WhatsApp Confirmation</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td align="center" style="padding:14px 20px;background-color:#fefce8;border-top:1px solid #fef08a;font-size:12px;color:#475569;line-height:1.6;">
              <strong style="color:#0f172a;">Need Help?</strong> &nbsp;|&nbsp; Call: <a href="tel:08122211865" style="color:#0f172a;text-decoration:none;font-weight:700;">08122211865</a> &nbsp;|&nbsp; WhatsApp: <a href="https://wa.me/918122211865" style="color:#0f172a;text-decoration:none;font-weight:700;">08122211865</a> &nbsp;|&nbsp; Email: <a href="mailto:support@needdroptaxi.com" style="color:#0f172a;text-decoration:none;font-weight:700;">support@needdroptaxi.com</a>
              <div style="margin-top:4px;font-size:11px;color:#64748b;">
                <a href="https://needdroptaxi.com/terms-and-conditions/" style="color:#64748b;">Terms &amp; Conditions</a> &bull;
                <a href="https://needdroptaxi.com/privacy-policy/" style="color:#64748b;">Privacy Policy</a> &bull;
                &copy; 2026 Need Drop Taxi
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildTextMessage(b: BookingPayload, isAdmin: boolean): string {
  const route = b.drop_location ? `${b.pickup_location} -> ${b.drop_location}` : b.pickup_location;
  const header = isAdmin
    ? `NEW BOOKING ALERT (${b.booking_ref})`
    : `NEED DROP TAXI - BOOKING CONFIRMED (${b.booking_ref})`;
  return [
    header,
    `Name: ${b.customer_name}`,
    `Mobile: ${b.customer_mobile}`,
    `Address: ${b.pickup_address}`,
    `Pickup: ${b.pickup_location}`,
    b.drop_location ? `Drop: ${b.drop_location}` : `Route: ${route}`,
    `Date & Time: ${b.departure_date} at ${b.pickup_time}`,
    `Vehicle: ${b.vehicle_type} - ${b.vehicle_model} (${b.seats} Seats)`,
    `Total Fare: Rs.${b.total_fare} | Paid (${b.payment_type}): Rs.${b.paid_amount} | Balance: Rs.${b.balance_amount}`,
    `Payment ID: ${b.razorpay_payment_id}`,
  ].join("\n");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const b: BookingPayload & { action?: string } = await req.json();
    const adminPhone = Deno.env.get("ADMIN_PHONE") || "+918778495957";

    // Handle Trip Completed SMS (remaining balance)
    if (b && b.action === "trip_completed") {
      if (!b.booking_ref || !b.customer_mobile) {
        return new Response(
          JSON.stringify({ ok: false, error: "Missing booking_ref or customer_mobile" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const balAmt = Number(b.balance_amount || 0);
      const totAmt = Number(b.total_fare || 0);
      const paidAmt = Number(b.paid_amount || 0);
      const custDoneSms = `Need Drop Taxi: Your trip ${b.booking_ref} is completed! Total Fare: Rs.${totAmt}, Paid: Rs.${paidAmt}, Balance Payable to Driver: Rs.${balAmt}. Thank you for riding with us! Help: 08122211865`;
      const admDoneSms = `NDT Trip Completed (${b.booking_ref}): ${b.customer_name || "Customer"} (${b.customer_mobile}). Total Rs.${totAmt}, Paid Rs.${paidAmt}, Balance Rs.${balAmt}.`;
      const [custSmsRes, admSmsRes] = await Promise.all([
        sendAdminSms(b.customer_mobile, custDoneSms),
        sendAdminSms(adminPhone, admDoneSms),
      ]);
      return new Response(
        JSON.stringify({
          ok: true,
          action: "trip_completed",
          results: {
            customer_sms: custSmsRes,
            admin_sms: admSmsRes,
            dispatched_at: new Date().toISOString(),
          },
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!b || !b.razorpay_payment_id || !b.customer_mobile || !b.customer_email) {
      return new Response(
        JSON.stringify({ ok: false, error: "Missing required booking fields" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const adminEmail = Deno.env.get("ADMIN_EMAIL") || "contact@needdroptaxi.com";
    const adminWhatsApp = Deno.env.get("ADMIN_WHATSAPP") || adminPhone;

    const customerWaText = buildTextMessage(b, false);
    const adminWaText = buildTextMessage(b, true);
    const custSmsText = `Need Drop Taxi: Booking Confirmed! Ref: ${b.booking_ref}. ${b.pickup_location} to ${b.drop_location || "Local"} on ${b.departure_date} at ${b.pickup_time}. ${b.vehicle_model}. Paid: Rs.${b.paid_amount}, Bal: Rs.${b.balance_amount}. Help: 08122211865`;
    const adminSmsText = `NDT Booking ${b.booking_ref}: ${b.customer_name} (${b.customer_mobile}), ${b.pickup_location} to ${b.drop_location || "Local"}, ${b.departure_date} ${b.pickup_time}, ${b.vehicle_type} ${b.vehicle_model} (${b.seats} Seats), Addr: ${b.pickup_address}, Paid Rs.${b.paid_amount} [${b.razorpay_payment_id}]`;

    const [custEmailRes, custWaRes, custSmsRes, admEmailRes, admSmsRes, admWaRes] = await Promise.all([
      sendResendEmail(b.customer_email, `Booking Confirmed - ${b.booking_ref} | Need Drop Taxi`, buildBookingEmailHtml(b, false)),
      sendWhatsAppMessage(b.customer_mobile, customerWaText),
      sendAdminSms(b.customer_mobile, custSmsText),
      sendResendEmail(adminEmail, `New Booking ${b.booking_ref}: ${b.customer_name} (${b.vehicle_model})`, buildBookingEmailHtml(b, true)),
      sendAdminSms(adminPhone, adminSmsText),
      sendWhatsAppMessage(adminWhatsApp, adminWaText),
    ]);

    const notificationStatus = {
      customer_email: custEmailRes,
      customer_whatsapp: custWaRes,
      customer_sms: custSmsRes,
      admin_email: admEmailRes,
      admin_sms: admSmsRes,
      admin_whatsapp: admWaRes,
      dispatched_at: new Date().toISOString(),
    };

    // Update notification_status in Postgres if service role key is set
    const sbUrl = Deno.env.get("SUPABASE_URL");
    const sbService = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (sbUrl && sbService && b.booking_ref) {
      const sb = createClient(sbUrl, sbService);
      await sb
        .from("bookings")
        .update({ notification_status: notificationStatus })
        .eq("booking_ref", b.booking_ref);
    }

    return new Response(
      JSON.stringify({ ok: true, results: notificationStatus }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
