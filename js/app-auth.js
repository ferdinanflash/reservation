/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 */
// ================= AUTH =================
// Footer info (president/guild name) and the staff/President login,
// logout, and session handling.
// Part of the app script, split out of the old single script.js.
// Load order matters: see the <script> tags in index.html.

async function loadFooterInfo() {
    const cachedPresident = localStorage.getItem('cached_president_name');
    const cachedGuild = localStorage.getItem('cached_guild_name');
    
    if (cachedPresident) {
        const elPres = document.getElementById('display-president-name');
        if (elPres) elPres.innerText = cachedPresident;
    }
    if (cachedGuild) {
        const elGuild = document.getElementById('display-guild-name');
        if (elGuild) elGuild.innerText = cachedGuild;
    }

    const client = getSupabase();
    if (!client) return;
    try {
        const { data, error } = await client
            .from('footer_settings')
            .select('president_name, guild_name')
            .eq('id', 'main')
            .single();
        
        if (data) {
            if (data.president_name) {
                const elPres = document.getElementById('display-president-name');
                if (elPres) elPres.innerText = data.president_name;
                localStorage.setItem('cached_president_name', data.president_name);
            }
            if (data.guild_name) {
                const elGuild = document.getElementById('display-guild-name');
                if (elGuild) elGuild.innerText = data.guild_name;
                localStorage.setItem('cached_guild_name', data.guild_name);
            }
        }
    } catch (err) {
        console.error("Error loading footer info from database:", err);
    }
}

// ================= PRESIDENT PANEL (President-only) =================
// Single entry point in the footer that groups the three President-only
// actions (Edit President Info, Theme Switcher, Finish SvS) behind one
// button + modal, instead of showing three separate buttons.
function openPresidentPanelModal() {
    if (!isAdmin) return;
    document.getElementById('president-panel-modal').classList.remove('hidden');
}

function closePresidentPanelModal() {
    document.getElementById('president-panel-modal').classList.add('hidden');
}

// Return from a President Panel submenu to the original menu without closing the panel.
function returnToPresidentPanel(modalId) {
    if (!isAdmin) return;
    const modal = modalId && document.getElementById(modalId);
    if (modal) modal.classList.add('hidden');
    openPresidentPanelModal();
}

// The SvS Record manager is a full-page view rather than a modal.
function presidentPanelReturnFromView(viewId) {
    const fromPresidentPanel = window.__svsRecordOpenedFromPresidentPanel === true;
    const view = viewId && document.getElementById(viewId);
    if (view) view.classList.add('hidden');
    if (typeof showMainMenu === 'function') showMainMenu();
    window.__svsRecordOpenedFromPresidentPanel = false;
    const backButton = document.querySelector('#svs-record-view .btn-back');
    if (backButton) {
        backButton.setAttribute('data-i18n', 'svsr_back_menu');
        if (typeof t === 'function') backButton.textContent = t('svsr_back_menu');
    }
    if (fromPresidentPanel && isAdmin) openPresidentPanelModal();
}

// Each wrapper closes the panel first, then opens the existing modal for
// that action — the underlying modals/logic are unchanged.
function presidentPanelOpenEditFooter() {
    closePresidentPanelModal();
    handleEditFooter();
}

function presidentPanelOpenThemeSwitcher() {
    closePresidentPanelModal();
    openThemeSwitcherModal();
}

function presidentPanelFinishSVS() {
    closePresidentPanelModal();
    handleFinishSVS();
}

// Opens the standalone SvS Record manager from the President Panel.
// Keep this wrapper in the always-loaded auth script so the inline panel
// action remains available even if the optional SvS Record module loads late.
function presidentPanelOpenSvSRecords() {
    if (!isAdmin) return;
    closePresidentPanelModal();
    window.__svsRecordOpenedFromPresidentPanel = true;
    const backButton = document.querySelector('#svs-record-view .btn-back');
    if (backButton) {
        backButton.setAttribute('data-i18n', 'btn_back_president_panel');
        if (typeof t === 'function') backButton.textContent = t('btn_back_president_panel');
    }
    if (typeof window.showSvSRecordMenu === 'function') {
        window.showSvSRecordMenu();
    } else {
        window.__svsRecordOpenedFromPresidentPanel = false;
        console.error('SvS Record module is not available. Check js/app-svs-record.js loading.');
        showToast(t('auth_svs_record_open_failed'), 'error');
    }
}

