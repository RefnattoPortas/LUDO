import { createClient } from '@supabase/supabase-js';

// New Project: https://supabase.com/dashboard/project/ebujbtckuqiidxdnjpgl
export const SUPABASE_URL = 'https://ebujbtckuqiidxdnjpgl.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_ZgG1kV-reMXnCClN6eW1bw_Wp93APF4';

/**
 * True when the device reports an active network connection. Browser/WebView
 * implementations can occasionally report a false positive (e.g. connected to
 * a Wi-Fi router with no internet), so callers must still handle request
 * failures gracefully.
 */
export function isNetworkAvailable() {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine !== false;
}

let client = null;

/**
 * Creates the Supabase client lazily. Importing this module (or starting an
 * offline match against the AI / local multiplayer) must never touch the
 * network or initialize auth/realtime sessions.
 */
export function getSupabase() {
    if (!client) {
        client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false
            }
        });
    }
    return client;
}

// Keep the existing `supabase.from(...)` / `supabase.channel(...)` API while
// deferring client creation until the first actual online call.
export const supabase = new Proxy({}, {
    get(_target, property) {
        const instance = getSupabase();
        const value = instance[property];
        return typeof value === 'function' ? value.bind(instance) : value;
    }
});
