/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 */
// ================= EXTRAS =================
// Live clock, the "recently accepted reservation" banner, and the snow effect.
// Part of the app script, split out of the old single script.js.
// Load order matters: see the <script> tags in index.html.

// The LOCAL / UTC clock bar is only shown inside the Minister Reservation flow
// (the position list and the schedule page). On the main menu it stays hidden.
// A MutationObserver watches the views' "hidden" class, so it works no matter
// which function (or deep link) switches the views.
function setupClockVisibility() {
    const clockBar = document.getElementById('live-clock-container');
    const ministerView = document.getElementById('minister-reservation-view');
    const schedulePage = document.getElementById('schedule-page');
    if (!clockBar || !ministerView || !schedulePage) return;

    const sync = () => {
        const show = !ministerView.classList.contains('hidden') || !schedulePage.classList.contains('hidden');
        clockBar.classList.toggle('hidden', !show);
    };
    const observer = new MutationObserver(sync);
    [ministerView, schedulePage].forEach(el => observer.observe(el, { attributes: true, attributeFilter: ['class'] }));
    sync();
}

function startLiveClock() {
    setupClockVisibility();
    const localClockEl = document.getElementById('local-clock');
    const localLabelEl = document.getElementById('local-clock-label');
    const utcClockEl = document.getElementById('utc-clock');
    const timezoneSelect = document.getElementById('timezone');

    if (!localClockEl || !utcClockEl || !localLabelEl) return;

    setInterval(() => {
        const now = new Date();
        const utcHours = String(now.getUTCHours()).padStart(2, '0');
        const utcMinutes = String(now.getUTCMinutes()).padStart(2, '0');
        const utcSeconds = String(now.getUTCSeconds()).padStart(2, '0');
        utcClockEl.innerText = `${utcHours}:${utcMinutes}:${utcSeconds}`;

        const schedulePage = document.getElementById('schedule-page');
        const isScheduleVisible = schedulePage && !schedulePage.classList.contains('hidden');

        if (isScheduleVisible && timezoneSelect && timezoneSelect.value !== "") {
            const offset = parseFloat(timezoneSelect.value); 
            const utcTime = now.getTime() + (now.getTimezoneOffset() * 60000);
            const targetTime = new Date(utcTime + (3600000 * offset));

            const displayHours = String(targetTime.getHours()).padStart(2, '0');
            const displayMinutes = String(targetTime.getMinutes()).padStart(2, '0');
            const displaySeconds = String(targetTime.getSeconds()).padStart(2, '0');
            
            const sign = offset >= 0 ? "+" : "-";
            const absOffset = Math.abs(offset);
            const hours = Math.floor(absOffset); 
            const minutes = Math.round((absOffset - hours) * 60); 
            
            if (minutes > 0) {
                localLabelEl.innerText = `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:`;
            } else {
                localLabelEl.innerText = `UTC${sign}${String(hours).padStart(2, '0')}:`;
            }
            localClockEl.innerText = `${displayHours}:${displayMinutes}:${displaySeconds}`;
        } else {
            localLabelEl.innerText = t("local_label");
            localClockEl.innerText = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        }
    }, 1000);
}

// ================= ALLIANCE TEXT TAGS =================
// Resolve alliance from the authoritative troops_power roster by Player ID.
// Text-only labels keep the alliance immediately to the LEFT of each nickname.
const ALLIANCE_TEXT_TAGS = {
    ARX: { label: 'ARX', className: 'alliance-tag-arx' },
    IDN: { label: 'IDN', className: 'alliance-tag-idn' },
    ZXC: { label: 'ZXC', className: 'alliance-tag-zxc' },
    VNX: { label: 'VNX', className: 'alliance-tag-vnx' },
    CAT: { label: 'CAT', className: 'alliance-tag-cat' }
};
let allianceByGameId = new Map();
async function loadAllianceTagsForReservations(reservations) {
    const ids = [...new Set((reservations || []).map(row => String(row && row.game_id || '').trim()).filter(id => /^[0-9]{4,20}$/.test(id)))];
    const result = new Map();
    const client = getSupabase();
    if (!client || !ids.length) { allianceByGameId = result; return result; }
    for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await client.from('troops_power').select('game_id, alliance').in('game_id', ids.slice(i, i + 100));
        if (error) { console.warn('Could not resolve reservation alliances:', error); continue; }
        (data || []).forEach(row => {
            const id = String(row.game_id || '').trim();
            const alliance = String(row.alliance || '').trim().toUpperCase();
            if (id && ALLIANCE_TEXT_TAGS[alliance]) result.set(id, alliance);
        });
    }
    allianceByGameId = result;
    return result;
}
function allianceTextTagHtml(gameId, allianceMap = allianceByGameId) {
    const alliance = allianceMap && allianceMap.get(String(gameId || '').trim());
    const tag = alliance && ALLIANCE_TEXT_TAGS[alliance];
    if (!tag) return '';
    return '<span class="alliance-text-tag ' + tag.className + '" title="Alliance ' + tag.label + '" aria-label="Alliance ' + tag.label + '">' + tag.label + '</span>';
}
// ================= "RECENTLY ACCEPTED RESERVATION" BANNER =================
// Each accepted reservation can carry up to 8 different stat fields, but
// only some are relevant to a given position (see POSITION_CONFIG's
// hiddenFields) and only some were actually filled in by the applicant.
// getRarVisibleStats() narrows the pool down to "hidden for this position?
// no. + has a real value? yes." — exactly what's applicable and filled in.
// If more than 3 stats survive that filter, renderRarStats() rotates
// through them 3-at-a-time every 2-3 seconds instead of cramming them all
// into the row at once.
let recentAcceptRotationTimers = [];

