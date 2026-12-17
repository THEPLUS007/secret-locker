import {createClient} from '@supabase/supabase-js';
// Only public Supabase configuration, validated at build time. SDK manages PKCE,
// OAuth callback, session storage and refresh. Never substitute a service key.
export const client=createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,{auth:{flowType:'pkce',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
