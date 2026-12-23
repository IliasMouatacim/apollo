import { createClient } from '@supabase/supabase-js';
import { supabaseUrl } from './supabase-url';

export { supabaseUrl };
export const supabaseAnonKey = 'sb_publishable_kbs8eIasAmx4yoauqS6v7A_QAvq3rVh';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