const RAR_STAT_POOL = [
    { key: 'fire_crystal',         hideKey: 'fc',    icon: '🔥', color: '#3b82f6', style: 'bar',  labelKey: 'stat_fc' },
    { key: 'refined_fire_crystal', hideKey: 'rfc',   icon: '🔥', color: '#f59e0b', style: 'bar',  labelKey: 'stat_rfc' },
    { key: 'fire_crystal_shard',   hideKey: 'shard', icon: '💠', color: '#2dd4bf', style: 'dots', labelKey: 'stat_shard' },
    { key: 'general_speedup',      hideKey: null,    icon: '⚡', color: '#a78bfa', style: 'bar',  labelKey: 'stat_general' },
    { key: 'construction_speedup', hideKey: 'const', icon: '🏗️', color: '#f472b6', style: 'bar',  labelKey: 'stat_const' },
    { key: 'research_speedup',     hideKey: 'res',   icon: '🔬', color: '#38bdf8', style: 'bar',  labelKey: 'stat_research' },
    { key: 'training_speedup',     hideKey: 'train', icon: '🏋️', color: '#fb923c', style: 'bar',  labelKey: 'stat_train' }
];

// Furnace level is shown inline next to the player's name ("Test 2 (FC 9)"),
// not as one of the rotating stat badges below — so it's kept out of
// RAR_STAT_POOL entirely and rendered separately in loadRecentAccepts().
function buildRarFurnaceLabel(item) {
    const level = String(item.furnace_level || '').trim();
    return level ? `<span class="rar-furnace">${furnaceIconHtml(level, 'furnace-badge-sm')}</span>` : '';
}

// Returns only the stats that are (a) not hidden for this app's position and
// (b) actually have a value — "hanya menampilkan sesuai isian pada posisinya".
function getRarVisibleStats(item) {
    const hidden = getPositionConfig(item.position).hiddenFields || [];
    return RAR_STAT_POOL.filter(stat => {
        if (stat.hideKey && hidden.includes(stat.hideKey)) return false;
        return (parseInt(item[stat.key], 10) || 0) > 0;
    }).map(stat => ({ ...stat, value: item[stat.key] }));
}

function buildRarStatHtml(stat) {
    const value = parseInt(stat.value, 10) || 0;
    const label = `${statIconHtml(stat.key) || stat.icon} ${t(stat.labelKey)}`;
    const indicator = stat.style === 'dots'
        ? `<div class="rar-stat-dots">${[0, 1, 2].map(() => `<span class="rar-dot-on" style="color:${stat.color}; background:${stat.color};"></span>`).join('')}</div>`
        : `<div class="rar-stat-bar"><span style="background:${stat.color};"></span></div>`;
    return `<div class="rar-stat">
        <div class="rar-stat-line"><span class="rar-stat-label">${label}</span><span class="rar-stat-value">${value}</span></div>
        ${indicator}
    </div>`;
}

// Renders a card's stat area. 3 or fewer applicable stats -> show them all,
// no animation. More than 3 -> rotate through 3-item groups (wrapping
// around so every group is always full) every 2-3s with a short fade.
function renderRarStats(container, stats) {
    if (!container) return;
    if (stats.length <= 3) {
        container.innerHTML = stats.map(buildRarStatHtml).join('');
        return;
    }

    const groups = [];
    for (let i = 0; i < stats.length; i += 3) {
        let group = stats.slice(i, i + 3);
        if (group.length < 3) group = group.concat(stats.slice(0, 3 - group.length));
        groups.push(group);
    }

    let groupIndex = 0;
    const renderGroup = () => { container.innerHTML = groups[groupIndex].map(buildRarStatHtml).join(''); };
    renderGroup();

    const scheduleNext = () => {
        const delay = 2000 + Math.random() * 1000; // 2-3 detik
        const timerId = setTimeout(() => {
            container.classList.add('rar-fade');
            setTimeout(() => {
                groupIndex = (groupIndex + 1) % groups.length;
                renderGroup();
                container.classList.remove('rar-fade');
            }, 300);
            scheduleNext();
        }, delay);
        recentAcceptRotationTimers.push(timerId);
    };
    scheduleNext();
}

