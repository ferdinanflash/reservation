import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { isAmbiguousEmptyRedeemResponse, workerDispatchRetryDelay } from "../_shared/discord-redeem-dispatch.ts";

// Supabase Edge Runtime provides this global at runtime; declare it for plain Deno type-checks.
declare const EdgeRuntime: {
    waitUntil(promise: Promise<unknown>): void;
};

/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 *
 * Discord interaction endpoint for public 3475 redeem commands.
 * Deploy: supabase functions deploy discord-interactions --no-verify-jwt
 */

const DISCORD_PUBLIC_KEY = "f78d1415e1c63c50cfc2595b21a35b2740d50fae3f06ec73241898145b883518";
const DISCORD_API = "https://discord.com/api/v10";
const ALLIANCES = new Set(["ARX", "IDN", "ZXC", "VNX", "CAT"]);
const BATCH_DELAY_MS = 1200;
const REDEEM_JOB_BATCH_SIZE = 5;
const REDEEM_JOB_TIME_BUDGET_MS = 75_000;
const REDEEM_WORKER_DISPATCH_ATTEMPTS = 5;
const MAX_TIMEOUT_RETRIES = 2;
const REDEEM_REQUEST_TIMEOUT_MS = 20_000;

function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

function hexToBytes(hex: string): Uint8Array {
    // Discord Ed25519 public keys are 32 bytes = 64 hexadecimal characters.
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("Invalid Discord public key");
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
}

async function verifyDiscordRequest(req: Request, rawBody: string): Promise<boolean> {
    const signature = req.headers.get("x-signature-ed25519") ?? "";
    const timestamp = req.headers.get("x-signature-timestamp") ?? "";
    if (!signature || !timestamp || !DISCORD_PUBLIC_KEY || !/^\d+$/.test(timestamp)) return false;

    // Reject stale signed payloads to reduce replay risk.
    const timestampAgeSeconds = Math.round(Date.now() / 1000 - Number(timestamp));
    if (Math.abs(timestampAgeSeconds) > 300) {
        console.error("Discord signature rejected: timestamp outside allowed window", {
            timestampAgeSeconds,
            bodyLength: rawBody.length,
        });
        return false;
    }

    try {
        // Copy into a newly allocated ArrayBuffer so current Deno TypeScript
        // BufferSource definitions do not infer the wider ArrayBufferLike type.
        const publicKeyBytes = new Uint8Array(32);
        publicKeyBytes.set(hexToBytes(DISCORD_PUBLIC_KEY));
        const key = await crypto.subtle.importKey(
            "raw",
            publicKeyBytes.buffer,
            { name: "Ed25519" },
            false,
            ["verify"],
        );
        if (!/^[0-9a-f]{128}$/i.test(signature)) {
            console.error("Discord signature rejected: malformed signature header", {
                signatureLength: signature.length,
                timestampAgeSeconds,
                bodyLength: rawBody.length,
            });
            return false;
        }
        const sig = Uint8Array.from(signature.match(/.{2}/g) ?? [], (byte) => parseInt(byte, 16));
        const verified = await crypto.subtle.verify(
            { name: "Ed25519" },
            key,
            sig,
            new TextEncoder().encode(timestamp + rawBody),
        );
        if (!verified) {
            console.error("Discord signature cryptographic mismatch", {
                signatureLength: signature.length,
                timestampAgeSeconds,
                bodyLength: rawBody.length,
            });
        }
        return verified;
    } catch (error) {
        console.error("Discord signature verification error:", error instanceof Error ? error.message : String(error));
        return false;
    }
}

function publicMessage(content: string) {
    return { type: 4, data: { content, allowed_mentions: { parse: [] } } };
}

function getCommandOptions(interaction: any): { subcommand: string; values: Record<string, unknown> } {
    const first = Array.isArray(interaction?.data?.options) ? interaction.data.options[0] : null;
    if (!first || !Array.isArray(first.options)) return { subcommand: "", values: {} };
    return {
        subcommand: String(first.name ?? ""),
        values: Object.fromEntries(first.options.map((option: any) => [option.name, option.value])),
    };
}

function supabaseConfig() {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !anonKey) throw new Error("Supabase function configuration is missing");
    return { url: url.replace(/\/$/, ""), anonKey };
}

async function callRedeemFunction(action: "redeem", fid: string, cdk: string) {
    const { url, anonKey } = supabaseConfig();
    const response = await fetch(`${url}/functions/v1/redeem-giftcode`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "apikey": anonKey,
            "Authorization": `Bearer ${anonKey}`,
        },
        body: JSON.stringify({ action, fid, cdk }),
        signal: AbortSignal.timeout(REDEEM_REQUEST_TIMEOUT_MS),
    });
    const result = await response.json().catch(() => null);
    return { httpOk: response.ok, httpStatus: response.status, retryAfter: response.headers.get("Retry-After"), result };
}

