/**
 * Need Drop Taxi - Supabase & Notification Configuration
 *
 * Fill in your Supabase Project URL and Anon Key from:
 * Supabase Dashboard -> Project Settings -> API
 */
(function (global) {
  'use strict';

  global.NDT_CONFIG = Object.assign(
    {
      SUPABASE_URL: 'https://phiacghehrvycwsqftlj.supabase.co',
      SUPABASE_ANON_KEY: 'sb_publishable_IugxUajb_85lN6gKtFc9iA_A7q36hKd',
      EDGE_FUNCTION_NAME: 'send-booking-notifications',
      ADMIN_EMAIL: 'contact@needdroptaxi.com',
      ADMIN_PHONE: '+918778495957',
      ADMIN_WHATSAPP: '918778495957'
    },
    global.NDT_CONFIG || {}
  );
})(window);