// Compact role icon tags for the four minister positions shown in the recent-accepted feed.
function recentAcceptedPositionTag(position) {
    const tags = {
        'Vice President D1': { label: 'VP D1', icon: '👑', className: 'rar-tag-vp-d1' },
        'Vice President D2': { label: 'VP D2', icon: '👑', className: 'rar-tag-vp-d2' },
        'Minister of Education D4': { label: 'EDU D4', icon: '🎓', className: 'rar-tag-edu-d4' },
        'Vice President D5': { label: 'VP D5', icon: '👑', className: 'rar-tag-vp-d5' }
    };
    const tag = tags[position];
    if (!tag) return `<span class="rar-pos">[${escapeHtml(position || t('label_unknown'))}]</span>`;
    return `<span class="rar-position-tag ${tag.className}"><span class="rar-position-icon" aria-hidden="true">${tag.icon}</span><span>${tag.label}</span></span>`;
}

async function loadRecentAccepts() {
    const logListEl = document.getElementById('recent-log-list');
    if (!logListEl) return;
    const client = getSupabase();
    if (!client) return;

    // Old rotation timers point at DOM nodes that are about to be thrown
    // away below — clear them first so they don't keep firing on nothing.
    recentAcceptRotationTimers.forEach(clearTimeout);
    recentAcceptRotationTimers = [];

    try {
        const { data, error } = await client
            .from('reservation_slots')
            .select('game_id, nickname, position, time_slot, updated_at, furnace_level, fire_crystal, refined_fire_crystal, fire_crystal_shard, general_speedup, construction_speedup, research_speedup, training_speedup')
            .eq('status', 'Accepted')
            .not('nickname', 'is', null)
            .neq('nickname', '')
            .order('updated_at', { ascending: false })
            .limit(20);

        if (error) throw error;
        try { await loadAllianceTagsForReservations(data || []); }
        catch (allianceError) { console.warn('Alliance tag lookup skipped:', allianceError); }
        if (!data || data.length === 0) {
            logListEl.innerHTML = `<div class="log-item-empty">${t("log_empty")}</div>`;
            return;
        }
        logListEl.innerHTML = '';
        data.forEach(item => {
            const shortPos = item.position ? translatePositionShort(item.position) : t('label_unknown');
            const card = document.createElement('div');
            card.className = 'rar-card';
            card.innerHTML = `
                <div class="rar-info">
                    <div class="rar-name">${allianceTextTagHtml(item.game_id)}${typeof nicknameHtml === 'function' ? nicknameHtml(item.nickname, 24) : escapeHtml(capZalgo(item.nickname))} ${buildRarFurnaceLabel(item)}</div>
                    ${recentAcceptedPositionTag(item.position)}
                </div>
                <div class="rar-right">
                    <div class="rar-top"><span class="rar-check"><img class="check-icon" src="images/check.svg" alt="" width="20" height="20" decoding="async" draggable="false"></span><span class="rar-time">${escapeHtml(item.time_slot)} UTC</span></div>
                    <div class="rar-stats"></div>
                </div>
            `;
            logListEl.appendChild(card);
            renderRarStats(card.querySelector('.rar-stats'), getRarVisibleStats(item));
        });
    } catch (err) { console.error("Failed to load recent accepts:", err); }
}

// ================= CHRISTMAS ORNAMENT FALL EFFECT =================
// The falling decorations are created only while the Christmas theme is active.
// Switching to any other theme immediately clears them.
function createChristmasOrnamentEffect() {
    const container = document.getElementById('snow-container');
    if (!container) return;

    if (!document.body.classList.contains('christmas-theme')) {
        container.querySelectorAll('.christmas-fall-item').forEach(item => item.remove());
        return;
    }

    const maxOrnaments = 18;
    if (container.querySelectorAll('.christmas-fall-item').length >= maxOrnaments) return;

    const ornament = document.createElement('span');
    ornament.className = 'christmas-fall-item';
    const kinds = ['bauble', 'bauble', 'bauble', 'star', 'bell'];
    const colors = ['red', 'gold', 'green'];
    ornament.dataset.kind = kinds[Math.floor(Math.random() * kinds.length)];
    ornament.dataset.color = colors[Math.floor(Math.random() * colors.length)];
    ornament.style.left = Math.random() * 100 + 'vw';
    ornament.style.setProperty('--ornament-size', (11 + Math.random() * 10) + 'px');

    const duration = 11 + Math.random() * 8;
    ornament.style.setProperty('--ornament-duration', duration + 's');
    ornament.style.setProperty('--ornament-sway', (18 + Math.random() * 38) + 'px');
    ornament.style.opacity = (0.58 + Math.random() * 0.34).toFixed(2);

    container.appendChild(ornament);
    window.setTimeout(() => ornament.remove(), duration * 1000 + 300);
}
setInterval(createChristmasOrnamentEffect, 650);
document.addEventListener('svs-theme-changed', event => {
    if (event.detail && event.detail.theme !== 'christmas') {
        const container = document.getElementById('snow-container');
        if (container) container.querySelectorAll('.christmas-fall-item').forEach(item => item.remove());
    }
});
// ======================================================