function presidentPanelOpenAnnouncement() {
    closePresidentPanelModal();
    openAnnouncementModal();
}

// ================= RESEARCH STATE DAY (President-only) =================
// Shared switch stored in theme_settings so every visitor sees the same D2/D5 buffs.
const RESEARCH_DAY_MODES = {
    standard: {
        d2Title: 'Vice President D2 (Tuesday)',
        d2Buff: 'Buff: +20% Research Speed',
        d5Title: 'Vice President D5 (Friday)',
        d5Buff: 'Buff: +10% Construction & Research Speed'
    },
    alternate: {
        d2Title: 'Vice President D2 (Tuesday)',
        d2Buff: 'Buff: +10% Construction & Research Speed',
        d5Title: 'Vice President D5 (Friday)',
        d5Buff: 'Buff: +20% Research Speed'
    }
};
let currentResearchDayMode = 'standard';
let researchDayModeLoaded = false;

function renderResearchDayMode() {
    const mode = RESEARCH_DAY_MODES[currentResearchDayMode] || RESEARCH_DAY_MODES.standard;
    const d2Title = document.getElementById('research-day-d2-title');
    const d2Buff = document.getElementById('research-day-d2-buff');
    const d5Title = document.getElementById('research-day-d5-title');
    const d5Buff = document.getElementById('research-day-d5-buff');
    if (d2Title) d2Title.textContent = mode.d2Title;
    if (d2Buff) d2Buff.textContent = mode.d2Buff;
    if (d5Title) d5Title.textContent = mode.d5Title;
    if (d5Buff) d5Buff.textContent = mode.d5Buff;
}

async function loadResearchDayMode() {
    const client = getSupabase();
    if (!client) return;
    try {
        const { data, error } = await client.from('theme_settings')
            .select('research_day_mode').eq('id', 'main').maybeSingle();
        if (error) throw error;
        currentResearchDayMode = data?.research_day_mode === 'alternate' ? 'alternate' : 'standard';
        researchDayModeLoaded = true;
        renderResearchDayMode();
    } catch (err) {
        console.error('Failed to load Research State Day setting:', err);
    }
}

async function presidentPanelToggleResearchDay() {
    if (!isAdmin) return;
    const client = getSupabase();
    if (!client) return;
    const button = document.getElementById('president-panel-research-day-btn');
    if (!researchDayModeLoaded) await loadResearchDayMode();
    const nextMode = currentResearchDayMode === 'standard' ? 'alternate' : 'standard';
    setButtonBusy(button, true, 'Updating...');
    try {
        const { error } = await client.from('theme_settings').upsert({
            id: 'main',
            research_day_mode: nextMode,
            updated_at: new Date().toISOString()
        }, { onConflict: 'id' });
        if (error) throw error;
        currentResearchDayMode = nextMode;
        researchDayModeLoaded = true;
        renderResearchDayMode();
        showToast('Research State Day updated for everyone.', 'success');
    } catch (err) {
        console.error('Failed to update Research State Day:', err);
        showToast('Failed to update Research State Day.', 'error');
    } finally {
        setButtonBusy(button, false);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    loadResearchDayMode();
    const client = getSupabase();
    if (client) {
        client.channel('research_state_day_changes')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'theme_settings' }, (payload) => {
                const mode = payload.new?.research_day_mode;
                if (mode === 'standard' || mode === 'alternate') {
                    currentResearchDayMode = mode;
                    researchDayModeLoaded = true;
                    renderResearchDayMode();
                }
            }).subscribe();
    }
});

