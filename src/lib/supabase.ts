import { createClient } from '@supabase/supabase-js';

// Strictly hardcoded to ensure it points to the iokcbcxmxaryoqioqfhz project
// where the 'media' bucket was just created.
export const supabaseUrl = 'https://iokcbcxmxaryoqioqfhz.supabase.co';
export const supabaseAnonKey = 'sb_publishable_kbs8eIasAmx4yoauqS6v7A_QAvq3rVh';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