// ================= REDEEM CODE MODAL =================
// "Redeem Code" navbar button -> popup modal with a real Player ID check +
// gift code form. Both actions call the `redeem-giftcode` Supabase Edge
// Function (supabase/functions/redeem-giftcode/index.ts), which in turn
// calls Century Games' own wos-giftcode-api.centurygame.com server-side
// (the browser can't call it directly: that API only accepts requests from
// wos-giftcode.centurygame.com itself, and every request must be signed
// with a secret we don't want to ship in this file).
let redeemModalTrigger = null;
const REDEEM_STATE_ID = '3475'; // shown in the disabled State field; also hardcoded server-side as the redeem kingdom id

function setRedeemStatus(elId, message, type) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.textContent = message || '';
    el.classList.remove('is-success', 'is-error', 'is-visible');
    if (message) {
        el.classList.add('is-visible');
        if (type) el.classList.add(type === 'success' ? 'is-success' : 'is-error');
    }
}

async function invokeGiftCodeApi(payload) {
    const client = getSupabase();
    if (!client) throw new Error('no-supabase-client');
    const { data, error } = await client.functions.invoke('redeem-giftcode', { body: payload });
    if (error) throw error;
    return data; // { ok, status, data: <Century Games response> }
}

// Century Games' response shape isn't publicly documented, so this maps the
// known message strings and otherwise falls back to showing their raw `msg`
// rather than a wrong-sounding generic error.
function redeemUpstreamIsSuccess(upstream) {
    if (!upstream || typeof upstream !== 'object') return false;
    // Fail closed: HTTP 200 / err_code 0 alone does not prove a claim succeeded.
    // Only an explicit success message from Century Games counts as redeemed.
    const msg = String(upstream.msg ?? upstream.message ?? '').trim().toUpperCase();
    return msg === 'SUCCESS' || msg === 'SUCCESS.';
}

// Century Games occasionally answers with a plain `{ msg: "Timeout" }` (their
// gift_code endpoint upstream call timing out). That's not a real result for
// the FID either way, so it's handled separately from redeemMessageKeyFor
// below and retried instead of being shown as an error.
function redeemUpstreamMessage(upstream) {
    if (!upstream || typeof upstream !== 'object') return '';
    const nested = upstream.data && typeof upstream.data === 'object' ? upstream.data : {};
    return String(upstream.msg ?? upstream.message ?? nested.msg ?? nested.message ?? '').trim();
}

function redeemUpstreamIsTimeout(upstream) {
    const msg = redeemUpstreamMessage(upstream).toUpperCase();
    // Real reply is "TIMEOUT RETRY." (err_code 40004); plain "Timeout" also kept.
    return msg.startsWith('TIMEOUT');
}

// Rate limits may be returned by Century Games while the Edge Function itself returns HTTP 200.
function redeemIsRateLimited(result, upstream) {
    const status = Number(result && result.status);
    const msg = redeemUpstreamMessage(upstream).toUpperCase();
    return status === 429
        || Number(upstream && (upstream.status ?? upstream.http_status)) === 429
        || /TOO MANY ATTEMPTS|TOO MANY REQUESTS|RATE.?LIMIT|HTTP.?429/.test(msg);
}

// "USER INFO ERROR" = Player ID doesn't exist. The edge function deletes it
// from troops_power and reports back via `removed` in the response.
function redeemUpstreamIsUserInfoError(upstream) {
    const msg = String((upstream && upstream.msg) || '').trim().toUpperCase();
    return msg.startsWith('USER INFO ERROR');
}

function redeemMessageKeyFor(upstream) {
    const msg = String((upstream && upstream.msg) || '').trim().toUpperCase().replace(/[.]+$/, '');
    const errCode = Number(upstream && upstream.err_code);
    // Century Games uses 40011 for SAME TYPE EXCHANGE. Treat it as an
    // account-level already-exchanged result, never as a successful claim.
    if (errCode === 40011 || msg === 'SAME TYPE EXCHANGE' || msg === 'RECEIVED') {
        return 'redeem_already_used';
    }
    const map = {
        'CDK NOT FOUND': 'redeem_code_invalid',
        'NOT FOUND': 'redeem_code_invalid',
        'TIME ERROR': 'redeem_code_expired',
        'USAGE LIMIT': 'redeem_code_usage_limit',
        'USED': 'redeem_code_usage_limit',
    };
    return map[msg] || null;
}

