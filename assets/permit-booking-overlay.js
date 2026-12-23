/**
 * NDT Interstate Permit - Booking Form & Review-Booking Overlay
 *
 * Reads trip data from localStorage (searchData / selectedCab),
 * calculates the interstate permit charge, and injects it into the
 * React-rendered fare breakdown on the booking form and review page.
 *
 * Also patches the "Pay Advance" / "Pay Full" button amounts so the
 * displayed payment total includes the permit charge.
 */
(function () {
  'use strict';

  /* ── Helpers ── */
  function fmt(n) { return String.fromCharCode(0x20B9) + Number(n).toLocaleString('en-IN'); }

  function extractStateFromAddress(addr) {
    if (!addr) return '';
    var knownStates = ['Kerala', 'Pondicherry', 'Puducherry', 'Andhra Pradesh', 'Karnataka', 'Tamil Nadu', 'Telangana', 'Goa'];
    for (var i = 0; i < knownStates.length; i++) {
      if (addr.indexOf(knownStates[i]) !== -1) return knownStates[i];
    }
    var parts = addr.split(',').map(function (s) { return s.trim(); });
    var indiaIdx = -1;
    for (var j = 0; j < parts.length; j++) {
      if (/^india$/i.test(parts[j])) { indiaIdx = j; break; }
    }
    if (indiaIdx > 0) return parts[indiaIdx - 1];
    if (parts.length >= 2) return parts[parts.length - 2];
    return '';
  }

  /* ── Read trip data from localStorage ── */
  function getTripData() {
    var result = { pickupState: '', destinationState: '', vehicle: '', tripType: 'oneway' };
    try {
      var searchRaw = localStorage.getItem('searchData');
      var cabRaw    = localStorage.getItem('selectedCab');
      if (!searchRaw && !cabRaw) return result;

      var search = searchRaw ? JSON.parse(searchRaw) : null;
      var cab    = cabRaw    ? JSON.parse(cabRaw)    : null;

      var pickup = '';
      var drop   = '';
      var type   = 'oneway';
      var veh    = '';

      if (search) {
        pickup = search.pickupLocation || search.from || '';
        drop   = search.dropLocation  || search.to   || '';
        type   = search.tripType || 'oneway';
      }
      if (cab && cab.searchData) {
        if (!pickup) pickup = cab.searchData.pickupLocation || '';
        if (!drop)   drop   = cab.searchData.dropLocation  || '';
        if (!type || type === 'oneway') type = cab.searchData.tripType || 'oneway';
      }
      if (cab) {
        veh = cab.type || cab.name || cab.model || '';
      }

      result.pickup           = pickup;
      result.drop             = drop;
      result.pickupState      = pickup;
      result.destinationState = drop;
      result.vehicle          = veh;
      result.tripType         = type;
    } catch (e) {}
    return result;
  }

  /* ── Build the permit row HTML ── */
  function buildPermitRowHTML(permitAmt, destState) {
    var label = (window.NDTPermit && window.NDTPermit.getPermitDestinationLabel)
      ? window.NDTPermit.getPermitDestinationLabel(destState)
      : destState;
    return (
      '<div id="ndt-permit-row-booking" style="display:flex;justify-content:space-between;align-items:flex-start;padding:6px 0;border-top:1px dashed #c7d2fe;margin-top:4px;">' +
        '<span style="display:flex;align-items:flex-start;gap:8px;font-size:0.875rem;color:#374151;">' +
          '<span style="flex-shrink:0;margin-top:1px;">' +
            '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>' +
            '</svg>' +
          '</span>' +
          '<span>' +
            '<span style="font-weight:600;color:#1e1b4b;display:block;">Inter-State Permit</span>' +
            '<span style="font-size:0.7rem;color:#6b7280;">' + label + ' &mdash; one-time</span>' +
          '</span>' +
        '</span>' +
        '<span style="font-weight:700;color:#4f46e5;font-size:0.875rem;white-space:nowrap;padding-top:2px;">' + fmt(permitAmt) + '</span>' +
      '</div>'
    );
  }

  /* ── State tracker ── */
  var _lastPermitAmt = 0;

  /* ── Main injection function ── */
  function injectPermitRow() {
    if (!window.NDTPermit) return;

    // If React bundle already rendered the native Inter-State Permit row, do not duplicate
    var nativePermitRow = (function() {
      var indigos = document.querySelectorAll('.text-indigo-700');
      for (var i = 0; i < indigos.length; i++) {
        if ((indigos[i].textContent || '').indexOf('Inter-State Permit') !== -1) return indigos[i];
      }
      return null;
    })();
    if (nativePermitRow) {
      var oldRow = document.getElementById('ndt-permit-row-booking');
      if (oldRow && oldRow.parentNode) oldRow.parentNode.removeChild(oldRow);
      return;
    }

    var trip = getTripData();
    var permitAmt = window.NDTPermit.calculateInterstatePermit(
      trip.pickupState,
      trip.destinationState,
      trip.vehicle,
      trip.tripType
    );

    // Remove existing row if present
    var existingRow = document.getElementById('ndt-permit-row-booking');
    if (existingRow) {
      // Revert total patches if permit is now 0 or changed
      if (permitAmt !== _lastPermitAmt) {
        revertTotalPatch(_lastPermitAmt);
        existingRow.parentNode.removeChild(existingRow);
        existingRow = null;
      } else {
        return; // Same amount, nothing to do
      }
    }

    if (permitAmt <= 0) {
      _lastPermitAmt = 0;
      return;
    }

    // ── Find the fare breakdown container ──
    // The booking form renders "Base Fare" in a fare breakdown section
    var container = findFareContainer();
    if (!container) return;

    // Build and insert row before the last child (usually a divider/note)
    var tempDiv = document.createElement('div');
    tempDiv.innerHTML = buildPermitRowHTML(permitAmt, trip.destinationState);
    var permitRow = tempDiv.firstElementChild;

    // Insert before the last element (typically "Total" row or note)
    var lastEl = container.lastElementChild;
    if (lastEl) {
      container.insertBefore(permitRow, lastEl);
    } else {
      container.appendChild(permitRow);
    }

    _lastPermitAmt = permitAmt;

    // ── Patch total amount displays ──
    patchTotals(permitAmt);
  }

  function findFareContainer() {
    // Strategy 1: Find the specific "space-y-3 mb-4" container used by review-booking Fare Details panel
    var spacers = document.querySelectorAll('.space-y-3.mb-4, .space-y-2');
    for (var s = 0; s < spacers.length; s++) {
      var sp = spacers[s];
      if ((sp.textContent || '').indexOf('Base Fare') !== -1 && sp.offsetParent !== null) {
        return sp;
      }
    }
    // Strategy 2: Find any div with Base Fare + Driver Charges (innermost matching element)
    var allDivs = document.querySelectorAll('div');
    var best = null;
    for (var i = 0; i < allDivs.length; i++) {
      var el = allDivs[i];
      var text = el.textContent || '';
      if (text.indexOf('Base Fare') !== -1 &&
          text.indexOf('Driver') !== -1 &&
          el.children.length >= 2 &&
          el.children.length <= 20 &&
          el.offsetParent !== null) {
        // Prefer the most specific (innermost) element
        if (!best || el.contains(best) === false) best = el;
      }
    }
    return best;
  }

  function patchTotals(permitAmt) {
    // Find "Total" / "Estimated Total" / "Grand Total" value elements
    // and update them to include the permit charge
    var rupeePat = /^\s*[\u20b9\u0024]?\s*([\d,]+)\s*$/;
    var allEls = document.querySelectorAll('p, span, div, h2, h3, h4, button');

    for (var i = 0; i < allEls.length; i++) {
      var el = allEls[i];
      if (el.children.length > 0) continue;
      if (el.id === 'ndt-permit-row-booking') continue;

      var txt = (el.textContent || '').trim();
      var m = txt.match(rupeePat);
      if (!m) {
        // Check for button pattern: "PAY ₹4960 & BOOK"
        var btnM = txt.match(/PAY\s+[\u20b9\u0024]([\d,]+)\s*&\s*BOOK/i);
        if (btnM) {
          var val2 = parseInt(btnM[1].replace(/,/g, ''), 10);
          if (!isNaN(val2) && !el.getAttribute('data-ndt-orig')) {
            el.setAttribute('data-ndt-orig', String(val2));
            el.textContent = 'PAY \u20b9' + (val2 + permitAmt).toLocaleString('en-IN') + ' & BOOK';
          }
        }
        continue;
      }

      var val = parseInt(m[1].replace(/,/g, ''), 10);
      if (isNaN(val) || val < 100 || val > 999999) continue;

      // Only patch elements near a "Total" label (parent should contain "Total")
      var parent = el.parentElement;
      var parentTxt = parent ? (parent.textContent || '') : '';
      if (!/total|grand|payable|amount/i.test(parentTxt)) continue;

      // Don't double-patch
      if (el.getAttribute('data-ndt-orig')) continue;

      el.setAttribute('data-ndt-orig', String(val));
      el.textContent = fmt(val + permitAmt);
    }
  }

  function revertTotalPatch(oldPermitAmt) {
    var patched = document.querySelectorAll('[data-ndt-orig]');
    for (var i = 0; i < patched.length; i++) {
      var el = patched[i];
      var orig = parseInt(el.getAttribute('data-ndt-orig') || '0', 10);
      if (!isNaN(orig)) {
        // Restore button text if applicable
        var curTxt = (el.textContent || '').trim();
        if (/PAY\s+/i.test(curTxt) && /BOOK/i.test(curTxt)) {
          el.textContent = 'PAY \u20b9' + orig.toLocaleString('en-IN') + ' & BOOK';
        } else {
          el.textContent = fmt(orig);
        }
      }
      el.removeAttribute('data-ndt-orig');
    }
  }

  /* ── MutationObserver: watch for fare breakdown to appear ── */
  var debounce = null;
  function scheduleInject() {
    clearTimeout(debounce);
    debounce = setTimeout(injectPermitRow, 500);
  }

  function startObserver() {
    var root = document.getElementById('root') || document.body;
    var obs  = new MutationObserver(function (muts) {
      var hasNew = muts.some(function (m) { return m.addedNodes.length > 0; });
      if (hasNew) scheduleInject();
    });
    obs.observe(root, { childList: true, subtree: true });
  }

  /* ── Boot ── */
  function boot() {
    startObserver();
    // Also trigger on storage changes (user picks different cab)
    window.addEventListener('storage', scheduleInject, { passive: true });
    document.addEventListener('click', scheduleInject, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
