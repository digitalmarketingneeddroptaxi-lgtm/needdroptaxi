/**
 * Need Drop Taxi - Interstate Permit Charge Module
 * Centralised pricing and calculation helpers shared by the
 * Trip Fare Calculator and the Taxi Booking Form.
 * Permit is a one-time charge per booking regardless of trip type.
 */
(function (global) {
  'use strict';

  var INTERSTATE_PERMIT_CHARGES = {
    kerala:          { hatchback_sedan: 600,  suv: 1000, innova_crysta: 2500 },
    pondicherry:     { hatchback_sedan: 400,  suv: 850,  innova_crysta: 850  },
    andhra_pradesh:  { hatchback_sedan: 450,  suv: 750,  innova_crysta: 2150 },
    karnataka:       { hatchback_sedan: 300,  suv: 700,  innova_crysta: 1000 }
  };

  var STATE_ALIASES = {
    'kerala':          'kerala',
    'pondicherry':     'pondicherry',
    'puducherry':      'pondicherry',
    'pondy':           'pondicherry',
    'andhra pradesh':  'andhra_pradesh',
    'andhra':          'andhra_pradesh',
    'ap':              'andhra_pradesh',
    'karnataka':       'karnataka',
    'tamil nadu':      'tamil_nadu',
    'tamilnadu':       'tamil_nadu',
    'tn':              'tamil_nadu',
    'telangana':       'telangana',
    'goa':             'goa'
  };

  var KNOWN_CITIES = {
    // Tamil Nadu
    'chennai': 'tamil_nadu', 'coimbatore': 'tamil_nadu', 'madurai': 'tamil_nadu',
    'trichy': 'tamil_nadu', 'tiruchirappalli': 'tamil_nadu', 'salem': 'tamil_nadu',
    'tiruppur': 'tamil_nadu', 'tirupur': 'tamil_nadu', 'erode': 'tamil_nadu',
    'vellore': 'tamil_nadu', 'tirunelveli': 'tamil_nadu', 'thoothukudi': 'tamil_nadu',
    'tuticorin': 'tamil_nadu', 'dindigul': 'tamil_nadu', 'thanjavur': 'tamil_nadu',
    'tanjore': 'tamil_nadu', 'nagercoil': 'tamil_nadu', 'kanchipuram': 'tamil_nadu',
    'hosur': 'tamil_nadu', 'cuddalore': 'tamil_nadu', 'kumbakonam': 'tamil_nadu',
    'tiruvannamalai': 'tamil_nadu', 'pollachi': 'tamil_nadu', 'ooty': 'tamil_nadu',
    'udhagamandalam': 'tamil_nadu', 'kodaikanal': 'tamil_nadu', 'karur': 'tamil_nadu',
    'namakkal': 'tamil_nadu', 'dharmapuri': 'tamil_nadu', 'krishnagiri': 'tamil_nadu',
    'villupuram': 'tamil_nadu', 'chengalpattu': 'tamil_nadu', 'tambaram': 'tamil_nadu',
    'kanyakumari': 'tamil_nadu', 'rameshwaram': 'tamil_nadu', 'ramnad': 'tamil_nadu',
    'sivakasi': 'tamil_nadu', 'virudhunagar': 'tamil_nadu', 'theni': 'tamil_nadu',
    'pudukkottai': 'tamil_nadu', 'nagapattinam': 'tamil_nadu', 'ariyalur': 'tamil_nadu',
    'perambalur': 'tamil_nadu', 'ranipet': 'tamil_nadu', 'tirupattur': 'tamil_nadu',
    'tenkasi': 'tamil_nadu', 'kallakurichi': 'tamil_nadu', 'mayiladuthurai': 'tamil_nadu',
    'chrompet': 'tamil_nadu', 'guindy': 'tamil_nadu', 'koyambedu': 'tamil_nadu',
    'velachery': 'tamil_nadu', 'porur': 'tamil_nadu', 'avadi': 'tamil_nadu',

    // Karnataka
    'bangalore': 'karnataka', 'bengaluru': 'karnataka', 'mysore': 'karnataka',
    'mysuru': 'karnataka', 'mangalore': 'karnataka', 'mangaluru': 'karnataka',
    'hubli': 'karnataka', 'hubballi': 'karnataka', 'belgaum': 'karnataka',
    'belagavi': 'karnataka', 'shimoga': 'karnataka', 'shivamogga': 'karnataka',
    'davangere': 'karnataka', 'bellary': 'karnataka', 'ballari': 'karnataka',
    'gulbarga': 'karnataka', 'kalaburagi': 'karnataka', 'udupi': 'karnataka',
    'coorg': 'karnataka', 'madikeri': 'karnataka', 'chikmagalur': 'karnataka',
    'chikkamagaluru': 'karnataka', 'hassan': 'karnataka', 'tumkur': 'karnataka',
    'tumakuru': 'karnataka', 'kolar': 'karnataka', 'bidar': 'karnataka',
    'hospet': 'karnataka', 'hosapete': 'karnataka', 'dharwad': 'karnataka',

    // Kerala
    'kochi': 'kerala', 'cochin': 'kerala', 'ernakulam': 'kerala',
    'trivandrum': 'kerala', 'thiruvananthapuram': 'kerala', 'calicut': 'kerala',
    'kozhikode': 'kerala', 'munnar': 'kerala', 'alappuzha': 'kerala',
    'alleppey': 'kerala', 'wayanad': 'kerala', 'palakkad': 'kerala',
    'palghat': 'kerala', 'thrissur': 'kerala', 'trichur': 'kerala',
    'kottayam': 'kerala', 'kollam': 'kerala', 'quilon': 'kerala',
    'kannur': 'kerala', 'cannatore': 'kerala', 'malappuram': 'kerala',
    'kasaragod': 'kerala', 'pathanamthitta': 'kerala', 'idukki': 'kerala',
    'kumarakom': 'kerala', 'varkala': 'kerala', 'kovalam': 'kerala',
    'guruvayur': 'kerala', 'thekkady': 'kerala', 'periyar': 'kerala',

    // Pondicherry / Puducherry
    'pondicherry': 'pondicherry', 'puducherry': 'pondicherry', 'pondy': 'pondicherry',
    'auroville': 'pondicherry', 'karaikal': 'pondicherry', 'mahe': 'pondicherry',
    'yanam': 'pondicherry',

    // Andhra Pradesh
    'ongole': 'andhra_pradesh', 'tirupati': 'andhra_pradesh', 'nellore': 'andhra_pradesh',
    'vijayawada': 'andhra_pradesh', 'visakhapatnam': 'andhra_pradesh', 'vizag': 'andhra_pradesh',
    'guntur': 'andhra_pradesh', 'kurnool': 'andhra_pradesh', 'rajahmundry': 'andhra_pradesh',
    'kakinada': 'andhra_pradesh', 'kadapa': 'andhra_pradesh', 'cuddapah': 'andhra_pradesh',
    'anantapur': 'andhra_pradesh', 'chittoor': 'andhra_pradesh', 'eluru': 'andhra_pradesh',
    'vizianagaram': 'andhra_pradesh', 'machilipatnam': 'andhra_pradesh', 'srikakulam': 'andhra_pradesh',
    'bhimavaram': 'andhra_pradesh', 'proddatur': 'andhra_pradesh', 'nandyal': 'andhra_pradesh',
    'madanapalle': 'andhra_pradesh',

    // Telangana
    'hyderabad': 'telangana', 'secunderabad': 'telangana', 'warangal': 'telangana',
    'nizamabad': 'telangana', 'karimnagar': 'telangana', 'khammam': 'telangana'
  };

  var DESTINATION_LABELS = {
    kerala:         'Kerala',
    pondicherry:    'Pondicherry / Puducherry',
    andhra_pradesh: 'Andhra Pradesh',
    karnataka:      'Karnataka'
  };

  function resolveState(input, isPickup) {
    if (!input) return isPickup ? 'tamil_nadu' : null;
    var s = String(input).toLowerCase().trim();

    // Check direct state names / aliases
    if (s.indexOf('tamil nadu') !== -1 || s.indexOf('tamilnadu') !== -1) return 'tamil_nadu';
    if (s.indexOf('kerala') !== -1) return 'kerala';
    if (s.indexOf('karnataka') !== -1) return 'karnataka';
    if (s.indexOf('andhra') !== -1) return 'andhra_pradesh';
    if (s.indexOf('pondicherry') !== -1 || s.indexOf('puducherry') !== -1 || s.indexOf('pondy') !== -1) return 'pondicherry';
    if (s.indexOf('telangana') !== -1) return 'telangana';
    if (s.indexOf('goa') !== -1) return 'goa';

    // Check known cities
    for (var city in KNOWN_CITIES) {
      if (s.indexOf(city) !== -1) {
        return KNOWN_CITIES[city];
      }
    }

    // Check comma parts (e.g. "..., <State>, India")
    var parts = s.split(',').map(function (p) { return p.trim(); });
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i].replace(/\d+/g, '').trim();
      if (seg in STATE_ALIASES) return STATE_ALIASES[seg];
    }

    // Default for pickup on Need Drop Taxi (exclusively TN based)
    return isPickup ? 'tamil_nadu' : null;
  }

  function normaliseState(raw) {
    return resolveState(raw, false);
  }

  function normaliseVehicle(raw) {
    if (!raw) return 'hatchback_sedan';
    var key = String(raw).toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    if (key.indexOf('innova') !== -1 || key.indexOf('crysta') !== -1) return 'innova_crysta';
    if (key.indexOf('suv') !== -1 || key.indexOf('muv') !== -1 || key.indexOf('ertiga') !== -1 || key.indexOf('xylo') !== -1 || key.indexOf('6seater') !== -1) return 'suv';
    return 'hatchback_sedan';
  }

  function calculateInterstatePermit(pickupInput, destinationInput, vehicle, bookingType) {
    var pickup      = resolveState(pickupInput, true);
    var destination = resolveState(destinationInput, false);
    var veh         = normaliseVehicle(vehicle);

    // No interstate permit for travel within Tamil Nadu
    if (pickup !== 'tamil_nadu') return 0;
    if (!destination || destination === 'tamil_nadu') return 0;
    if (bookingType === 'hourly' && !destination) return 0;

    var charges = INTERSTATE_PERMIT_CHARGES[destination];
    if (!charges) return 0;
    return charges[veh] || 0;
  }

  function calculateBookingFare(opts) {
    var baseFare     = opts.baseFare || 0;
    var otherCharges = opts.otherCharges || 0;
    var bookingType  = opts.bookingType || 'oneway';
    var permitCharge = calculateInterstatePermit(opts.pickupState || opts.from || opts.pickupLocation, opts.destinationState || opts.to || opts.dropLocation, opts.vehicle, bookingType);
    return {
      baseFare: baseFare,
      permitCharge: permitCharge,
      otherCharges: otherCharges,
      bookingType: bookingType,
      totalFare: baseFare + permitCharge + otherCharges
    };
  }

  function getPermitDestinationLabel(destinationState) {
    var key = resolveState(destinationState, false);
    return DESTINATION_LABELS[key] || destinationState;
  }

  function extractStateFromAddress(address) {
    var st = resolveState(address, false);
    if (st) {
      return DESTINATION_LABELS[st] || (st === 'tamil_nadu' ? 'Tamil Nadu' : st);
    }
    return '';
  }

  global.NDTPermit = {
    calculateInterstatePermit: calculateInterstatePermit,
    calculateBookingFare:      calculateBookingFare,
    normaliseState:            normaliseState,
    resolveState:              resolveState,
    normaliseVehicle:          normaliseVehicle,
    getPermitDestinationLabel: getPermitDestinationLabel,
    extractStateFromAddress:   extractStateFromAddress,
    CHARGES:                   INTERSTATE_PERMIT_CHARGES
  };

})(typeof window !== 'undefined' ? window : this);