// These two upstream messages mean the *code itself* is bad (wrong/unknown
// code, or expired) rather than something specific to one FID — every
// remaining FID in the batch would fail the exact same way. So once one of
// these comes back, the rest of the batch is skipped instead of firing
// requests that can't possibly succeed, to avoid hammering the server (and
// Century Games' own rate limit) for nothing.
function redeemCodeIsFatalForBatch(upstream) {
    const msg = String((upstream && upstream.msg) || '').trim().toUpperCase();
    return ['CDK NOT FOUND', 'CDK NOT FOUND.', 'NOT FOUND', 'TIME ERROR', 'TIME ERROR.'].includes(msg);
}

// Parses the FID textarea: one ID per line (commas/spaces also accepted),
// de-duplicated, keeping first-seen order.
function parseRedeemFidList(raw) {
    const seen = new Set();
    const out = [];
    for (const piece of String(raw || '').split(/[\s,]+/)) {
        const fid = piece.trim();
        if (!fid) continue;
        if (!/^[0-9]{4,20}$/.test(fid)) continue;
        if (seen.has(fid)) continue;
        seen.add(fid);
        out.push(fid);
    }
    return out;
}

// Player names come from the `troops_power` table (same table the alliance
// quick-load reads). They are fetched once per submit, BEFORE any redeem call,
// because an ID that answers USER INFO ERROR gets deleted from that table.
const REDEEM_NAME_COLUMNS = ['nickname'];
let redeemNameByFid = new Map();

function pickRedeemName(row) {
    for (const col of REDEEM_NAME_COLUMNS) {
        const v = row && row[col];
        if (v !== undefined && v !== null && String(v).trim()) {
            const name = String(v).trim();
            return typeof capZalgo === 'function' ? capZalgo(name) : name;
        }
    }
    return '';
}

async function loadRedeemNames(fids) {
    redeemNameByFid = new Map();
    const client = getSupabase();
    if (!client) return;
    for (let i = 0; i < fids.length; i += 100) {
        const chunk = fids.slice(i, i + 100);
        try {
            const { data, error } = await client.from('troops_power').select('game_id, nickname').in('game_id', chunk);
            if (error) throw error;
            for (const row of (data || [])) {
                const fid = String(row.game_id ?? '').trim();
                const name = pickRedeemName(row);
                if (fid && name && !redeemNameByFid.has(fid)) redeemNameByFid.set(fid, name);
            }
        } catch (e) {
            console.error('loadRedeemNames failed', e);
        }
    }
}

function renderRedeemResultList(rows) {
    const list = document.getElementById('redeem-result-list');
    if (!list) return;
    list.innerHTML = '';
    for (const row of rows) {
        const li = document.createElement('li');
        li.className = `redeem-result-row is-${row.status}`;
        const name = redeemNameByFid.get(row.fid);
        li.textContent = name ? `${name} — ${row.message}` : `${row.fid} — ${row.message}`;
        list.appendChild(li);
    }
}