// ================= ANNOUNCEMENT (President-only) =================
// Broadcasts a push notification to every player device that currently has
// notifications enabled — unlike the per-reservation pushes in
// app-notifications.js, this isn't tied to any single application_id.
// Delivered via the `send-announcement` Supabase Edge Function (deployed
// WITH JWT verification, unlike send-push-notification/redeem-giftcode: only
// a signed-in session — i.e. a logged-in President, since login is
// restricted to the President username — may trigger a broadcast).
function openAnnouncementModal() {
    if (!isAdmin) return;
    const titleInput = document.getElementById('announcement-title-input');
    const messageInput = document.getElementById('announcement-message-input');
    if (titleInput) titleInput.value = '';
    if (messageInput) messageInput.value = '';
    document.getElementById('announcement-modal').classList.remove('hidden');
}

function closeAnnouncementModal() {
    document.getElementById('announcement-modal').classList.add('hidden');
}

async function sendAnnouncement() {
    if (!isAdmin) return;

    const titleInput = document.getElementById('announcement-title-input');
    const messageInput = document.getElementById('announcement-message-input');
    const title = (titleInput?.value || '').trim();
    const message = (messageInput?.value || '').trim();

    if (!message) {
        showToast(t('toast_announcement_empty'), 'warning');
        return;
    }

    const client = getSupabase();
    if (!client) return;

    const sendBtn = document.getElementById('announcement-send-btn');
    setButtonBusy(sendBtn, true, t('btn_send_announcement'));

    try {
        const { data, error } = await client.functions.invoke('send-announcement', {
            body: { title, body: message }
        });

        if (error) throw error;

        const sentCount = Number(data?.sent || 0);
        if (sentCount > 0) {
            showToast(t('toast_announcement_success', { count: sentCount }), 'success');
            closeAnnouncementModal();
        } else {
            showToast(t('toast_announcement_none'), 'warning');
        }
    } catch (error) {
        // error.context is the raw Response for a FunctionsHttpError (a
        // non-2xx reply from the function itself, e.g. VAPID misconfigured
        // or a stale/expired session) — surface its message when present
        // instead of only ever showing the generic fallback toast.
        let detail = '';
        try {
            const context = error?.context;
            if (context && typeof context.clone === 'function') {
                const body = await context.clone().json();
                detail = body?.message || body?.error || '';
            }
        } catch (_) { /* response wasn't JSON — ignore */ }

        console.error('Failed to send announcement:', detail || error);
        showToast(detail ? `${t('toast_announcement_failed')} (${detail})` : t('toast_announcement_failed'), 'error');
    } finally {
        setButtonBusy(sendBtn, false);
    }
}

// Opens the custom modal for editing president/guild info (replacing
// two calls to the browser's built-in prompt(), which looked inconsistent).
function handleEditFooter() {
    if (!isAdmin) return;
    const currentName = document.getElementById('display-president-name').innerText;
    const currentGuild = document.getElementById('display-guild-name').innerText;

    document.getElementById('edit-footer-name').value = currentName === '...' ? '' : currentName;
    document.getElementById('edit-footer-guild').value = currentGuild === '...' ? '' : currentGuild;
    document.getElementById('edit-footer-modal').classList.remove('hidden');
}

function closeEditFooterModal() {
    document.getElementById('edit-footer-modal').classList.add('hidden');
}

async function saveEditFooter() {
    if (!isAdmin) return;

    const newName = document.getElementById('edit-footer-name').value.trim();
    const newGuild = document.getElementById('edit-footer-guild').value.trim();

    if (newName === "" || newGuild === "") {
        showToast(t("toast_name_guild_empty"), "warning");
        return;
    }

    const client = getSupabase();
    if (!client) return;

    const saveBtn = document.getElementById('edit-footer-save-btn');
    setButtonBusy(saveBtn, true, 'Saving...');

    try {
        const { error } = await client
            .from('footer_settings')
            .update({
                president_name: newName,
                guild_name: newGuild,
                updated_at: new Date().toISOString()
            })
            .eq('id', 'main');

        if (error) throw error;

        localStorage.setItem('cached_president_name', newName);
        localStorage.setItem('cached_guild_name', newGuild);
        loadFooterInfo();
        showToast(t("toast_president_updated"), "success");
        closeEditFooterModal();
    } catch (err) {
        console.error("Failed to update footer info:", err);
        const detail = err?.message || err?.error_description || JSON.stringify(err);
        showToast(t("toast_update_db_failed", { detail: detail }), "error");
    } finally {
        setButtonBusy(saveBtn, false);
    }
}

