-- State 3475: shared Research State Day switch.
-- Run once in Supabase SQL Editor before deploying the frontend update.
ALTER TABLE public.theme_settings
    ADD COLUMN IF NOT EXISTS research_day_mode text NOT NULL DEFAULT 'standard'
    CHECK (research_day_mode IN ('standard', 'alternate'));

UPDATE public.theme_settings
SET research_day_mode = COALESCE(research_day_mode, 'standard')
WHERE id = 'main';

-- Existing theme_settings RLS policies and Realtime publication are reused.