// A short pause between requests so a batch of FIDs doesn't hammer Century
// Games' API (their gift_code endpoint reported a "x-ratelimit-limit: 30"
// header) or trip an anti-bot rate check.
const REDEEM_BATCH_DELAY_MS = 2200;
const REDEEM_TIMEOUT_RETRY_DELAY_MS = 2000;
const REDEEM_RATE_LIMIT_RETRY_DELAYS_MS = [10000, 20000, 30000, 45000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Calls invokeGiftCodeApi for a single FID, and if the upstream reply is a
// "Timeout" (see redeemUpstreamIsTimeout), waits 2s and retries the exact
// same FID again — indefinitely — until a non-timeout response comes back.
// `onRetry` lets the caller update the on-screen status row while this waits.
async function redeemWithTimeoutRetry(fid, cdk, onRetry) {
    let rateLimitRetries = 0;
    for (;;) {
        const result = await invokeGiftCodeApi({ action: 'redeem', fid, cdk });
        const upstream = (result && result.data) || {};
        if (redeemUpstreamIsTimeout(upstream)) {
            if (onRetry) onRetry('timeout', REDEEM_TIMEOUT_RETRY_DELAY_MS / 1000);
            await sleep(REDEEM_TIMEOUT_RETRY_DELAY_MS);
            continue;
        }
        if (!redeemIsRateLimited(result, upstream)) return result;
        if (rateLimitRetries >= REDEEM_RATE_LIMIT_RETRY_DELAYS_MS.length) return result;
        const delay = REDEEM_RATE_LIMIT_RETRY_DELAYS_MS[rateLimitRetries++];
        if (onRetry) onRetry('rate_limit', Math.ceil(delay / 1000));
        await sleep(delay);
    }
}

async function submitRedeemCode() {
    const fidInput = document.getElementById('redeem-fid-input');
    const codeInput = document.getElementById('redeem-code-input');
    const submitBtn = document.getElementById('redeem-submit-btn');
    const cdk = (codeInput?.value || '').trim();
    const fids = parseRedeemFidList(fidInput?.value);

    setRedeemStatus('redeem-result-status', '', null);
    renderRedeemResultList([]);

    if (fids.length === 0) {
        setRedeemStatus('redeem-result-status', t('redeem_fid_invalid'), 'error');
        return;
    }
    if (!cdk) {
        setRedeemStatus('redeem-result-status', t('redeem_code_required'), 'error');
        return;
    }

    setButtonBusy(submitBtn, true, t('redeem_redeeming'));
    await loadRedeemNames(fids);
    const rows = fids.map((fid) => ({ fid, status: 'pending', message: t('redeem_pending') }));
    renderRedeemResultList(rows);

    for (let i = 0; i < fids.length; i++) {
        const fid = fids[i];
        setRedeemStatus(
            'redeem-result-status',
            t('redeem_batch_progress', { current: i + 1, total: fids.length }),
            null,
        );
        try {
            const result = await redeemWithTimeoutRetry(fid, cdk, (retryType, seconds) => {
                rows[i] = {
                    fid,
                    status: 'pending',
                    message: retryType === 'rate_limit'
                        ? t('redeem_retrying_rate_limit', { seconds })
                        : t('redeem_retrying_timeout'),
                };
                renderRedeemResultList(rows);
            });
            const upstream = (result && result.data) || {};
            if (!result?.ok || !redeemUpstreamIsSuccess(upstream)) {
                // Diagnostic only: never log Player IDs, gift codes, tokens, or raw payloads.
                console.warn('[redeem] non-success response', {
                    edgeOk: result?.ok === true,
                    upstreamStatus: Number(result?.status) || null,
                    upstreamHttpStatus: Number(upstream?.status ?? upstream?.http_status) || null,
                    errCode: upstream?.err_code ?? upstream?.code ?? null,
                    message: redeemUpstreamMessage(upstream).slice(0, 120) || null,
                });
            }
            if (redeemIsRateLimited(result, upstream)) {
                const rateLimitMessage = t('redeem_rate_limited');
                rows[i] = { fid, status: 'error', message: rateLimitMessage };
                for (let j = i + 1; j < fids.length; j++) {
                    rows[j] = { fid: fids[j], status: 'skipped', message: rateLimitMessage };
                }
                renderRedeemResultList(rows);
                setRedeemStatus('redeem-result-status', t('redeem_batch_stopped', {
                    message: rateLimitMessage,
                    checked: i + 1,
                    total: fids.length,
                }), 'error');
                setButtonBusy(submitBtn, false);
                return;
            }
            if (result.ok && redeemUpstreamIsSuccess(upstream) && !redeemUpstreamIsUserInfoError(upstream) && !redeemMessageKeyFor(upstream)) {
                rows[i] = { fid, status: 'success', message: t('redeem_success') };
            } else if (redeemUpstreamIsUserInfoError(upstream)) {
                rows[i] = {
                    fid,
                    status: 'error',
                    message: result.removed ? t('redeem_user_removed') : t('redeem_user_remove_failed'),
                };
            } else {
                const key = redeemMessageKeyFor(upstream);
                const message = key ? t(key) : (upstream.msg ? t('redeem_server_said', { msg: escapeHtml(upstream.msg) }) : t('redeem_generic_error'));
                // "Already used" isn't really a failure for this FID (the
                // account already has the reward), so mark it distinctly.
                rows[i] = { fid, status: key === 'redeem_already_used' ? 'info' : 'error', message };

                // Code is invalid/expired: every FID after this one would
                // get the exact same answer, so stop the batch here instead
                // of burning through the rest of the list for nothing.
                if (redeemCodeIsFatalForBatch(upstream)) {
                    for (let j = i + 1; j < fids.length; j++) {
                        rows[j] = { fid: fids[j], status: 'skipped', message: t('redeem_skipped') };
                    }
                    renderRedeemResultList(rows);
                    setRedeemStatus('redeem-result-status', t('redeem_batch_stopped', { message, checked: i + 1, total: fids.length }), 'error');
                    setButtonBusy(submitBtn, false);
                    return;
                }
            }
        } catch (e) {
            console.error('submitRedeemCode failed for fid', fid, e);
            rows[i] = { fid, status: 'error', message: t('redeem_generic_error') };
        }
        renderRedeemResultList(rows);
        if (i < fids.length - 1) await sleep(REDEEM_BATCH_DELAY_MS);
    }

    const successCount = rows.filter((r) => r.status === 'success').length;
    setRedeemStatus('redeem-result-status', t('redeem_batch_done', { success: successCount, total: fids.length }), 'success');
    setButtonBusy(submitBtn, false);
}

function resetRedeemForm() {
    const fidInput = document.getElementById('redeem-fid-input');
    const codeInput = document.getElementById('redeem-code-input');
    if (fidInput) fidInput.value = '';
    if (codeInput) codeInput.value = '';
    setRedeemStatus('redeem-result-status', '', null);
    renderRedeemResultList([]);
    setRedeemAllianceStatus('', null);
    setActiveAllianceLoadButton(null);
}

// ================= PREMIUM ALLIANCE REDEEM =================
// Reads every Player ID (`game_id`) straight from Supabase's `troops_power`
// table for the chosen alliance (ARX / IDN / ZXC / VNX / CAT) and drops
// them into the FID textarea, so staff can redeem a code for a whole
// alliance in one go instead of copy-pasting IDs by hand. Same Supabase
// project/table the 3475 Battle Events (tal) site uses for its own
// leaderboard — nothing to deploy here, it's shared backend.

function setRedeemAllianceStatus(message, type) {
    const el = document.getElementById('redeem-alliance-status');
    if (!el) return;
    el.textContent = message || '';
    el.classList.remove('is-success', 'is-error');
    if (type) el.classList.add(type === 'success' ? 'is-success' : 'is-error');
}

function setActiveAllianceLoadButton(activeBtn) {
    document.querySelectorAll('#redeem-alliance-quickload .btn-alliance-load').forEach((btn) => {
        btn.classList.toggle('is-active', btn === activeBtn);
    });
}

function setAllianceLoadButtonsBusy(isBusy) {
    document.querySelectorAll('#redeem-alliance-quickload .btn-alliance-load').forEach((btn) => {
        btn.disabled = isBusy;
    });
}

async function loadAllianceFidsForRedeem(allianceCode, buttonEl) {
    const fidInput = document.getElementById('redeem-fid-input');
    if (!fidInput) return;

    const client = getSupabase();
    if (!client) {
        setRedeemAllianceStatus(t('redeem_alliance_no_db'), 'error');
        return;
    }

    setAllianceLoadButtonsBusy(true);
    setActiveAllianceLoadButton(buttonEl || null);
    setRedeemAllianceStatus(t('redeem_alliance_loading', { alliance: allianceCode }), null);

    try {
        const { data, error } = await client
            .from('troops_power')
            .select('game_id')
            .eq('alliance', allianceCode);

        if (error) throw error;

        // De-dupe and drop anything that isn't a real ID (blank/malformed
        // rows), keeping first-seen order, same rule as parseRedeemFidList.
        const seen = new Set();
        const fids = [];
        for (const row of (data || [])) {
            const fid = String(row.game_id ?? '').trim();
            if (!fid || seen.has(fid)) continue;
            seen.add(fid);
            fids.push(fid);
        }

        if (fids.length === 0) {
            fidInput.value = '';
            setRedeemAllianceStatus(t('redeem_alliance_empty', { alliance: allianceCode }), 'error');
            return;
        }

        fidInput.value = fids.join('\n');
        setRedeemAllianceStatus(t('redeem_alliance_loaded', { count: fids.length, alliance: allianceCode }), 'success');
    } catch (e) {
        console.error('loadAllianceFidsForRedeem failed for alliance', allianceCode, e);
        setRedeemAllianceStatus(t('redeem_alliance_load_failed', { alliance: allianceCode }), 'error');
    } finally {
        setAllianceLoadButtonsBusy(false);
    }
}

function openRedeemModal() {
    const modal = document.getElementById('redeem-modal');
    if (!modal) return;

    redeemModalTrigger = document.activeElement;
    resetRedeemForm();

    modal.classList.remove('hidden');
    document.body.classList.add('redeem-modal-open');

    // Do not autofocus form fields: on mobile this would open the on-screen keyboard
    // immediately when the Redeem Code modal is opened. Users can tap a field when ready.
}

function closeRedeemModal() {
    const modal = document.getElementById('redeem-modal');
    if (!modal || modal.classList.contains('hidden')) return;

    modal.classList.add('hidden');
    document.body.classList.remove('redeem-modal-open');

    if (redeemModalTrigger && typeof redeemModalTrigger.focus === 'function') {
        redeemModalTrigger.focus();
    }
    redeemModalTrigger = null;
}

(function initRedeemModal() {
    const modal = document.getElementById('redeem-modal');
    if (!modal) return;

    // Close on Escape
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
            closeRedeemModal();
        }
    });

    // Close when the dark backdrop is clicked. Requiring the press to start
    // on the backdrop too avoids closing when someone drags a text selection
    // out of the modal and releases the mouse outside it.
    let pressStartedOnBackdrop = false;
    modal.addEventListener('mousedown', (event) => {
        pressStartedOnBackdrop = (event.target === modal);
    });
    modal.addEventListener('click', (event) => {
        if (event.target === modal && pressStartedOnBackdrop) closeRedeemModal();
        pressStartedOnBackdrop = false;
    });
})();
// ======================================================


