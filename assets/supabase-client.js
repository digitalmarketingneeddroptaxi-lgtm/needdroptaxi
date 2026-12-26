/**
 * Need Drop Taxi - Shared Supabase Auth, Bookings & Notification Client
 *
 * Uses live Supabase (@supabase/supabase-js v2) when SUPABASE_URL & SUPABASE_ANON_KEY
 * are configured in /assets/supabase-config.js, with localStorage fallback mode for
 * instant local testing prior to deploying Supabase credentials.
 */
(function (global) {
  'use strict';

  var DEMO_USERS_KEY = 'ndt_demo_users';
  var DEMO_SESSION_KEY = 'ndt_demo_session';
  var BOOKINGS_CACHE_KEY = 'ndt_bookings_history';
  var _clientPromise = null;

  function cfg() {
    return global.NDT_CONFIG || {};
  }

  function isConfigured() {
    var c = cfg();
    return Boolean(
      c.SUPABASE_URL &&
        c.SUPABASE_ANON_KEY &&
        String(c.SUPABASE_URL).indexOf('https://') === 0
    );
  }

  function loadSupabaseSdk() {
    if (global.supabase && typeof global.supabase.createClient === 'function') {
      return Promise.resolve(global.supabase);
    }
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
      s.async = true;
      s.onload = function () {
        if (global.supabase && typeof global.supabase.createClient === 'function') {
          resolve(global.supabase);
        } else {
          reject(new Error('Supabase SDK loaded but createClient unavailable'));
        }
      };
      s.onerror = function () {
        reject(new Error('Failed to load Supabase JS SDK'));
      };
      document.head.appendChild(s);
    });
  }

  function getClient() {
    if (!isConfigured()) return Promise.resolve(null);
    if (_clientPromise) return _clientPromise;
    _clientPromise = loadSupabaseSdk().then(function (sb) {
      var c = cfg();
      return sb.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY);
    });
    return _clientPromise;
  }

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  function generateBookingRef() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    var rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    return 'NDT-' + y + m + day + '-' + rand;
  }

  function normalizeCategory(rawType) {
    var t = String(rawType || '').toLowerCase();
    if (t === 'hatchback') return 'Hatchback';
    if (t === 'sedan') return 'Sedan';
    if (t === 'suv') return 'SUV';
    if (t === 'premium-muv' || t === 'muv') return 'Premium MUV';
    return rawType || 'Sedan';
  }

  function buildWhatsAppText(b, isAdmin) {
    var route = b.drop_location
      ? b.pickup_location + ' -> ' + b.drop_location
      : b.pickup_location;
    var lines = [
      isAdmin
        ? '*NEW CAB BOOKING ALERT (' + b.booking_ref + ')*'
        : '*NEED DROP TAXI - BOOKING CONFIRMED (' + b.booking_ref + ')*',
      'Name: ' + b.customer_name,
      'Mobile: ' + b.customer_mobile,
      'Address: ' + b.pickup_address,
      'Pickup: ' + b.pickup_location,
      b.drop_location ? 'Drop: ' + b.drop_location : 'Route: ' + route,
      'Date & Time: ' + b.departure_date + ' at ' + b.pickup_time,
      'Vehicle: ' + b.vehicle_type + ' - ' + b.vehicle_model + ' (' + b.seats + ' Seats)',
      'Total Fare: Rs.' + b.total_fare,
      'Paid (' + b.payment_type + '): Rs.' + b.paid_amount + (b.balance_amount > 0 ? ' | Balance: Rs.' + b.balance_amount : ''),
      'Payment ID: ' + b.razorpay_payment_id
    ];
    return lines.join('\n');
  }

  function buildWhatsAppUrl(phone, booking, isAdmin) {
    var digits = String(phone || cfg().ADMIN_WHATSAPP || '918778495957').replace(/\D/g, '');
    if (digits.length === 10) digits = '91' + digits;
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(buildWhatsAppText(booking, isAdmin));
  }

  /* ── Auth Operations ── */
  async function signUp(opts) {
    var fullName = String(opts.fullName || '').trim();
    var email = String(opts.email || '').trim().toLowerCase();
    var mobile = String(opts.mobile || '').trim();
    var address = String(opts.address || '').trim();
    var password = String(opts.password || '');

    if (!fullName || !email || !mobile || !password) {
      return { ok: false, error: 'Please fill in Full Name, Email, Mobile Number, and Password.' };
    }
    if (password.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters.' };
    }

    if (isConfigured()) {
      try {
        var client = await getClient();
        var res = await client.auth.signUp({
          email: email,
          password: password,
          options: {
            data: { full_name: fullName, mobile: mobile, address: address }
          }
        });
        if (res.error) return { ok: false, error: res.error.message };
        if (res.data && res.data.user && res.data.session) {
          await client.from('profiles').upsert({
            id: res.data.user.id,
            full_name: fullName,
            email: email,
            mobile: mobile,
            address: address
          });
        }
        renderNavAuth();
        return {
          ok: true,
          mode: 'supabase',
          needsEmailConfirm: !(res.data && res.data.session),
          user: res.data ? res.data.user : null
        };
      } catch (err) {
        return { ok: false, error: err.message || 'Sign up failed' };
      }
    }

    // Local Demo Mode
    var users = readJson(DEMO_USERS_KEY, []);
    for (var i = 0; i < users.length; i++) {
      if (users[i].email === email) {
        return { ok: false, error: 'An account with this email already exists. Please log in.' };
      }
    }
    var userRec = {
      id: 'local-' + Date.now(),
      full_name: fullName,
      email: email,
      mobile: mobile,
      address: address,
      password: password,
      created_at: new Date().toISOString()
    };
    users.push(userRec);
    writeJson(DEMO_USERS_KEY, users);
    writeJson(DEMO_SESSION_KEY, {
      id: userRec.id,
      full_name: userRec.full_name,
      email: userRec.email,
      mobile: userRec.mobile,
      address: userRec.address
    });
    renderNavAuth();
    return { ok: true, mode: 'local-demo', needsEmailConfirm: false, user: userRec };
  }

  async function signIn(opts) {
    var email = String(opts.email || '').trim().toLowerCase();
    var password = String(opts.password || '');

    if (!email || !password) {
      return { ok: false, error: 'Please enter both Email and Password.' };
    }

    if (isConfigured()) {
      try {
        var client = await getClient();
        var res = await client.auth.signInWithPassword({ email: email, password: password });
        if (res.error) return { ok: false, error: res.error.message };
        renderNavAuth();
        return { ok: true, mode: 'supabase', user: res.data ? res.data.user : null };
      } catch (err) {
        return { ok: false, error: err.message || 'Sign in failed' };
      }
    }

    // Local Demo Mode
    var users = readJson(DEMO_USERS_KEY, []);
    for (var i = 0; i < users.length; i++) {
      if (users[i].email === email && users[i].password === password) {
        var sess = {
          id: users[i].id,
          full_name: users[i].full_name,
          email: users[i].email,
          mobile: users[i].mobile,
          address: users[i].address || ''
        };
        writeJson(DEMO_SESSION_KEY, sess);
        renderNavAuth();
        return { ok: true, mode: 'local-demo', user: sess };
      }
    }
    return { ok: false, error: 'Invalid email or password.' };
  }

  async function signOut() {
    if (isConfigured()) {
      try {
        var client = await getClient();
        await client.auth.signOut();
      } catch (e) {}
    }
    try {
      localStorage.removeItem(DEMO_SESSION_KEY);
    } catch (e) {}
    renderNavAuth();
    return { ok: true };
  }

  async function getCurrentUser() {
    if (isConfigured()) {
      try {
        var client = await getClient();
        var sessRes = await client.auth.getSession();
        var session = sessRes && sessRes.data ? sessRes.data.session : null;
        if (!session || !session.user) return null;
        var u = session.user;
        var meta = u.user_metadata || {};
        var prof = null;
        try {
          var pRes = await client.from('profiles').select('*').eq('id', u.id).single();
          if (pRes && pRes.data) prof = pRes.data;
        } catch (e) {}
        return {
          id: u.id,
          email: u.email || (prof && prof.email) || '',
          full_name: (prof && prof.full_name) || meta.full_name || '',
          mobile: (prof && prof.mobile) || meta.mobile || '',
          address: (prof && prof.address) || meta.address || ''
        };
      } catch (e) {
        return null;
      }
    }
    return readJson(DEMO_SESSION_KEY, null);
  }

  /* ── Booking Save & Notifications (Email, SMS, WhatsApp) ── */
  async function saveBookingAndNotify(payload) {
    var user = await getCurrentUser();
    var bookingRef = payload.booking_ref || generateBookingRef();
    var record = {
      booking_ref: bookingRef,
      user_id: user ? user.id : null,
      customer_name: payload.customer_name || '',
      customer_email: payload.customer_email || '',
      customer_mobile: payload.customer_mobile || '',
      pickup_address: payload.pickup_address || '',
      trip_type: payload.trip_type || 'one-way',
      pickup_location: payload.pickup_location || '',
      drop_location: payload.drop_location || '',
      stops: Array.isArray(payload.stops) ? payload.stops : [],
      departure_date: payload.departure_date || '',
      return_date: payload.return_date || '',
      pickup_time: payload.pickup_time || '',
      package_details: payload.package_details || '',
      distance_km: Number(payload.distance_km || 0),
      vehicle_type: normalizeCategory(payload.vehicle_type),
      vehicle_model: payload.vehicle_model || '',
      seats: String(payload.seats || '4'),
      fuel_type: payload.fuel_type || '',
      add_ons: payload.add_ons || {},
      base_fare: Number(payload.base_fare || 0),
      driver_charges: Number(payload.driver_charges || 0),
      late_night_charge: Number(payload.late_night_charge || 0),
      interstate_permit_charge: Number(payload.interstate_permit_charge || 0),
      addons_charge: Number(payload.addons_charge || 0),
      total_fare: Number(payload.total_fare || 0),
      payment_type: payload.payment_type || 'ADVANCE',
      paid_amount: Number(payload.paid_amount || 0),
      balance_amount: Number(payload.balance_amount || 0),
      razorpay_payment_id: payload.razorpay_payment_id || '',
      payment_status: 'PAID',
      booking_status: 'CONFIRMED',
      created_at: new Date().toISOString()
    };

    var dbSaved = false;
    var dbError = null;
    var notifyResult = null;
    var mode = isConfigured() ? 'supabase' : 'local-demo';

    if (isConfigured()) {
      try {
        var client = await getClient();
        var insertRow = Object.assign({}, record);
        delete insertRow.created_at;
        var insRes = await client.from('bookings').insert(insertRow).select('id').single();
        if (insRes.error || !insRes.data) {
          dbError = (insRes.error && insRes.error.message) || 'Booking insert failed';
          console.error('Booking failed:', insRes.error);
        } else {
          dbSaved = true;
          // Supabase confirmed the booking was saved.
          global.dataLayer = global.dataLayer || [];
          global.dataLayer.push({
            event: 'booking_success',
          });
        }

        // Invoke Supabase Edge Function to send Customer Email + WhatsApp & Admin Email + SMS + WhatsApp
        var fnName = cfg().EDGE_FUNCTION_NAME || 'send-booking-notifications';
        var fnRes = await client.functions.invoke(fnName, { body: record });
        if (fnRes && fnRes.data) {
          notifyResult = fnRes.data;
        } else if (fnRes && fnRes.error) {
          notifyResult = { ok: false, error: fnRes.error.message || String(fnRes.error) };
        }
      } catch (err) {
        dbError = err.message || String(err);
      }
    } else {
      dbSaved = true;
      notifyResult = {
        ok: true,
        demo: true,
        results: {
          customer_email: { queued: true, to: record.customer_email },
          customer_whatsapp: { queued: true, to: record.customer_mobile },
          admin_email: { queued: true, to: cfg().ADMIN_EMAIL },
          admin_sms: { queued: true, to: cfg().ADMIN_PHONE },
          admin_whatsapp: { queued: true, to: cfg().ADMIN_WHATSAPP }
        }
      };
    }

    // Cache locally for instant My Bookings / offline resilience
    var cache = readJson(BOOKINGS_CACHE_KEY, []);
    var cachedRecord = Object.assign({}, record, {
      notification_status: (notifyResult && notifyResult.results) || {}
    });
    cache.unshift(cachedRecord);
    writeJson(BOOKINGS_CACHE_KEY, cache.slice(0, 50));

    return {
      ok: true,
      mode: mode,
      dbSaved: dbSaved,
      dbError: dbError,
      booking: cachedRecord,
      notifyResult: notifyResult,
      whatsappCustomerUrl: buildWhatsAppUrl(record.customer_mobile, record, false),
      whatsappAdminUrl: buildWhatsAppUrl(cfg().ADMIN_WHATSAPP, record, true)
    };
  }

  async function getUserBookings() {
    var user = await getCurrentUser();
    if (isConfigured() && user) {
      try {
        var client = await getClient();
        var res = await client
          .from('bookings')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false });
        if (!res.error && Array.isArray(res.data)) {
          return { ok: true, mode: 'supabase', bookings: res.data };
        }
      } catch (e) {}
    }

    var cache = readJson(BOOKINGS_CACHE_KEY, []);
    if (user && user.email) {
      var filtered = cache.filter(function (b) {
        return (
          (b.user_id && b.user_id === user.id) ||
          (b.customer_email && b.customer_email.toLowerCase() === user.email.toLowerCase())
        );
      });
      return { ok: true, mode: 'local-demo', bookings: filtered };
    }
    return { ok: true, mode: 'local-demo', bookings: [] };
  }

  /* ── Inject compact Sign In / My Bookings link into Header Navbar ── */
  function injectNavCss() {
    if (document.getElementById('ndt-nav-auth-css')) return;
    var st = document.createElement('style');
    st.id = 'ndt-nav-auth-css';
    st.textContent =
      'nav ul li a, nav .hidden.md\\:flex > a { white-space: nowrap !important; }\n' +
      '@media (min-width: 1024px) and (max-width: 1380px) {\n' +
      '  nav ul { gap: 0.2rem !important; }\n' +
      '  nav ul li a { padding-left: 0.6rem !important; padding-right: 0.6rem !important; }\n' +
      '  nav .hidden.md\\:flex { gap: 0.45rem !important; }\n' +
      '  nav .hidden.md\\:flex > a { padding-left: 0.75rem !important; padding-right: 0.75rem !important; }\n' +
      '}';
    document.head.appendChild(st);
  }

  function renderNavAuth() {
    try {
      injectNavCss();
      var nav = document.querySelector('nav');
      if (!nav) return;

      // Desktop right actions container
      var desktopActions = nav.querySelector('.hidden.md\\:flex');
      var getSess = isConfigured()
        ? getCurrentUser()
        : Promise.resolve(readJson(DEMO_SESSION_KEY, null));

      getSess.then(function (user) {
        if (desktopActions) {
          var existing = document.getElementById('ndt-nav-auth-btn');
          if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

          var a = document.createElement('a');
          a.id = 'ndt-nav-auth-btn';
          a.className =
            'inline-flex bg-white text-gray-900 px-3.5 py-2 h-11 rounded-full shadow-sm hover:shadow-md font-semibold items-center justify-center focus:outline-none focus:ring-2 focus:ring-yellow-500 border border-yellow-500 hover:bg-yellow-50 transition-colors text-sm whitespace-nowrap';
          if (user) {
            a.href = '/my-bookings/';
            a.textContent = 'My Bookings';
          } else {
            a.href = '/login/';
            a.textContent = 'Sign In';
          }
          desktopActions.appendChild(a);
        }

        // Mobile menu drawer CTA container
        var mobileBtns = document.querySelector('.flex.flex-col.gap-4.mt-auto.mb-8');
        if (mobileBtns) {
          var existingMob = document.getElementById('ndt-mob-auth-btn');
          if (existingMob && existingMob.parentNode) existingMob.parentNode.removeChild(existingMob);
          var am = document.createElement('a');
          am.id = 'ndt-mob-auth-btn';
          am.className =
            'group bg-white border-2 border-gray-300 text-gray-900 px-6 py-4 h-16 rounded-full shadow-sm font-bold inline-flex items-center justify-between';
          am.href = user ? '/my-bookings/' : '/login/';
          am.innerHTML =
            '<span>' + (user ? 'My Bookings (' + (user.full_name || 'Account') + ')' : 'Sign In / Login') + '</span>' +
            '<span>&rarr;</span>';
          mobileBtns.appendChild(am);
        }
      });
    } catch (e) {}
  }

  async function updateUserProfile(updates) {
    var user = await getCurrentUser();
    if (!user) return { ok: false, error: 'Not authenticated' };
    var clean = {
      full_name: String(updates.full_name !== undefined ? updates.full_name : user.full_name || '').trim(),
      mobile: String(updates.mobile !== undefined ? updates.mobile : user.mobile || '').trim(),
      address: String(updates.address !== undefined ? updates.address : user.address || '').trim()
    };
    if (isConfigured()) {
      try {
        var client = await getClient();
        var res = await client.from('profiles').upsert({
          id: user.id,
          full_name: clean.full_name,
          email: user.email,
          mobile: clean.mobile,
          address: clean.address,
          updated_at: new Date().toISOString()
        });
        if (res.error) return { ok: false, error: res.error.message };
        return { ok: true, mode: 'supabase', user: Object.assign({}, user, clean) };
      } catch (e) {
        return { ok: false, error: e.message || 'Profile update failed' };
      }
    }
    var sess = readJson(DEMO_SESSION_KEY, null) || {};
    var updated = Object.assign({}, sess, clean);
    writeJson(DEMO_SESSION_KEY, updated);
    var users = readJson(DEMO_USERS_KEY, []);
    for (var i = 0; i < users.length; i++) {
      if (users[i].id === user.id || users[i].email === user.email) {
        users[i] = Object.assign({}, users[i], clean);
      }
    }
    writeJson(DEMO_USERS_KEY, users);
    renderNavAuth();
    return { ok: true, mode: 'local-demo', user: updated };
  }

  async function updateBookingAction(bookingRef, actionType, meta) {
    var user = await getCurrentUser();
    if (!user) return { ok: false, error: 'Not authenticated' };
    var nextStatus = actionType === 'cancel' ? 'CANCEL_REQUESTED' : 'RESCHEDULE_REQUESTED';
    var patch = { booking_status: nextStatus };
    if (actionType === 'reschedule' && meta && meta.new_date) {
      patch.departure_date = meta.new_date;
    }

    var dbUpdated = false;
    if (isConfigured()) {
      try {
        var client = await getClient();
        var res = await client
          .from('bookings')
          .update(patch)
          .eq('booking_ref', bookingRef)
          .eq('user_id', user.id)
          .select();
        if (!res.error && res.data && res.data.length > 0) {
          dbUpdated = true;
        }
      } catch (e) {
        // Fall through to local cache + WhatsApp support fallback
      }
    }

    var cache = readJson(BOOKINGS_CACHE_KEY, []);
    for (var i = 0; i < cache.length; i++) {
      if (cache[i].booking_ref === bookingRef) {
        cache[i].booking_status = nextStatus;
        if (actionType === 'reschedule' && meta && meta.new_date) {
          cache[i].departure_date = meta.new_date;
        }
        if (meta) cache[i].action_meta = meta;
      }
    }
    writeJson(BOOKINGS_CACHE_KEY, cache);

    var waText = actionType === 'cancel'
      ? 'Hello Need Drop Taxi, I would like to request CANCELLATION for Booking Ref: ' + bookingRef + (meta && meta.reason ? '. Reason: ' + meta.reason : '')
      : 'Hello Need Drop Taxi, I would like to request RESCHEDULE for Booking Ref: ' + bookingRef + (meta && meta.new_date ? ' to ' + meta.new_date : '') + (meta && meta.reason ? '. Reason: ' + meta.reason : '');
    var whatsappUrl = 'https://wa.me/918122211865?text=' + encodeURIComponent(waText);

    return { ok: true, booking_status: nextStatus, dbUpdated: dbUpdated, whatsappUrl: whatsappUrl };
  }

  async function resetPassword(email) {
    var cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (isConfigured()) {
      try {
        var client = await getClient();
        var redirectTo = (global.location && global.location.origin ? global.location.origin : '') + '/login/';
        var res = await client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: redirectTo });
        if (res.error) return { ok: false, error: res.error.message };
        return { ok: true, mode: 'supabase' };
      } catch (err) {
        return { ok: false, error: err.message || 'Unable to send recovery email.' };
      }
    }
    return { ok: true, mode: 'local-demo' };
  }

  global.NDTSupabase = {
    isConfigured: isConfigured,
    getClient: getClient,
    signUp: signUp,
    signIn: signIn,
    signOut: signOut,
    resetPassword: resetPassword,
    getCurrentUser: getCurrentUser,
    updateUserProfile: updateUserProfile,
    updateBookingAction: updateBookingAction,
    saveBookingAndNotify: saveBookingAndNotify,
    getUserBookings: getUserBookings,
    buildWhatsAppText: buildWhatsAppText,
    buildWhatsAppUrl: buildWhatsAppUrl,
    refreshNav: renderNavAuth
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderNavAuth);
  } else {
    renderNavAuth();
  }
})(window);
