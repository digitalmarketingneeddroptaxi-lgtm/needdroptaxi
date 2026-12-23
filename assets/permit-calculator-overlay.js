/**
 * NDT Interstate Permit - Trip Fare Calculator Overlay
 * Intercepts Google Places to capture state info and injects
 * a permit charge row into the React-rendered fare breakdown.
 */
(function () {
  'use strict';

  /* ── State captured from Places autocomplete ── */
  var capturedStates = []; // [ { address, state }, ... ] in selection order

  /* ── Helpers ── */
  function fmt(n) {
    return String.fromCharCode(0x20B9) + Number(n).toLocaleString('en-IN');
  }

  function extractStateFromComponents(addressComponents) {
    if (!addressComponents) return '';
    var comp = addressComponents.find(function (c) {
      return c.types && c.types.indexOf('administrative_area_level_1') !== -1;
    });
    return comp ? comp.long_name : '';
  }

  /* ── Hook into Google Places ── */
  function hookPlaces() {
    if (!window.google || !window.google.maps || !window.google.maps.places) {
      setTimeout(hookPlaces, 400);
      return;
    }
    var proto = window.google.maps.places.Autocomplete.prototype;
    var orig  = proto.getPlace;
    if (proto.__ndtHooked) return;
    proto.__ndtHooked = true;
    proto.getPlace = function () {
      var place = orig.apply(this, arguments);
      if (place && place.address_components) {
        var state = extractStateFromComponents(place.address_components);
        capturedStates.push({ address: place.formatted_address || '', state: state });
        if (capturedStates.length > 10) capturedStates.shift();
        // Trigger overlay refresh after a short delay (React state update)
        setTimeout(refreshPermitOverlay, 600);
      }
      return place;
    };
  }

  /* ── Read pickup/destination state from captured Places calls ── */
  function getPickupAndDestinationState() {
    // The calculator hooks pickup first, destination second
    // We rely on the order of autocomplete selections
    if (capturedStates.length === 0) return { pickup: '', destination: '' };
    if (capturedStates.length === 1) return { pickup: capturedStates[0].state, destination: '' };

    // After 2+ selections, the last two are most recent pickup/drop
    // But user may change only one field, so we look at the DOM to reconcile
    var last = capturedStates[capturedStates.length - 1];
    var prev = capturedStates[capturedStates.length - 2];

    // Try to reconcile using DOM input values
    var inputs = document.querySelectorAll('input[type="text"]');
    var inputVals = [];
    inputs.forEach(function (inp) {
      if (inp.value && inp.value.length > 5) inputVals.push(inp.value.trim());
    });

    // Match captured addresses to input values
    var pickup = '';
    var destination = '';
    capturedStates.forEach(function (entry) {
      var matched = inputVals.some(function (v) {
        return entry.address && v && entry.address.indexOf(v.split(',')[0]) !== -1;
      });
      if (matched && !pickup) pickup = entry.state;
      else if (matched && !destination) destination = entry.state;
    });

    if (!pickup && prev) pickup = prev.state;
    if (!destination && last) destination = last.state;

    return { pickup: pickup, destination: destination };
  }

  /* ── Detect vehicle from DOM ── */
  function detectVehicle() {
    // Look for the active/selected vehicle button which typically has a distinct class
    // The calculator uses radio-like buttons for vehicle selection
    var candidates = document.querySelectorAll('button, [role="radio"], [data-state="checked"]');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      var text = el.textContent || '';
      var state = el.getAttribute('data-state') || el.getAttribute('aria-checked') || '';
      if (state === 'true' || state === 'checked' || el.classList.contains('selected') || el.classList.contains('active')) {
        if (/innova/i.test(text) || /crysta/i.test(text)) return 'Innova Crysta';
        if (/suv/i.test(text)) return 'SUV';
        if (/hatchback|sedan/i.test(text)) return 'Hatchback/Sedan';
      }
    }
    // Fallback: scan all visible vehicle-like text
    var allEls = document.querySelectorAll('button, label, div[class*="vehicle"], div[class*="Vehicle"]');
    for (var j = 0; j < allEls.length; j++) {
      var txt = allEls[j].textContent || '';
      var cls = (allEls[j].className || '').toLowerCase();
      if (cls.indexOf('active') !== -1 || cls.indexOf('select') !== -1 || cls.indexOf('check') !== -1) {
        if (/innova/i.test(txt)) return 'Innova Crysta';
        if (/suv/i.test(txt)) return 'SUV';
      }
    }
    return 'Hatchback/Sedan';
  }

  /* ── Find the fare breakdown container ── */
  function findFareContainer() {
    // The fare breakdown renders items like "Driver Bata", "Base Fare", "Estimated Total"
    var allDivs = document.querySelectorAll('div');
    for (var i = 0; i < allDivs.length; i++) {
      var el = allDivs[i];
      var text = el.textContent || '';
      if (text.indexOf('Driver Bata') !== -1 && text.indexOf('Base Fare') !== -1) {
        // Check it has the right number of children (not a giant container)
        if (el.children.length >= 3 && el.children.length <= 20) {
          return el;
        }
      }
    }
    return null;
  }

  /* ── Find or build the estimated total element ── */
  function findTotalElement(container) {
    if (!container) return null;
    var allEls = container.querySelectorAll('span, p, div');
    for (var i = allEls.length - 1; i >= 0; i--) {
      var el = allEls[i];
      var text = el.textContent || '';
      if (el.children.length === 0 && /[\u20b9\u0024]\s*[\d,]+/.test(text)) {
        var num = parseInt(text.replace(/[^\d]/g, ''), 10);
        if (!isNaN(num) && num > 100 && num < 999999) return el;
      }
    }
    return null;
  }

  /* ── Main: inject or update the permit row ── */
  var PERMIT_ROW_ID     = 'ndt-permit-row-calc';
  var lastPermitAmt     = 0;
  var lastOriginalTotal = 0;

  function refreshPermitOverlay() {
    if (!window.NDTPermit) return;

    var oldRow = document.getElementById(PERMIT_ROW_ID);

    // If React bundle already rendered the permit row natively in the breakdown
    var allLabels = document.querySelectorAll('span, p, div');
    var alreadyInReact = false;
    for (var i = 0; i < allLabels.length; i++) {
      if (allLabels[i].id !== PERMIT_ROW_ID && allLabels[i].textContent === 'Inter-State Permit') {
        alreadyInReact = true;
        break;
      }
    }
    if (alreadyInReact) {
      if (oldRow && oldRow.parentNode) oldRow.parentNode.removeChild(oldRow);
      return;
    }

    if (permitAmt <= 0) {
      if (oldRow) {
        // Restore original total
        if (lastOriginalTotal > 0) {
          var totalEl2 = document.getElementById('ndt-permit-total-calc');
          if (totalEl2) totalEl2.textContent = String.fromCharCode(0x20B9) + lastOriginalTotal.toLocaleString('en-IN');
        }
        oldRow.parentNode.removeChild(oldRow);
      }
      lastPermitAmt = 0;
      return;
    }

    if (permitAmt === lastPermitAmt && oldRow) return; // no change needed

    var container = findFareContainer();
    if (!container) return;

    // Remove old row before reinserting
    if (oldRow) oldRow.parentNode.removeChild(oldRow);

    // Build the permit row
    var permitRow = document.createElement('div');
    permitRow.id = PERMIT_ROW_ID;
    permitRow.style.cssText = 'display:flex;justify-content:space-between;align-items:flex-start;padding:8px 0;border-top:1px dashed #c7d2fe;margin-top:2px;';
    permitRow.innerHTML =
      '<div style="display:flex;align-items:flex-start;gap:8px;flex:1;">' +
        '<div style="width:32px;height:32px;border-radius:8px;background:#eef2ff;display:flex;align-items:center;justify-content:center;flex-shrink:0;">' +
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>' +
          '</svg>' +
        '</div>' +
        '<div>' +
          '<p style="font-size:0.875rem;font-weight:600;color:#1e1b4b;margin:0;">Inter-State Permit</p>' +
          '<p style="font-size:0.75rem;color:#6b7280;margin:2px 0 0;">' +
            window.NDTPermit.getPermitDestinationLabel(states.destination) + ' &mdash; one-time charge' +
          '</p>' +
        '</div>' +
      '</div>' +
      '<span id="ndt-permit-amt-calc" style="font-weight:700;color:#4f46e5;font-size:0.875rem;white-space:nowrap;padding-top:4px;">' +
        String.fromCharCode(0x20B9) + permitAmt.toLocaleString('en-IN') +
      '</span>';

    // Insert before the last child (which is usually the "Toll fees extra" note or totals row)
    var lastChild = container.lastElementChild;
    if (lastChild) {
      container.insertBefore(permitRow, lastChild);
    } else {
      container.appendChild(permitRow);
    }

    // Update the total — look for a "Total" heading with adjacent value
    // We look one level up from the container for the total section
    var parent = container.parentElement;
    if (parent) {
      var totalCandidates = parent.querySelectorAll('span, p, div');
      for (var k = totalCandidates.length - 1; k >= 0; k--) {
        var tel = totalCandidates[k];
        if (tel.children.length > 0) continue;
        var txt = tel.textContent || '';
        if (/[\u20b9]/.test(txt) && tel.id !== 'ndt-permit-amt-calc') {
          var num = parseInt(txt.replace(/[^\d]/g, ''), 10);
          if (!isNaN(num) && num > 100 && num < 999999 && num !== permitAmt) {
            if (lastPermitAmt > 0 && num === lastOriginalTotal + lastPermitAmt) {
              // Already updated, just adjust
              tel.setAttribute('id', 'ndt-permit-total-calc');
              tel.textContent = String.fromCharCode(0x20B9) + (lastOriginalTotal + permitAmt).toLocaleString('en-IN');
            } else {
              lastOriginalTotal = num;
              tel.setAttribute('id', 'ndt-permit-total-calc');
              tel.textContent = String.fromCharCode(0x20B9) + (num + permitAmt).toLocaleString('en-IN');
            }
            break;
          }
        }
      }
    }

    lastPermitAmt = permitAmt;
  }

  /* ── MutationObserver ── */
  var debounce = null;
  function scheduleRefresh() {
    clearTimeout(debounce);
    debounce = setTimeout(refreshPermitOverlay, 500);
  }

  function startObserver() {
    var root = document.getElementById('root') || document.body;
    var obs = new MutationObserver(function (muts) {
      var hasNew = muts.some(function (m) { return m.addedNodes.length > 0; });
      if (hasNew) scheduleRefresh();
    });
    obs.observe(root, { childList: true, subtree: true });
  }

  /* ── Boot ── */
  function boot() {
    hookPlaces();
    startObserver();
    document.addEventListener('click', scheduleRefresh, { passive: true });
    document.addEventListener('change', scheduleRefresh, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
