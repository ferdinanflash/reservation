/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 */
// ================= SCHEDULE =================
// Position/schedule screens: timezone detection, loading applications,
// and rendering the time-slot table.
// Part of the app script, split out of the old single script.js.
// Load order matters: see the <script> tags in index.html.

function showMinisterReservationMenu() {
    document.getElementById('main-menu-view').classList.add('hidden');
    const enemies = document.getElementById('svs-enemies-view');
    if (enemies) enemies.classList.add('hidden');
    document.getElementById('svs-record-view')?.classList.add('hidden');
    document.getElementById('minister-reservation-view').classList.remove('hidden');
}

function showMainMenu() {
    // Schedule navigation hides the whole positions-page parent. Restore that
    // parent first, then show Home and hide every sibling subview.
    const positionsPage = document.getElementById('positions-page');
    positionsPage?.classList.remove('hidden');

    ['minister-reservation-view', 'schedule-page',
     'svs-enemies-view', 'svs-record-view'].forEach(id => {
        document.getElementById(id)?.classList.add('hidden');
    });

    document.getElementById('main-menu-view')?.classList.remove('hidden');
}

function showSchedule(positionName) {
    currentPosition = positionName;
    currentHowToUseNotes = '';
    howToUseNotesLoaded = false;
    document.getElementById('positions-page').classList.add('hidden');
    document.getElementById('schedule-page').classList.remove('hidden');
    document.getElementById('selected-title').innerText = translatePositionName(positionName);
    detectAndSetTimezone();
    
    checkReservationStatus().then(() => {
        loadApplications();
    });
}