// ================= DONATE MODAL =================
// "Donate" navbar menu item -> popup with a click-to-copy donation ID.
let donateModalTrigger = null;
const DONATE_ID = '581651105';
const DISCORD_USERNAME = '_ferdinan';

function openDonateModal() {
    const modal = document.getElementById('donate-modal');
    if (!modal) return;
    donateModalTrigger = document.activeElement;
    const hint = document.getElementById('donate-copy-hint');
    if (hint) hint.textContent = t('donate_copy_hint');
    const discordHint = document.getElementById('donate-discord-hint');
    if (discordHint) discordHint.textContent = t('donate_copy_hint');
    modal.classList.remove('hidden');
    document.body.classList.add('redeem-modal-open');
}

function closeDonateModal() {
    const modal = document.getElementById('donate-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    document.body.classList.remove('redeem-modal-open');
    if (donateModalTrigger && typeof donateModalTrigger.focus === 'function') donateModalTrigger.focus();
    donateModalTrigger = null;
}

async function copyTextToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (e) {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return ok;
        } catch (e2) { return false; }
    }
}

function showCopyHint(hintId, ok) {
    const hint = document.getElementById(hintId);
    if (!hint) return;
    hint.textContent = ok ? t('donate_copied') : t('donate_copy_failed');
    setTimeout(() => { hint.textContent = t('donate_copy_hint'); }, 2000);
}

