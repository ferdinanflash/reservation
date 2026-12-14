-- 3475 SOURCE OWNERSHIP | Copyright (c) 2026 Ferdinan | https://3475.web.id
-- Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.

-- Add the New Year 2027 theme to the President Theme Switcher.
-- Run once in Supabase SQL Editor.

ALTER TABLE public.theme_settings
    DROP CONSTRAINT IF EXISTS theme_settings_theme_override_check;

ALTER TABLE public.theme_settings
    ADD CONSTRAINT theme_settings_theme_override_check
    CHECK (theme_override IN (
        'auto', 'halloween', 'christmas', 'valentine', 'cny', 'eid',
        'midautumn', 'bluefire', 'thanksgiving', 'newyear', 'none'
    ));