async function loadPlayerNickname(fid: string): Promise<string> {
    const { url, anonKey } = supabaseConfig();
    const query = new URLSearchParams({
        select: "nickname",
        game_id: `eq.${fid}`,
        limit: "1",
    });
    const response = await fetch(`${url}/rest/v1/troops_power?${query}`, {
        headers: {
            "apikey": anonKey,
            "Authorization": `Bearer ${anonKey}`,
            "Accept": "application/json",
        },
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Unable to load player nickname (${response.status}): ${detail.slice(0, 120)}`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows) || !rows.length) return "";
    return String(rows[0]?.nickname ?? "").trim();
}

async function loadAllianceMembers(alliance: string) {
    const { url, anonKey } = supabaseConfig();
    const members: Array<{ fid: string; nickname: string }> = [];
    const seenFids = new Set<string>();
    const pageSize = 1000;

    for (let offset = 0; ; offset += pageSize) {
        const query = new URLSearchParams({
            select: "game_id,nickname",
            alliance: `eq.${alliance}`,
            order: "game_id.asc",
            limit: String(pageSize),
            offset: String(offset),
        });
        const response = await fetch(`${url}/rest/v1/troops_power?${query}`, {
            headers: {
                "apikey": anonKey,
                "Authorization": `Bearer ${anonKey}`,
                "Accept": "application/json",
            },
        });
        if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error(`Unable to load alliance roster (${response.status}): ${detail.slice(0, 160)}`);
        }

        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error("Invalid alliance roster response");

        for (const row of rows) {
            const fid = String(row?.game_id ?? "").trim();
            if (!/^[0-9]{4,20}$/.test(fid)) continue;
            if (!seenFids.has(fid)) {
                seenFids.add(fid);
                members.push({ fid, nickname: String(row?.nickname ?? "").trim() });
            }
        }

        // Continue through every PostgREST page; alliance rosters are not capped at 100.
        if (rows.length < pageSize) break;
    }

    return members;
}

function upstreamData(result: any) {
    return result?.data && typeof result.data === "object" ? result.data : {};
}

function upstreamMessage(result: any): string {
    const data = upstreamData(result);
    return String(data.msg ?? data.message ?? result?.error ?? "").trim();
}

function isUpstreamSuccess(result: any): boolean {
    const data = upstreamData(result);
    const msg = String(data.msg ?? data.message ?? "").trim().toUpperCase();
    // Fail closed: HTTP 200 / err_code 0 alone does not prove a claim succeeded.
    // Only an explicit success message from Century Games counts as redeemed.
    return result?.ok === true && (msg === "SUCCESS" || msg === "SUCCESS.");
}

function resultKind(result: any): "success" | "already" | "invalid" | "expired" | "limit" | "bad_fid" | "error" | "timeout" | "skipped" {
    if (result?.__httpOk === false) return "error";
    const data = upstreamData(result);
    const msg = upstreamMessage(result).toUpperCase().replace(/[.]+$/, "");
    const errCode = Number(data.err_code);
    if (isUpstreamSuccess(result)) return "success";
    if (msg.startsWith("USER INFO ERROR")) return "bad_fid";
    // 40011 is Century Games' SAME TYPE EXCHANGE response. It is not success.
    if (errCode === 40011 || msg === "RECEIVED" || msg === "SAME TYPE EXCHANGE") return "already";
    if (msg.startsWith("CDK NOT FOUND") || msg === "NOT FOUND") return "invalid";
    if (msg.startsWith("TIME ERROR")) return "expired";
    if (msg === "USAGE LIMIT" || msg === "USED") return "limit";
    if (msg.startsWith("TIMEOUT")) return "timeout";
    return "error";
}

function resultLabel(kind: ReturnType<typeof resultKind> | "retry_pending", result: any): string {
    switch (kind) {
        case "success": return "✅ Successful";
        case "already": return "ℹ️ Already claimed";
        case "invalid": return "❌ Invalid gift code";
        case "expired": return "⌛ Gift code expired";
        case "limit": return "⚠️ Usage limit reached";
        case "bad_fid": return "❌ Player ID not found";
        case "timeout": return "⚠️ Timed out after retries; result not confirmed";
        case "retry_pending": return "🔁 Rate limited; retry scheduled";
        case "skipped": return "⏭️ Skipped because the gift code was invalid or expired";
        default: {
            const detail = upstreamMessage(result).replace(/[\r\n]+/g, " ").slice(0, 100);
            const status = result?.__httpStatus ? ` (HTTP ${result.__httpStatus})` : "";
            return detail
                ? `❌ Failed: Redeem service error${status} — ${detail}`
                : `❌ Failed: Redeem service returned an unexpected response${status}. No recognized result was provided.`;
        }
    }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function redeemRetryDelay(retryAfter: string | null, attempt: number): number {
    if (retryAfter) {
        const seconds = Number(retryAfter);
        const retryAt = Number.isFinite(seconds)
            ? Date.now() + Math.max(0, seconds) * 1000
            : Date.parse(retryAfter);
        if (Number.isFinite(retryAt)) return Math.min(15_000, Math.max(500, retryAt - Date.now()));
    }
    return attempt === 0 ? 1500 : 3000;
}

async function redeemOne(fid: string, code: string) {
    let lastResult: any = {};
    for (let attempt = 0; attempt <= MAX_TIMEOUT_RETRIES; attempt++) {
        try {
            const response = await callRedeemFunction("redeem", fid, code);
            lastResult = {
                ...(response.result && typeof response.result === "object" ? response.result : {}),
                __httpOk: response.httpOk,
                __httpStatus: response.httpStatus,
            };

            // Retry transient HTTP failures, but do not repeat permanent 4xx errors.
            const retryableHttp = response.httpStatus === 408 || response.httpStatus === 429 || response.httpStatus >= 500;
            if (retryableHttp) {
                if (attempt < MAX_TIMEOUT_RETRIES) {
                    const waitMs = redeemRetryDelay(response.retryAfter, attempt);
                    console.warn("[discord-interactions] redeem retry", {
                        attempt: attempt + 1,
                        nextAttempt: attempt + 2,
                        maxAttempts: MAX_TIMEOUT_RETRIES + 1,
                        reason: `http_${response.httpStatus}`,
                        httpStatus: response.httpStatus,
                        waitMs,
                    });
                    await sleep(waitMs);
                    continue;
                }
                console.error("[discord-interactions] redeem retries exhausted", {
                    attempts: MAX_TIMEOUT_RETRIES + 1,
                    reason: `http_${response.httpStatus}`,
                    httpStatus: response.httpStatus,
                });
                return { kind: response.httpStatus === 429 ? "limit" as const : "error" as const, result: lastResult };
            }

            if (isAmbiguousEmptyRedeemResponse(lastResult) && attempt < MAX_TIMEOUT_RETRIES) {
                const waitMs = redeemRetryDelay(response.retryAfter, attempt);
                console.warn("[discord-interactions] redeem retry", {
                    attempt: attempt + 1,
                    nextAttempt: attempt + 2,
                    maxAttempts: MAX_TIMEOUT_RETRIES + 1,
                    reason: "empty_upstream_response",
                    httpStatus: response.httpStatus,
                    waitMs,
                });
                await sleep(waitMs);
                continue;
            }
            if (isAmbiguousEmptyRedeemResponse(lastResult)) {
                console.error("[discord-interactions] redeem retries exhausted", {
                    attempts: MAX_TIMEOUT_RETRIES + 1,
                    reason: "empty_upstream_response",
                    httpStatus: response.httpStatus,
                });
            }

            const kind = resultKind(lastResult);
            if (/TOO MANY ATTEMPTS/i.test(upstreamMessage(lastResult))) {
                console.warn("[discord-interactions] redeem rate limited by upstream", { httpStatus: response.httpStatus });
                return { kind: "retry_pending" as const, result: lastResult, retryAfterMs: 60_000 };
            }
            if (kind === "timeout" && attempt < MAX_TIMEOUT_RETRIES) {
                const waitMs = redeemRetryDelay(null, attempt);
                console.warn("[discord-interactions] redeem retry", {
                    attempt: attempt + 1,
                    nextAttempt: attempt + 2,
                    maxAttempts: MAX_TIMEOUT_RETRIES + 1,
                    reason: "upstream_timeout",
                    waitMs,
                });
                await sleep(waitMs);
                continue;
            }
            return { kind, result: lastResult };
        } catch (error) {
            // Network errors and AbortSignal timeouts are transient. A retry can
            // safely resolve to "already claimed" if the upstream completed it.
            const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
            if (attempt < MAX_TIMEOUT_RETRIES) {
                const waitMs = redeemRetryDelay(null, attempt);
                console.warn("[discord-interactions] redeem retry", {
                    attempt: attempt + 1,
                    nextAttempt: attempt + 2,
                    maxAttempts: MAX_TIMEOUT_RETRIES + 1,
                    reason: timedOut ? "request_timeout" : "network_error",
                    errorName: error instanceof Error ? error.name : "UnknownError",
                    waitMs,
                });
                await sleep(waitMs);
                continue;
            }
            console.error("[discord-interactions] redeem retries exhausted", {
                attempts: MAX_TIMEOUT_RETRIES + 1,
                reason: timedOut ? "request_timeout" : "network_error",
                errorName: error instanceof Error ? error.name : "UnknownError",
            });
            return { kind: timedOut ? "timeout" as const : "error" as const, result: {} };
        }
    }
    return { kind: "error" as const, result: lastResult };
}

async function editOriginal(applicationId: string, token: string, content: string) {
    const response = await fetch(`${DISCORD_API}/webhooks/${applicationId}/${token}/messages/@original`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: content.slice(0, 1990), allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) console.error("Discord original response update failed:", response.status);
}

async function sendPublicFollowup(applicationId: string, token: string, content: string): Promise<boolean> {
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            const response = await fetch(`${DISCORD_API}/webhooks/${applicationId}/${token}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ content: content.slice(0, 1990), allowed_mentions: { parse: [] } }),
                signal: AbortSignal.timeout(15_000),
            });
            if (response.ok) return true;
            const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
            const retryAfter = response.headers.get("Retry-After");
            console.error("[discord-interactions] Discord public follow-up failed", {
                status: response.status, attempt: attempt + 1, retryable,
            });
            if (!retryable || attempt === 3) return false;
            const seconds = Number(retryAfter);
            const waitMs = Number.isFinite(seconds) ? Math.min(10_000, Math.max(500, seconds * 1000)) : 1000 * (attempt + 1);
            await sleep(waitMs);
        } catch (error) {
            console.error("[discord-interactions] Discord public follow-up request error", {
                attempt: attempt + 1,
                errorName: error instanceof Error ? error.name : "UnknownError",
            });
            if (attempt === 3) return false;
            await sleep(1000 * (attempt + 1));
        }
    }
    return false;
}