async function copyDonateId() {
    showCopyHint('donate-copy-hint', await copyTextToClipboard(DONATE_ID));
}

async function copyDiscordUsername() {
    showCopyHint('donate-discord-hint', await copyTextToClipboard(DISCORD_USERNAME));
}

(function initDonateModal() {
    const modal = document.getElementById('donate-modal');
    if (!modal) return;
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !modal.classList.contains('hidden')) closeDonateModal();
    });
    let pressStartedOnBackdrop = false;
    modal.addEventListener('mousedown', (event) => { pressStartedOnBackdrop = (event.target === modal); });
    modal.addEventListener('click', (event) => {
        if (event.target === modal && pressStartedOnBackdrop) closeDonateModal();
        pressStartedOnBackdrop = false;
    });
})();


// ================= WHAT'S NEW MODAL =================
// "What's New?" navbar menu item -> popup listing the latest features and fixes.
// The text lives in lang.js (keys whatsnew_*); edit those and the list in index.html on each release.
let whatsNewModalTrigger = null;

function openWhatsNewModal() {
    const modal = document.getElementById('whatsnew-modal');
    if (!modal) return;
    whatsNewModalTrigger = document.activeElement;
    modal.classList.remove('hidden');
    document.body.classList.add('redeem-modal-open');
}

function closeWhatsNewModal() {
    const modal = document.getElementById('whatsnew-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    document.body.classList.remove('redeem-modal-open');
    if (whatsNewModalTrigger && typeof whatsNewModalTrigger.focus === 'function') whatsNewModalTrigger.focus();
    whatsNewModalTrigger = null;
}

(function initWhatsNewModal() {
    const modal = document.getElementById('whatsnew-modal');
    if (!modal) return;
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !modal.classList.contains('hidden')) closeWhatsNewModal();
    });
    let pressStartedOnBackdrop = false;
    modal.addEventListener('mousedown', (event) => { pressStartedOnBackdrop = (event.target === modal); });
    modal.addEventListener('click', (event) => {
        if (event.target === modal && pressStartedOnBackdrop) closeWhatsNewModal();
        pressStartedOnBackdrop = false;
    });
})();


// Keep the small account counter in sync with manual entry and alliance quick-load.
(function initRedeemAccountCounter() {
    const fidInput = document.getElementById('redeem-fid-input');
    const count = document.getElementById('redeem-fid-count');
    if (!fidInput || !count) return;
    const update = () => {
        const parsed = typeof parseRedeemFidList === 'function'
            ? parseRedeemFidList(fidInput.value)
            : [...new Set(fidInput.value.split(/[\s,;]+/).map(v => v.trim()).filter(Boolean))];
        count.textContent = String(parsed.length);
    };
    fidInput.addEventListener('input', update);
    const originalLoad = window.loadAllianceFidsForRedeem;
    if (typeof originalLoad === 'function') {
        window.loadAllianceFidsForRedeem = async function (...args) {
            const result = await originalLoad.apply(this, args);
            update();
            return result;
        };
    }
    const originalReset = window.resetRedeemForm;
    if (typeof originalReset === 'function') {
        window.resetRedeemForm = function (...args) {
            const result = originalReset.apply(this, args);
            update();
            return result;
        };
    }
    update();
})();