// ================= THEME SWITCHER (President-only) =================
// Lets the President force the seasonal banner theme (Halloween / Christmas / Valentine /
// plain fire) instead of waiting for the automatic date range.
// The choice is saved in the database (table theme_settings) through
// window.SVSSeasonalTheme (fire-banner.js), so it applies to EVERYONE who
// opens the page and updates open pages live via Supabase Realtime.
// Requires supabase_migration_theme_settings.sql to have been run once.
function openThemeSwitcherModal() {
    if (!isAdmin) return;
    refreshThemeSwitcherUI();
    document.getElementById('theme-switcher-modal').classList.remove('hidden');
    // Pull the latest value from the server in case it was changed elsewhere.
    if (window.SVSSeasonalTheme && window.SVSSeasonalTheme.refresh) {
        window.SVSSeasonalTheme.refresh();
    }
}

function closeThemeSwitcherModal() {
    document.getElementById('theme-switcher-modal').classList.add('hidden');
}

function refreshThemeSwitcherUI() {
    if (!window.SVSSeasonalTheme) return;
    // null override = "Auto" is the active selection.
    const current = window.SVSSeasonalTheme.getOverride() || 'auto';
    document.querySelectorAll('#theme-switcher-modal .theme-option-btn').forEach(function (btn) {
        btn.classList.toggle('is-active', btn.getAttribute('data-theme-value') === current);
    });
}

// Keep the modal's highlighted option in sync when the theme changes from
// the server (another President device changed it) or from this device.
document.addEventListener('svs-theme-changed', refreshThemeSwitcherUI);

async function selectSeasonalTheme(value) {
    if (!isAdmin || !window.SVSSeasonalTheme) return;
    const ok = await window.SVSSeasonalTheme.setTheme(value);
    refreshThemeSwitcherUI();
    if (ok) {
        showToast(t("toast_theme_updated"), "success");
    } else {
        showToast(t("toast_theme_update_failed"), "error");
    }
}

// ================= PRESIDENT LOGIN (Supabase Auth) =================
// Real authentication now happens on Supabase's servers via
// auth.signInWithPassword, which returns a verified session token. Access to
// write endpoints (reservation_slots, footer_settings, system_settings) must
// be enforced with Row Level Security policies tied to
// auth.role() = 'authenticated' — this client-side isAdmin flag is only used
// to show/hide UI, never to authorize writes.
function handleAdminLogin() {
    if (isAdmin) {
        handleStaffLogout();
        return;
    }
    document.getElementById('input-login-username').value = '';
    document.getElementById('input-login-password').value = '';
    document.getElementById('login-modal').classList.remove('hidden');
    document.getElementById('input-login-username').focus();
}

function closeLoginModal() {
    document.getElementById('login-modal').classList.add('hidden');
}

async function submitStaffLogin() {
    const client = getSupabase();
    if (!client) return;

    const username = document.getElementById('input-login-username').value.trim();
    const password = document.getElementById('input-login-password').value;

    if (!username || !password) {
        showToast(t("toast_enter_both"), "warning");
        return;
    }

    // This page is President-only — don't even attempt a sign-in for any
    // other staff username (idn/arx/vnx/zxc/cat/tal/etc.), so a valid staff
    // password never accidentally opens a real session here.
    if (!isPresidentUsername(username)) {
        showToast(t("toast_president_only"), "error");
        return;
    }

    const submitBtn = document.getElementById('login-submit-btn');
    setButtonBusy(submitBtn, true, 'Signing in...');

    const { data, error } = await client.auth.signInWithPassword({
        email: usernameToStaffEmail(username),
        password
    });

    setButtonBusy(submitBtn, false);

    if (error) {
        showToast(t("toast_login_failed"), "error");
        return;
    }

    applyAuthSession(data.session);
    closeLoginModal();
    showToast(t("toast_welcome_back"), "success");
}

async function handleStaffLogout() {
    const client = getSupabase();
    if (client) {
        await client.auth.signOut();
    }
    applyAuthSession(null);
    showToast(t("toast_logged_out"), "info");
}