function detectAndSetTimezone() {
    const selector = document.getElementById('timezone');
    if (!selector) return;
    selector.innerHTML = "";

    const tzLabels = {
        "-12": "Kwajalein", "-11": "Midway Island", "-10": "Hawaii", "-9": "Alaska", 
        "-8": "Pacific Time", "-7": "Mountain Time", "-6": "Central Time", 
        "-5": "Eastern Time", "-4": "Atlantic Time", "-3.5": "Newfoundland", 
        "-3": "Buenos Aires", "-2": "Mid-Atlantic", "-1": "Azores", 
        "0": "GMT / UTC", "1": "Berlin, Paris", "2": "Cairo, Johannesburg", 
        "3": "Moscow, Nairobi", "3.5": "Tehran", "4": "Dubai", 
        "4.5": "Kabul", "5": "Karachi", "5.5": "New Delhi", 
        "5.75": "Kathmandu", "6": "Dhaka", "6.5": "Yangon", 
        "7": "Jakarta, WIB", "8": "Singapore, WITA", "9": "Tokyo, WIT", 
        "9.5": "Darwin", "10": "Sydney", "10.5": "Lord Howe",
        "11": "Solomon Is.", "11.5": "Norfolk Is.", "12": "Auckland, Fiji", 
        "12.75": "Chatham Is.", "13": "Tonga", "14": "Kiritimati"
    };

    const offsets = [
        -12, -11, -10, -9, -8, -7, -6, -5, -4, -3.5, -3, -2, -1, 0, 
        1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.75, 13, 14
    ];

    const userOffsetMinutes = new Date().getTimezoneOffset();
    const userOffsetHours = parseFloat((-(userOffsetMinutes / 60)).toFixed(2));
    let exactMatchFound = false;

    offsets.forEach(offset => {
        const option = document.createElement('option');
        option.value = offset;
        const sign = offset >= 0 ? "+" : "-";
        const absOffset = Math.abs(offset);
        const hours = Math.floor(absOffset);
        const minutes = Math.round((absOffset % 1) * 60);
        const timeString = `UTC ${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        const label = tzLabels[String(offset)] ? ` (${tzLabels[String(offset)]})` : "";
        option.text = `${timeString}${label}`;

        if (Math.abs(offset - userOffsetHours) < 0.1) {
            option.selected = true;
            exactMatchFound = true;
        }
        selector.add(option);
    });

    if (!exactMatchFound) {
        const sign = userOffsetHours >= 0 ? "+" : "-";
        const absOffset = Math.abs(userOffsetHours);
        const hours = Math.floor(absOffset);
        const minutes = Math.round((absOffset % 1) * 60);
        const customOption = document.createElement('option');
        customOption.value = userOffsetHours;
        customOption.text = `UTC ${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} (Your Location)`;
        customOption.selected = true;
        selector.insertBefore(customOption, selector.firstChild);
    }
}

function showPositions() {
    document.getElementById('schedule-page').classList.add('hidden');
    document.getElementById('positions-page').classList.remove('hidden');
}

// ---- Reload control -------------------------------------------------------
// loadApplications() used to be fired by many sources at once (realtime events,
// auth events, the user's own actions, guest notifications) and every call wiped
// the table with a spinner, so the schedule flickered and out-of-order responses
// could overwrite newer data. Now:
//   - realtime / auth / notification triggers go through requestApplicationsReload()
//     (debounced, and skipped while the schedule page is not open)
//   - the spinner only shows on the first load or when the position changes;
//     later refreshes swap the data in place without blanking the table
//   - only the newest request is allowed to update the table (loadSeq)
let applicationsLoadSeq = 0;
let applicationsLoadedPosition = null;
let applicationsReloadTimer = null;

function isSchedulePageOpen() {
    const page = document.getElementById('schedule-page');
    return !!page && !page.classList.contains('hidden');
}

function requestApplicationsReload(delay) {
    if (!isSchedulePageOpen()) return;
    clearTimeout(applicationsReloadTimer);
    applicationsReloadTimer = setTimeout(() => {
        applicationsReloadTimer = null;
        if (isSchedulePageOpen()) loadApplications();
    }, typeof delay === 'number' ? delay : 400);
}

async function loadApplications() {
    const client = getSupabase();
    if (!client) return;

    const seq = ++applicationsLoadSeq;
    const requestedPosition = currentPosition;
    // Silent refresh = same position already on screen: keep the table, no spinner.
    const silent = applicationsLoadedPosition === requestedPosition;

    if (!silent) {
        isLoadingApplications = true;
        renderLoadingState();
    }

    let failed = false;
    let rows = null;
    try {
        const { data, error } = await client.from('reservation_slots').select('*').eq('position', requestedPosition);
        if (error) throw error;
        rows = data || [];
    } catch (e) {
        failed = true;
        console.error("Database failure:", e);
    }

    // A newer request started while this one was in flight: drop this result.
    if (seq !== applicationsLoadSeq) return;

    if (!failed && typeof loadAllianceTagsForReservations === 'function') {
        try { await loadAllianceTagsForReservations(rows || []); }
        catch (allianceError) { console.warn('Alliance tag lookup skipped:', allianceError); }
    }

    if (failed) {
        if (!silent) {
            savedApplications = [];
            showToast(t("toast_load_schedule_failed"), "error");
        }
        // silent refresh failed: keep the data already on screen instead of blanking it
    } else {
        savedApplications = rows;
        applicationsLoadedPosition = requestedPosition;
    }
    isLoadingApplications = false;
    renderTimeSlots();
}

// Placeholder row while data is still being fetched from Supabase, so the
// table doesn't look empty or flicker before the data appears.
function renderLoadingState() {
    const tbody = document.getElementById('schedule-table-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr class="loading-row"><td colspan="6"><span class="spinner-inline"></span>${t("loading_schedule")}</td></tr>`;
}

function renderTimeSlots() {
    const tbody = document.getElementById('schedule-table-body');
    if (!tbody) return;
    if (isLoadingApplications) return;
    const offset = parseFloat(document.getElementById('timezone').value);
    tbody.innerHTML = "";

    for (let i = 0; i < 48; i++) {
        let totalMinutes = i * 30;
        let utcH = Math.floor(totalMinutes / 60);
        let utcM = totalMinutes % 60;
        let utcTimeStr = `${String(utcH).padStart(2, '0')}:${String(utcM).padStart(2, '0')}`;

        let totalLocalMinutes = totalMinutes + Math.round(offset * 60);
        let localH = Math.floor(totalLocalMinutes / 60) % 24;
        if (localH < 0) localH += 24;
        let localM = totalLocalMinutes % 60;
        if (localM < 0) localM += 60;
        let localTimeStr = `${String(localH).padStart(2, '0')}:${String(localM).padStart(2, '0')}`;

        let appsInSlot = savedApplications.filter(a => String(a.time_slot).trim() === utcTimeStr);
        let acceptedApp = appsInSlot.find(a => a.status === 'Accepted');
        let countWaiting = appsInSlot.filter(a => a.status === 'Waiting').length;

        const row = document.createElement('tr');
        if (acceptedApp) {
            let detailBtn = `<span class="icon-tap-target" style="cursor:pointer; font-size: 1rem; vertical-align: middle;" title="${t("title_view_details")}" onclick="openDetailsModal(${acceptedApp.id})">🔍</span>`;
            // PENTING: bungkus ikon+tombol ini pakai display:inline-flex, BUKAN
            // display:flex. Sebagai <div> block-level biasa, display:flex akan
            // otomatis melebar mengikuti lebar KOLOM tabel (bukan lebar
            // kontennya sendiri) — dan karena table-layout:auto + table
            // width:100% bisa menghitung kolom ACTION lebih sempit dari total
            // lebar ikon+gap+tombol, item flex (yang defaultnya flex-shrink:1)
            // jadi "diperas" sampai ikon kaca pembesar terdorong keluar batas
            // kiri kolom sticky lalu terpotong. Ini hanya kejadian di mode
            // admin karena hanya di sini ikon & tombol digabung dalam satu div
            // flex; mode biasa cuma me-render ikon sendirian. inline-flex
            // membuat div ini shrink-to-fit ke lebar kontennya sendiri (sama
            // seperti span/inline-block), jadi kolom otomatis melebar untuk
            // menampung isinya dan tidak ada lagi yang diperas/terpotong.
            // flex-shrink:0 pada kedua child jadi jaring pengaman tambahan.
            let actionBtn = isAdmin
                ? `<div style="display:inline-flex; flex-wrap:nowrap; align-items:center; justify-content:center; gap:6px;">
                     <span style="flex-shrink:0;">${detailBtn}</span>
                     <button type="button" class="btn-apply btn-compact schedule-remove-btn action-button${actionLabelClass(t("btn_remove"))}" onclick="removeApp(${acceptedApp.id})">${actionIconHtml("remove")}<span>${t("btn_remove")}</span></button>
                   </div>`
                : detailBtn;

            // Other applicants who were still "Waiting" in this slot are NOT
            // removed just because one got accepted — surface them here so
            // the President can always come back and move them later, not
            // only right after clicking Accept.
            let leftoverCount = appsInSlot.filter(a => a.status === 'Waiting').length;
            let leftoverBadge = (isAdmin && leftoverCount > 0)
                ? `<br><span style="color:var(--t-amber, #f59e0b); font-size:0.75rem; cursor:pointer; text-decoration:underline;" onclick="openReassignModal('${utcTimeStr}')">${t("move_waiting_count", { count: leftoverCount })}</span>`
                : '';

            row.innerHTML = `
                <td>${actionBtn}</td>
                <td><strong>${utcTimeStr} UTC</strong><br><small style="color:var(--t-muted, #8a8d98);">${t("local_prefix", { time: localTimeStr })}</small></td>
                <td><span style="color:#22c55e; font-weight:bold;">${t("status_accepted")}</span>${leftoverBadge}</td>
                <td class="schedule-col-nick"><span class="accepted-player-name">${allianceTextTagHtml(acceptedApp.game_id)}${typeof nicknameHtml === 'function' ? nicknameHtml(acceptedApp.nickname) : escapeHtml(capZalgo(acceptedApp.nickname))}</span><span class="accepted-furnace-inline" aria-label="${t("stat_furnace_lvl")}">${furnaceIconHtml(acceptedApp.furnace_level)}</span></td>
                <td class="schedule-col-id"><span style="cursor:pointer; color:var(--t-link, #3b82f6); text-decoration:underline;" onclick="copyToClipboard('${escapeHtml(acceptedApp.game_id)}')">${escapeHtml(acceptedApp.game_id)}</span></td>
            `;
        } else {
            let actionBtn = `<button type="button" class="btn-apply action-button reservation-apply-btn${actionLabelClass(t("btn_apply_action"))}" onclick="applySlot('${utcTimeStr}')">${actionIconHtml("apply")}<span>${t("btn_apply_action")}</span></button>`;
            let statusText = `<span class="no-apps">${t("status_no_applications")}</span>`;
            if (countWaiting > 0) {
                statusText = `<span style="color:var(--t-amber, #f59e0b); font-weight:bold; cursor:pointer; text-decoration:underline;" onclick="openWaitingModal('${utcTimeStr}')">${t("status_waiting_count", { count: countWaiting })}</span>`;
            }
            row.innerHTML = `
                <td>${actionBtn}</td>
                <td><strong>${utcTimeStr} UTC</strong><br><small style="color:var(--t-muted, #8a8d98);">${t("local_prefix", { time: localTimeStr })}</small></td>
                <td>${statusText}</td>
                <td>-</td>
                <td>-</td>
            `;
        }
        tbody.appendChild(row);
    }
}



// ---- Edge swipe back (schedule page) -------------------------------------
(function initScheduleEdgeSwipeBack() {
    if (window.__scheduleEdgeSwipeBackReady) return;
    window.__scheduleEdgeSwipeBackReady = true;

    let startX = 0, startY = 0, tracking = false, triggered = false;
    const EDGE_WIDTH = 28;
    const SWIPE_DISTANCE = 90;
    const VERTICAL_TOLERANCE = 65;

    document.addEventListener('touchstart', (event) => {
        if (event.touches.length !== 1) return;
        const target = event.target;
        if (target.closest('input, textarea, select, button, a, [contenteditable="true"], .modal, .modal-overlay')) return;
        if (document.getElementById('schedule-page')?.classList.contains('hidden')) return;
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
        tracking = startX <= EDGE_WIDTH;
        triggered = false;
    }, { passive: true });

    document.addEventListener('touchmove', (event) => {
        if (!tracking || triggered || event.touches.length !== 1) return;
        const dx = event.touches[0].clientX - startX;
        const dy = event.touches[0].clientY - startY;
        if (Math.abs(dy) > VERTICAL_TOLERANCE || dx < 0) {
            tracking = false;
            return;
        }
        if (dx >= SWIPE_DISTANCE && dx > Math.abs(dy) * 1.35) {
            triggered = true;
            tracking = false;
            if (typeof showPositions === 'function') showPositions();
        }
    }, { passive: true });

    document.addEventListener('touchend', () => { tracking = false; }, { passive: true });
    document.addEventListener('touchcancel', () => { tracking = false; }, { passive: true });
})();