function splitPublicLines(lines: string[], maxLength = 1450): string[] {
    const chunks: string[] = [];
    let current = "";
    for (const line of lines) {
        const next = current ? `${current}\n${line}` : line;
        if (next.length > maxLength && current) {
            chunks.push(current);
            current = line.slice(0, maxLength);
        } else {
            current = next;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

async function publishResults(interaction: any, heading: string, rows: Array<{ fid: string; nickname?: string; kind: string; result?: any }>, note = "", code = "") {
    const success = rows.filter((row) => row.kind === "success").length;
    const already = rows.filter((row) => row.kind === "already").length;
    const failed = rows.length - success - already;
    const lines = rows.map((row) => {
        const name = row.nickname ? `**${row.nickname.replace(/[\r\n]/g, " ").slice(0, 50)}**` : `FID ${row.fid}`;
        return `• ${name} (${row.fid}) — ${resultLabel(row.kind as any, row.result)}`;
    });
    const header = [
        `🎁 **3475 REDEEM — ${heading}**`,
        `Redeem Code: **${code}**`,
        `Total: **${rows.length}** | Successful: **${success}** | Already Claimed: **${already}** | Failed: **${failed}**`,
        note,
    ].filter(Boolean).join("\n");

    const chunks = splitPublicLines(lines);
    await editOriginal(interaction.application_id, interaction.token, [header, chunks[0] ?? "No results."].join("\n"));
    let failedFollowups = 0;
    for (let i = 1; i < chunks.length; i++) {
        const delivered = await sendPublicFollowup(
            interaction.application_id,
            interaction.token,
            `**Redeem Results — Continued (${i + 1}/${chunks.length})**\n${chunks[i]}`,
        );
        if (!delivered) failedFollowups++;
    }
    if (failedFollowups) {
        await editOriginal(
            interaction.application_id,
            interaction.token,
            [header, chunks[0] ?? "No results.", `⚠️ ${failedFollowups} result message(s) could not be delivered after retries. Check Supabase logs.`].join("\n"),
        );
    }
}

async function publishProgress(
    interaction: any,
    heading: string,
    code: string,
    completed: Array<{ fid: string; nickname?: string; kind: string; result?: any }>,
    total: number,
) {
    const success = completed.filter((row) => row.kind === "success").length;
    const already = completed.filter((row) => row.kind === "already").length;
    const failed = completed.length - success - already;
    const content = [
        `🎁 **3475 REDEEM — ${heading}**`,
        `Redeem Code: **${code}**`,
        `Progress: **${completed.length}/${total}** | Successful: **${success}** | Already Claimed: **${already}** | Failed: **${failed}**`,
        completed.length < total ? "⏳ Processing next player..." : "Preparing final results...",
    ].join("\n");
    await editOriginal(interaction.application_id, interaction.token, content);
}

type RedeemMember = { fid: string; nickname: string };
type RedeemRow = { fid: string; nickname?: string; kind: string; result?: any; retryAttempts?: number };

async function redeemJobDb(path: string, init: RequestInit = {}) {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("redeem_job_storage_not_configured");
    const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${path}`, {
        ...init,
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
        },
    });
    const raw = await response.text();
    if (!response.ok) {
        console.error("[discord-interactions] redeem job database request failed", {
            status: response.status,
            path: path.split("?")[0],
            detail: raw.slice(0, 180),
        });
        throw new Error(`redeem_job_database_http_${response.status}`);
    }
    try { return raw ? JSON.parse(raw) : null; } catch { return raw; }
}

async function scheduleRedeemWorker(jobId: string) {
    const url = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
    const workerSecret = Deno.env.get("DISCORD_ANNOUNCEMENT_QUEUE_SECRET");
    if (!url || !workerSecret) throw new Error("redeem_worker_configuration_missing");

    for (let attempt = 0; attempt < REDEEM_WORKER_DISPATCH_ATTEMPTS; attempt++) {
        let retryAfter: string | null = null;
        let retryHint = "";
        try {
            const response = await fetch(url + "/functions/v1/discord-interactions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: "Bearer " + workerSecret,
                },
                body: JSON.stringify({ internal_action: "process_redeem_job", job_id: jobId }),
                signal: AbortSignal.timeout(10_000),
            });
            if (response.ok) return;
            retryAfter = response.headers.get("Retry-After");
            const detail = (await response.text().catch(() => "")).slice(0, 120);
            retryHint = detail;
            const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
            console.warn("[discord-interactions] redeem worker dispatch failed", {
                attempt: attempt + 1,
                status: response.status,
                retryable,
                detail,
            });
            if (!retryable) throw new Error("redeem_worker_dispatch_http_" + response.status);
        } catch (error) {
            const message = error instanceof Error ? error.message : "unknown";
            if (message) retryHint = message;
            const isHttpFailure = message.startsWith("redeem_worker_dispatch_http_");
            console.warn("[discord-interactions] redeem worker dispatch error", {
                attempt: attempt + 1,
                errorName: error instanceof Error ? error.name : "UnknownError",
                error: message.slice(0, 100),
            });
            if (isHttpFailure) throw error;
        }

        if (attempt < REDEEM_WORKER_DISPATCH_ATTEMPTS - 1) {
            const waitMs = workerDispatchRetryDelay(retryAfter, retryHint, attempt);
            console.info("[discord-interactions] redeem worker dispatch retry scheduled", {
                attempt: attempt + 1,
                nextAttempt: attempt + 2,
                waitMs,
            });
            await sleep(waitMs);
        }
    }
    throw new Error("redeem_worker_dispatch_exhausted");
}

async function dispatchDueRedeemJobs() {
    const due = await redeemJobDb("rpc/list_due_discord_redeem_jobs", {
        method: "POST",
        body: "{}",
    });
    const jobs = Array.isArray(due) ? due : [];
    for (const item of jobs.slice(0, 20)) {
        const jobId = String(item?.job_id ?? "");
        if (!/^[0-9a-f-]{36}$/i.test(jobId)) continue;
        try {
            await scheduleRedeemWorker(jobId);
        } catch (error) {
            console.error("[discord-interactions] redeem recovery dispatch failed", {
                jobId,
                errorName: error instanceof Error ? error.name : "UnknownError",
            });
        }
    }
}

async function startRedeem(interaction: any) {
    const { subcommand, values } = getCommandOptions(interaction);
    const code = String(values.code ?? "").trim();
    let members: RedeemMember[] = [];
    let heading = "";

    if (!code || code.length > 40) {
        await editOriginal(interaction.application_id, interaction.token, "❌ Gift code is required and must be no more than 40 characters.");
        return;
    }

    if (subcommand === "single") {
        const fid = String(values.fid ?? "").trim();
        if (!/^[0-9]{4,20}$/.test(fid)) {
            await editOriginal(interaction.application_id, interaction.token, "❌ Player ID must contain 4–20 digits.");
            return;
        }
        let nickname = "";
        try {
            nickname = await loadPlayerNickname(fid);
        } catch (error) {
            console.error("Unable to resolve single-player nickname:", error);
        }
        members = [{ fid, nickname }];
        heading = "SINGLE PLAYER";
    } else if (subcommand === "alliance") {
        const alliance = String(values.alliance ?? "").trim().toUpperCase();
        if (!ALLIANCES.has(alliance)) {
            await editOriginal(interaction.application_id, interaction.token, "❌ Invalid alliance. Choose ARX, IDN, ZXC, VNX, or CAT.");
            return;
        }
        members = await loadAllianceMembers(alliance);
        heading = `ALLIANCE ${alliance}`;
        if (!members.length) {
            await editOriginal(interaction.application_id, interaction.token, `❌ No Player IDs found for alliance **${alliance}**.`);
            return;
        }
    } else {
        await editOriginal(interaction.application_id, interaction.token, "❌ Unknown subcommand. Use /redeem single or /redeem alliance.");
        return;
    }

    const truncated = subcommand === "alliance" && members.length >= MAX_ALLIANCE_FIDS;
    const note = truncated ? `⚠️ The roster is limited to ${MAX_ALLIANCE_FIDS} members per run.` : "";
    const jobs = await redeemJobDb("discord_redeem_jobs", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
            application_id: String(interaction.application_id),
            interaction_token: String(interaction.token),
            heading,
            code,
            members,
            results: [],
            next_index: 0,
            total: members.length,
            note,
            status: "queued",
            expires_at: new Date(Date.now() + 14 * 60 * 1000).toISOString(),
        }),
    });
    const job = Array.isArray(jobs) ? jobs[0] : null;
    if (!job?.id) throw new Error("redeem_job_creation_failed");

    await editOriginal(
        interaction.application_id,
        interaction.token,
        `🎁 **3475 REDEEM — ${heading}**\nRedeem Code: **${code}**\nStarting resumable redeem for **${members.length}** player(s)...`,
    );
    await scheduleRedeemWorker(String(job.id));
}

async function processRedeemJob(jobId: string) {
    const globalLockToken = crypto.randomUUID();
    const globalLock = await redeemJobDb("rpc/acquire_discord_redeem_global_lock", {
        method: "POST",
        body: JSON.stringify({ p_lock_token: globalLockToken }),
    });
    if (globalLock !== true) return;
    let globalLockHeld = true;

    try {
    const lockToken = crypto.randomUUID();
    const claimed = await redeemJobDb("rpc/claim_discord_redeem_job", {
        method: "POST",
        body: JSON.stringify({ p_job_id: jobId, p_lock_token: lockToken }),
    });
    const job = Array.isArray(claimed) ? claimed[0] : null;
    if (!job) return;

    const applicationId = String(job.application_id ?? "");
    const interactionToken = String(job.interaction_token ?? "");
    let members = Array.isArray(job.members) ? job.members as RedeemMember[] : [];
    const results = Array.isArray(job.results) ? job.results as RedeemRow[] : [];
    const retryRound = Number(job.retry_round ?? 0);
    let nextIndex = Number(job.next_index ?? 0);
    let retryAt: Date | null = null;
    let pauseForRateLimit = false;

    if (!applicationId || !interactionToken || !members.length) {
        await redeemJobDb(`discord_redeem_jobs?id=eq.${encodeURIComponent(jobId)}&lock_token=eq.${encodeURIComponent(lockToken)}`, {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
                status: "failed",
                last_error: "invalid_job_payload",
                interaction_token: null,
                lock_token: null,
                locked_until: null,
                completed_at: new Date().toISOString(),
            }),
        });
        return;
    }

    try {
        const workerStartedAt = Date.now();
        let processedThisRun = 0;

        while (
            nextIndex < members.length &&
            processedThisRun < REDEEM_JOB_BATCH_SIZE &&
            Date.now() - workerStartedAt < REDEEM_JOB_TIME_BUDGET_MS
        ) {
            if (processedThisRun > 0) await sleep(BATCH_DELAY_MS);

            const member = members[nextIndex];
            const outcome = await redeemOne(member.fid, String(job.code ?? ""));
            const previous = results.find((row) => row.fid === member.fid);
            const retryAttempts = Number(previous?.retryAttempts ?? 0) + (outcome.kind === "retry_pending" ? 1 : 0);
            const retryExhausted = outcome.kind === "retry_pending" && retryAttempts >= 5;
            const row: RedeemRow = {
                fid: member.fid,
                nickname: member.nickname,
                kind: retryExhausted ? "error" : outcome.kind,
                retryAttempts: retryAttempts || undefined,
                result: {
                    data: {
                        msg: upstreamMessage(outcome.result),
                        err_code: upstreamData(outcome.result).err_code,
                    },
                    __httpOk: outcome.result?.__httpOk,
                    __httpStatus: outcome.result?.__httpStatus,
                },
            };
            const existingIndex = results.findIndex((item) => item.fid === member.fid);
            if (existingIndex >= 0) results[existingIndex] = row;
            else results.push(row);

            if (outcome.kind === "retry_pending" && !retryExhausted) {
                const delayMs = Math.min(300_000, 60_000 * retryAttempts);
                retryAt = new Date(Date.now() + delayMs);
                pauseForRateLimit = true;
                console.warn("[discord-interactions] redeem retry deferred", {
                    jobId, fid: member.fid, retryAttempt: retryAttempts, maxRetryAttempts: 5, delayMs,
                });
            } else {
                nextIndex++;
            }
            processedThisRun++;

            if (outcome.kind === "invalid" || outcome.kind === "expired") {
                for (const skipped of members.slice(nextIndex)) {
                    results.push({ fid: skipped.fid, nickname: skipped.nickname, kind: "skipped" });
                }
                nextIndex = members.length;
            }

            // Persist each player before starting the next one. The lease is
            // extended so a long batch remains protected from recovery claims.
            const checkpoint = await redeemJobDb(
                "discord_redeem_jobs?id=eq." + encodeURIComponent(jobId) + "&lock_token=eq." + encodeURIComponent(lockToken),
                {
                    method: "PATCH",
                    headers: { Prefer: "return=representation" },
                    body: JSON.stringify({
                        results,
                        next_index: nextIndex,
                        locked_until: new Date(Date.now() + 120_000).toISOString(),
                        next_run_at: retryAt?.toISOString() ?? new Date().toISOString(),
                        updated_at: new Date().toISOString(),
                    }),
                },
            );
            if (!Array.isArray(checkpoint) || checkpoint.length === 0) {
                throw new Error("redeem_job_lease_lost");
            }
            if (pauseForRateLimit) break;
        }

        const complete = nextIndex >= members.length;
        const failedForAutoRetry = complete && retryRound < 1
            ? results.filter((row) => row.kind === "error" || row.kind === "timeout")
            : [];
        const shouldAutoRetry = failedForAutoRetry.length > 0;
        const nextMembers = shouldAutoRetry
            ? failedForAutoRetry.map((row) => ({ fid: row.fid, nickname: String(row.nickname ?? "") }))
            : members;

        await redeemJobDb(
            "discord_redeem_jobs?id=eq." + encodeURIComponent(jobId) + "&lock_token=eq." + encodeURIComponent(lockToken),
            {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({
                    ...(shouldAutoRetry ? {
                        members: nextMembers,
                        total: nextMembers.length,
                        next_index: 0,
                        retry_round: retryRound + 1,
                        note: [String(job.note ?? ""), `🔁 Automatic retry: ${nextMembers.length} failed player(s), one additional pass.`].filter(Boolean).join("\n"),
                    } : {}),
                    results,
                    next_index: shouldAutoRetry ? 0 : nextIndex,
                    status: complete && !shouldAutoRetry ? "completed" : "queued",
                    lock_token: null,
                    locked_until: null,
                    interaction_token: complete && !shouldAutoRetry ? null : interactionToken,
                    completed_at: complete && !shouldAutoRetry ? new Date().toISOString() : null,
                    last_error: null,
                    next_run_at: retryAt?.toISOString() ?? new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                }),
            },
        );

        const interaction = { application_id: applicationId, token: interactionToken };
        if (complete && !shouldAutoRetry) {
            await publishResults(interaction, String(job.heading ?? "REDEEM"), results, String(job.note ?? ""), String(job.code ?? ""));
        } else {
            try {
                const progressRows = shouldAutoRetry
                    ? failedForAutoRetry
                    : results.filter((row) => members.some((member) => member.fid === row.fid));
                await publishProgress(
                    interaction,
                    String(job.heading ?? "REDEEM"),
                    String(job.code ?? ""),
                    progressRows,
                    shouldAutoRetry ? nextMembers.length : members.length,
                );
            } catch (error) {
                // A Discord progress edit must never prevent the next durable step.
                console.warn("[discord-interactions] redeem progress update failed", {
                    jobId,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                });
            }
            if (!retryAt) {
                // Keep a small global gap between consecutive five-player batches.
                await sleep(BATCH_DELAY_MS);
                await redeemJobDb("rpc/release_discord_redeem_global_lock", {
                    method: "POST",
                    body: JSON.stringify({ p_lock_token: globalLockToken }),
                });
                globalLockHeld = false;
                await scheduleRedeemWorker(jobId);
            }
        }
    } catch (error) {
        console.error("[discord-interactions] redeem job step failed", {
            jobId,
            nextIndex,
            errorName: error instanceof Error ? error.name : "UnknownError",
            error: error instanceof Error ? error.message.slice(0, 160) : "unknown",
        });
        await redeemJobDb(
            `discord_redeem_jobs?id=eq.${encodeURIComponent(jobId)}&lock_token=eq.${encodeURIComponent(lockToken)}`,
            {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({
                    status: "queued",
                    lock_token: null,
                    locked_until: null,
                    last_error: error instanceof Error ? error.message.slice(0, 180) : "unknown_error",
                    updated_at: new Date().toISOString(),
                }),
            },
        ).catch(() => null);
        throw error;
    }
    } finally {
        if (globalLockHeld) {
            await redeemJobDb("rpc/release_discord_redeem_global_lock", {
                method: "POST",
                body: JSON.stringify({ p_lock_token: globalLockToken }),
            }).catch((error) => console.error("[discord-interactions] global redeem lock release failed", {
                errorName: error instanceof Error ? error.name : "UnknownError",
            }));
        }
    }
}

function helpMessage() {
    return [
        "🤖 **3475 DISCORD BOT — HELP**", "",
        "**/redeem single** — Redeem a gift code for one player.",
        "Options: `fid` (4–20 digit Player ID) and `code`.", "",
        "**/redeem alliance** — Redeem a gift code for every player in an alliance (paginated; no 100-player cap).",
        "Options: `alliance` (ARX, IDN, ZXC, VNX, CAT) and `code`. Failed and timed-out players receive one automatic retry pass.", "",
        "**/subscribe alliance** — Subscribe this channel to Reservation notifications for the selected alliance.",
        "**/unsubscribe alliance** — Stop Reservation notifications for the selected alliance in this channel.",
        "Requires **Manage Channels** or **Administrator**. The bot needs View Channel and Send Messages.", "",
        "**/clear** — Delete messages authored by this bot in the current channel.",
        "Requires **Manage Messages** or **Administrator**. The bot needs Manage Messages and Read Message History.", "",
        "**/help** — Show this command guide.", "",
        "Redeem results are posted publicly. Subscription confirmations are private. Reservation notifications are delivered to subscribed channels matching the player's current alliance."
    ].join("\n");
}

function hasManageMessagesPermission(interaction: any): boolean {
    try {
        const permissions = BigInt(String(interaction?.member?.permissions ?? "0"));
        const administrator = 0x8n;
        const manageMessages = 0x2000n;
        return (permissions & (administrator | manageMessages)) !== 0n;
    } catch {
        return false;
    }
}

async function discordBotFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = Deno.env.get("DISCORD_BOT_TOKEN");
    if (!token) throw new Error("DISCORD_BOT_TOKEN is not configured for the Discord interactions function");

    for (let attempt = 0; attempt < 6; attempt++) {
        const response = await fetch(`${DISCORD_API}${path}`, {
            ...init,
            headers: {
                Authorization: `Bot ${token}`,
                "Content-Type": "application/json",
                ...(init.headers ?? {}),
            },
        });
        if (response.status !== 429) return response;

        const body = await response.json().catch(() => ({}));
        const retryAfter = Number(body?.retry_after);
        const delay = Number.isFinite(retryAfter)
            ? Math.min(15_000, Math.max(250, retryAfter * 1000))
            : 1500;
        await sleep(delay);
    }
    throw new Error("Discord rate limit persisted after repeated retries");
}

async function deleteBotAuthoredMessages(channelId: string, botIds: string[]) {
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    let before = "";
    let scanned = 0;
    let deleted = 0;
    let pages = 0;

    while (true) {
        const query = new URLSearchParams({ limit: "100" });
        if (before) query.set("before", before);
        const response = await discordBotFetch(`/channels/${channelId}/messages?${query.toString()}`);
        if (!response.ok) {
            const detail = (await response.text().catch(() => "")).slice(0, 180);
            throw new Error(`Unable to read channel history (HTTP ${response.status}): ${detail}`);
        }
        const messages = await response.json();
        if (!Array.isArray(messages) || messages.length === 0) break;

        pages++;
        scanned += messages.length;
        const oldestId = String(messages[messages.length - 1]?.id ?? "");
        if (!oldestId || oldestId === before) throw new Error("Discord message pagination did not advance");
        before = oldestId;

        const owned = messages.filter((message: any) =>
            botIds.includes(String(message?.author?.id ?? ""))
        );
        const recent: string[] = [];
        const old: string[] = [];
        for (const message of owned) {
            const timestamp = Date.parse(String(message?.timestamp ?? ""));
            const id = String(message?.id ?? "");
            if (!id) continue;
            if (Number.isFinite(timestamp) && Date.now() - timestamp < fourteenDaysMs) recent.push(id);
            else old.push(id);
        }

        // Discord bulk deletion only accepts 2–100 messages younger than 14 days.
        for (let offset = 0; offset < recent.length; offset += 100) {
            const batch = recent.slice(offset, offset + 100);
            if (batch.length === 1) {
                const single = await discordBotFetch(`/channels/${channelId}/messages/${batch[0]}`, { method: "DELETE" });
                if (single.status !== 204 && single.status !== 404) {
                    throw new Error(`Unable to delete bot message ${batch[0]} (HTTP ${single.status})`);
                }
                if (single.status === 204) deleted++;
                continue;
            }
            if (batch.length >= 2) {
                const bulk = await discordBotFetch(`/channels/${channelId}/messages/bulk-delete`, {
                    method: "POST",
                    body: JSON.stringify({ messages: batch }),
                });
                if (bulk.status === 204) {
                    deleted += batch.length;
                    continue;
                }
                // A race or age-boundary rejection should not prevent cleanup.
                const detail = (await bulk.text().catch(() => "")).slice(0, 120);
                console.warn("Discord bulk delete failed; falling back to individual deletes:", bulk.status, detail);
                for (const id of batch) {
                    const single = await discordBotFetch(`/channels/${channelId}/messages/${id}`, { method: "DELETE" });
                    if (single.status !== 204 && single.status !== 404) {
                        throw new Error(`Unable to delete bot message ${id} (HTTP ${single.status})`);
                    }
                    if (single.status === 204) deleted++;
                }
            }
        }

        // Messages older than 14 days must be deleted individually.
        for (const id of old) {
            const single = await discordBotFetch(`/channels/${channelId}/messages/${id}`, { method: "DELETE" });
            if (single.status !== 204 && single.status !== 404) {
                throw new Error(`Unable to delete old bot message ${id} (HTTP ${single.status})`);
            }
            if (single.status === 204) deleted++;
        }

        if (messages.length < 100) break;
    }

    return { scanned, deleted, pages };
}

async function processClear(interaction: any) {
    const channelId = String(interaction?.channel_id ?? "");
    const applicationId = String(interaction?.application_id ?? "");
    if (!interaction?.guild_id || !/^\d{17,20}$/.test(channelId) || !/^\d{17,20}$/.test(applicationId)) {
        await editOriginal(interaction.application_id, interaction.token, "❌ /clear can only be used in a Discord server channel.");
        return;
    }

    try {
        const botResponse = await discordBotFetch("/users/@me");
        if (!botResponse.ok) throw new Error(`Unable to identify bot account (HTTP ${botResponse.status})`);
        const botUser = await botResponse.json();
        const botIds = [...new Set([applicationId, String(botUser?.id ?? "")].filter(Boolean))];
        const result = await deleteBotAuthoredMessages(channelId, botIds);
        await editOriginal(
            interaction.application_id,
            interaction.token,
            `✅ **Clear completed.** Deleted **${result.deleted}** bot message(s) in this channel. Total messages checked: ${result.scanned}.`,
        );
    } catch (error) {
        console.error("Discord /clear failed:", error instanceof Error ? error.message : String(error));
        await editOriginal(
            interaction.application_id,
            interaction.token,
            "⚠️ /clear could not complete the deletion. Check that the bot has **Manage Messages** and **Read Message History** permissions, then try again. Messages already deleted cannot be restored.",
        );
    }
}


function hasManageChannelsPermission(interaction: any): boolean {
    try {
        const permissions = BigInt(String(interaction?.member?.permissions ?? "0"));
        return (permissions & (0x8n | 0x10n)) !== 0n; // Administrator or Manage Channels
    } catch {
        return false;
    }
}

async function subscriptionDb(path: string, init: RequestInit = {}) {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("subscription_storage_not_configured");
    const baseUrl = url.endsWith("/") ? url.slice(0, -1) : url;
    const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
        ...init,
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
        },
    });
    const raw = await response.text();
    if (!response.ok) {
        console.error("Discord subscription database request failed:", response.status, raw.slice(0, 250));
        throw new Error("subscription_database_error");
    }
    try { return raw ? JSON.parse(raw) : null; } catch { return raw; }
}

async function processSubscription(interaction: any, action: "subscribe" | "unsubscribe") {
    const guildId = String(interaction?.guild_id ?? "");
    const channelId = String(interaction?.channel_id ?? "");
    const options = Array.isArray(interaction?.data?.options) ? interaction.data.options : [];
    const alliance = String(options.find((option: any) => option?.name === "alliance")?.value ?? "").trim().toUpperCase();
    if (!/^[0-9]{17,20}$/.test(guildId) || !/^[0-9]{17,20}$/.test(channelId)) {
        await editOriginal(interaction.application_id, interaction.token, "❌ This command can only be used inside a Discord server channel.");
        return;
    }
    if (!ALLIANCES.has(alliance)) {
        await editOriginal(interaction.application_id, interaction.token, "❌ Choose a supported alliance: ARX, IDN, ZXC, VNX, or CAT.");
        return;
    }

    const channelResponse = await discordBotFetch(`/channels/${channelId}`);
    if (!channelResponse.ok) throw new Error("bot_cannot_access_channel");
    const channel = await channelResponse.json();
    if (String(channel?.guild_id ?? "") !== guildId || ![0, 5].includes(Number(channel?.type))) {
        await editOriginal(interaction.application_id, interaction.token, "❌ The bot cannot verify this as a text or announcement channel in this server.");
        return;
    }

    const query = new URLSearchParams({
        guild_id: `eq.${guildId}`,
        channel_id: `eq.${channelId}`,
        alliance: `eq.${alliance}`,
    });
    if (action === "subscribe") {
        await subscriptionDb("discord_reservation_subscriptions?on_conflict=guild_id,channel_id,alliance", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=representation" },
            body: JSON.stringify({
                guild_id: guildId,
                channel_id: channelId,
                channel_name: String(channel?.name ?? "").slice(0, 100),
                alliance,
                subscribed_by: String(interaction?.member?.user?.id ?? interaction?.user?.id ?? ""),
                updated_at: new Date().toISOString(),
            }),
        });
        await editOriginal(
            interaction.application_id,
            interaction.token,
            `✅ **Subscription active!**\nThis channel will now receive Reservation notifications for **${alliance}**.\nUse /unsubscribe alliance:${alliance} to stop them.`,
        );
        return;
    }

    const removed = await subscriptionDb(`discord_reservation_subscriptions?${query.toString()}`, {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
    });
    const count = Array.isArray(removed) ? removed.length : 0;
    await editOriginal(
        interaction.application_id,
        interaction.token,
        count
            ? `✅ **Unsubscribed.** This channel will no longer receive Reservation notifications for **${alliance}**.`
            : `ℹ️ This channel was not subscribed to **${alliance}**.`,
    );
}

Deno.serve(async (req) => {
    // Public health check: confirms the deployed function is reachable.
    if (req.method === "GET") {
        return json({ ok: true, service: "3475-discord-interactions" });
    }
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    // Internal queue calls use the already configured queue-worker secret.
    if (req.method === "POST") {
        const workerSecret = Deno.env.get("DISCORD_ANNOUNCEMENT_QUEUE_SECRET");
        if (workerSecret && req.headers.get("authorization") === `Bearer ${workerSecret}`) {
            let internalBody: any;
            try { internalBody = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }
            if (internalBody?.internal_action === "process_redeem_job" && /^[0-9a-f-]{36}$/i.test(String(internalBody?.job_id ?? ""))) {
                const jobId = String(internalBody.job_id);
                EdgeRuntime.waitUntil(processRedeemJob(jobId).catch((error) => {
                    console.error("[discord-interactions] internal redeem worker failed", {
                        jobId,
                        errorName: error instanceof Error ? error.name : "UnknownError",
                    });
                }));
                return json({ ok: true, accepted: true }, 202);
            }
            if (internalBody?.internal_action === "resume_due_redeem_jobs") {
                EdgeRuntime.waitUntil(dispatchDueRedeemJobs().catch((error) => {
                    console.error("[discord-interactions] redeem recovery scan failed", {
                        errorName: error instanceof Error ? error.name : "UnknownError",
                    });
                }));
                return json({ ok: true, accepted: true }, 202);
            }
            return json({ error: "invalid_internal_action" }, 400);
        }
    }

    const rawBody = await req.text();
    if (!(await verifyDiscordRequest(req, rawBody))) {
        console.error("Discord request rejected: signature verification failed", {
            hasSignature: Boolean(req.headers.get("x-signature-ed25519")),
            hasTimestamp: Boolean(req.headers.get("x-signature-timestamp")),
            publicKeyLength: DISCORD_PUBLIC_KEY.length,
        });
        return json({ error: "invalid_discord_signature" }, 401);
    }

    let interaction: any;
    try {
        interaction = JSON.parse(rawBody);
    } catch {
        return json({ error: "invalid_json" }, 400);
    }

    if (interaction.type === 1) return json({ type: 1 });
    if (interaction.type !== 2 || !["redeem", "clear", "subscribe", "unsubscribe", "help"].includes(String(interaction.data?.name ?? ""))) {
        return json(publicMessage("Unknown command."));
    }
    if (!interaction.application_id || !interaction.token) {
        return json(publicMessage("❌ Incomplete Discord interaction."));
    }

    if (interaction.data.name === "help") {
        return json({ type: 4, data: { content: helpMessage(), flags: 64, allowed_mentions: { parse: [] } } });
    }

    if (interaction.data.name === "clear") {
        if (!hasManageMessagesPermission(interaction)) {
            return json({ type: 4, data: { content: "❌ You need **Manage Messages** permission to use /clear.", flags: 64 } });
        }
        // The bot also needs Manage Messages and Read Message History in this channel.
        EdgeRuntime.waitUntil(processClear(interaction).catch(async (error) => {
            console.error("Discord /clear processing failed:", error);
            await editOriginal(interaction.application_id, interaction.token, "⚠️ The 3475 bot could not complete /clear. Check its channel permissions.");
        }));
        return json({ type: 5, data: { flags: 64 } });
    }

    if (interaction.data.name === "subscribe" || interaction.data.name === "unsubscribe") {
        if (!hasManageChannelsPermission(interaction)) {
            return json({ type: 4, data: { content: "❌ You need **Manage Channels** permission to manage Reservation subscriptions.", flags: 64 } });
        }
        EdgeRuntime.waitUntil(processSubscription(interaction, interaction.data.name).catch(async (error) => {
            console.error("Discord reservation subscription command failed:", error);
            const message = error instanceof Error && error.message === "bot_cannot_access_channel"
                ? "⚠️ The bot cannot access this channel. Grant it View Channel and Send Messages, then try again."
                : "⚠️ Unable to update this subscription. Please try again or contact the bot administrator.";
            await editOriginal(interaction.application_id, interaction.token, message);
        }));
        return json({ type: 5, data: { flags: 64 } });
    }

    // Public deferred response: persisted redeem jobs continue one player per
    // Edge Function execution to avoid wall-clock termination on large alliances.
    EdgeRuntime.waitUntil(startRedeem(interaction).catch(async (error) => {
        console.error("Discord redeem job creation failed:", error);
        await editOriginal(interaction.application_id, interaction.token, "⚠️ The 3475 redeem service could not start this job. Please try again.");
    }));
    return json({ type: 5 });
});
