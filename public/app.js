(() => {
  "use strict";

  const CATEGORY_META = {
    coffee: { label: "Cà phê", emoji: "☕", pillClass: "pill-coffee" },
    online: { label: "Họp online", emoji: "💻", pillClass: "pill-online" },
    personal: { label: "Cá nhân", emoji: "🔔", pillClass: "pill-free" },
    work: { label: "Công việc", emoji: "💼", pillClass: "" },
    other: { label: "Hẹn gặp", emoji: "🍜", pillClass: "pill-coffee" },
  };

  const WEEKDAYS_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const WEEKDAYS_FULL = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

  // ---------- Storage Keys & Config ----------
  const LS_KEYS = {
    workspaceId: "rmt_workspace_id",
    profile: "rmt_profile_v1",
    supabaseCfg: "rmt_supabase_cfg_v1",
    localDb: "rmt_browser_db_v1",
    friendName: "rmt_friend_name",
    authSession: "rmt_sb_auth_v1",
    postAuthReturn: "rmt_post_auth_return",
  };

  function randomHex(len = 8) {
    const bytes = new Uint8Array(Math.ceil(len / 2));
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, len);
  }

  function getOrCreateWorkspaceId() {
    let ws = localStorage.getItem(LS_KEYS.workspaceId);
    if (!ws) {
      ws = `rmt_${randomHex(12)}`;
      localStorage.setItem(LS_KEYS.workspaceId, ws);
    }
    return ws;
  }

  function getSupabaseConfig() {
    const fileCfg = window.RMT_CONFIG || {};
    let lsCfg = {};
    try {
      lsCfg = JSON.parse(localStorage.getItem(LS_KEYS.supabaseCfg) || "{}");
    } catch {
      lsCfg = {};
    }
    const url = (lsCfg.supabaseUrl || fileCfg.supabaseUrl || "").trim().replace(/\/+$/, "");
    const key = (lsCfg.supabaseAnonKey || fileCfg.supabaseAnonKey || "").trim();
    return { supabaseUrl: url, supabaseAnonKey: key, fromFile: Boolean(fileCfg.supabaseUrl && fileCfg.supabaseAnonKey) };
  }

  function loadLocalProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEYS.profile) || "null");
      if (saved && saved.display_name) return saved;
    } catch {
      // ignore
    }
    return { display_name: "Khoa", default_remind_before: 15 };
  }

  function saveLocalProfile(profile) {
    localStorage.setItem(LS_KEYS.profile, JSON.stringify(profile));
  }

  const state = {
    backendMode: "browser_local", // 'supabase' | 'local_api' | 'browser_local'
    workspaceId: getOrCreateWorkspaceId(),
    profile: loadLocalProfile(),
    events: [],
    polls: [],
    activeTab: "schedule",
    selectedDateFilter: null,
    timelineDate: toISODate(new Date()),
    categoryFilter: "all",
    selectedPollSlug: null,
    pollDraft: {
      meetup_type: "coffee",
      activeDate: toISODate(addDays(new Date(), 1)),
      slots: [],
    },
    friendPoll: null,
    friendName: localStorage.getItem(LS_KEYS.friendName) || "",
    friendNote: "",
    friendAvail: {},
    friendSubmitted: false,
    auth: null, // { access_token, refresh_token, expires_at, user: { id, email, name, avatar } }
    otpPendingEmail: "",
    eventInvites: new Map(), // event_id -> { invite, rsvps }
    activeInviteEventId: null,
    publicEventInvite: null, // { invite, rsvps }
    rsvpDraftStatus: "going",
    rsvpSubmitted: false,
    shownReminderIds: new Set(),
    activeReminders: new Map(),
  };

  // ---------- Date / Time / String Utilities ----------
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toISODate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseISODate(s) {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(d, days) {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    copy.setDate(copy.getDate() + days);
    return copy;
  }

  function timeToMin(t) {
    if (!t) return 0;
    const [h, m] = t.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function minToTime(mins) {
    const clamped = Math.max(0, Math.min(23 * 60 + 59, mins));
    return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
  }

  function overlaps(s1, e1, s2, e2) {
    return timeToMin(s1) < timeToMin(e2) && timeToMin(s2) < timeToMin(e1);
  }

  function slugify(text) {
    const clean = (text || "hen-gap")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28)
      .replace(/-+$/, "");
    return `${clean || "hen-gap"}-${randomHex(4)}`;
  }

  function formatDateLabel(isoDate) {
    const today = toISODate(new Date());
    const tomorrow = toISODate(addDays(new Date(), 1));
    const d = parseISODate(isoDate);
    const ddmm = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
    const wd = WEEKDAYS_FULL[d.getDay()];
    if (isoDate === today) return `Hôm nay (${wd}, ${ddmm})`;
    if (isoDate === tomorrow) return `Ngày mai (${wd}, ${ddmm})`;
    return `${wd}, ${ddmm}/${d.getFullYear()}`;
  }

  function formatDateShort(isoDate) {
    const today = toISODate(new Date());
    const tomorrow = toISODate(addDays(new Date(), 1));
    const d = parseISODate(isoDate);
    const ddmm = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
    if (isoDate === today) return `Hôm nay ${ddmm}`;
    if (isoDate === tomorrow) return `Ngày mai ${ddmm}`;
    return `${WEEKDAYS_SHORT[d.getDay()]} ${ddmm}`;
  }

  function getEventStartDateTime(evt) {
    const d = parseISODate(evt.event_date);
    const [h, m] = evt.start_time.split(":").map(Number);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }

  function getEventEndDateTime(evt) {
    const d = parseISODate(evt.event_date);
    const [h, m] = evt.end_time.split(":").map(Number);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }

  function formatCountdown(startDt, endDt) {
    const now = new Date();
    const diffMs = startDt - now;
    if (endDt && now >= startDt && now <= endDt) {
      return { text: "Đang diễn ra", cls: "countdown-now" };
    }
    if (diffMs < 0) {
      const minsAgo = Math.floor(Math.abs(diffMs) / 60000);
      if (minsAgo < 60) return { text: `Đã qua ${minsAgo} phút`, cls: "countdown-past" };
      const hrsAgo = Math.floor(minsAgo / 60);
      if (hrsAgo < 24) return { text: `Đã qua ${hrsAgo} giờ`, cls: "countdown-past" };
      return { text: "Đã qua", cls: "countdown-past" };
    }
    const mins = Math.ceil(diffMs / 60000);
    if (mins <= 1) return { text: "Sắp bắt đầu!", cls: "countdown-soon" };
    if (mins < 60) return { text: `Còn ${mins} phút`, cls: "countdown-soon" };
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hrs < 24) {
      return {
        text: remMins > 0 ? `Còn ${hrs}g ${remMins}p` : `Còn ${hrs} giờ`,
        cls: hrs <= 3 ? "countdown-soon" : "countdown-now",
      };
    }
    const days = Math.floor(hrs / 24);
    return { text: `Còn ${days} ngày`, cls: "countdown-past" };
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ---------- Client-side .ICS Calendar Export ----------
  function downloadIcs({ title, date, start, end, location, description, filename, uid }) {
    const fmt = (d, t) => `${d.replace(/-/g, "")}T${t.replace(":", "")}00`;
    const esc = (v) =>
      String(v || "")
        .replace(/\\/g, "\\\\")
        .replace(/;/g, "\\;")
        .replace(/,/g, "\\,")
        .replace(/\n/g, "\\n");
    const now = new Date();
    const dtstamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}T${pad2(now.getHours())}${pad2(now.getMinutes())}00`;

    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Remind Me Time//Scheduler//VI",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      `UID:${uid || randomHex(8)}@remindmetime.app`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${fmt(date, start)}`,
      `DTEND:${fmt(date, end)}`,
      `SUMMARY:${esc(title)}`,
      `LOCATION:${esc(location)}`,
      `DESCRIPTION:${esc(description)}`,
      "BEGIN:VALARM",
      "TRIGGER:-PT15M",
      "ACTION:DISPLAY",
      `DESCRIPTION:Nhắc lịch: ${esc(title)}`,
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ];

    const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "remind-me-time.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("📅 Đã tải file lịch .ics!");
  }

  // ---------- Poll Enrichment (Client-side calculation for Supabase & Browser modes) ----------
  function enrichPoll(poll, rawSlots, rawResponses, hostEvents = [], includeConflictTitles = true) {
    const responses = (rawResponses || []).map((r) => ({
      ...r,
      availability: typeof r.availability === "string" ? JSON.parse(r.availability || "{}") : r.availability || {},
    }));

    const slots = (rawSlots || [])
      .slice()
      .sort((a, b) => `${a.slot_date}${a.start_time}`.localeCompare(`${b.slot_date}${b.start_time}`))
      .map((s) => {
        const free_names = [];
        const maybe_names = [];
        for (const r of responses) {
          const v = r.availability[s.id];
          if (v === "free") free_names.push(r.friend_name);
          else if (v === "maybe") maybe_names.push(r.friend_name);
        }
        const host_conflicts = [];
        for (const ev of hostEvents) {
          if (ev.status === "done" || ev.source_poll_slug === poll.slug) continue;
          if (ev.event_date === s.slot_date && overlaps(s.start_time, s.end_time, ev.start_time, ev.end_time)) {
            host_conflicts.push({
              title: includeConflictTitles ? ev.title : "Lịch bận của người tạo",
              start_time: ev.start_time,
              end_time: ev.end_time,
            });
          }
        }
        return {
          ...s,
          free_count: free_names.length,
          maybe_count: maybe_names.length,
          free_names,
          maybe_names,
          host_busy: host_conflicts.length > 0,
          host_conflicts,
        };
      });

    let best_slot_id = null;
    if (slots.length && responses.length) {
      const ranked = slots.slice().sort((a, b) => {
        if (b.free_count !== a.free_count) return b.free_count - a.free_count;
        if (a.host_busy !== b.host_busy) return a.host_busy ? 1 : -1;
        if (b.maybe_count !== a.maybe_count) return b.maybe_count - a.maybe_count;
        return `${a.slot_date}${a.start_time}`.localeCompare(`${b.slot_date}${b.start_time}`);
      });
      if (ranked[0].free_count > 0 || ranked[0].maybe_count > 0) {
        best_slot_id = ranked[0].id;
      }
    }

    return {
      ...poll,
      allow_friend_slots: poll.allow_friend_slots !== false,
      slots,
      responses,
      response_count: responses.length,
      best_slot_id,
    };
  }

  // ---------- Seed Demo Data Generator ----------
  function buildDemoSeed(workspaceId, hostName) {
    const now = new Date();
    const today = toISODate(now);
    const tomorrow = toISODate(addDays(now, 1));
    const dayAfter = toISODate(addDays(now, 2));
    const dayThree = toISODate(addDays(now, 3));
    const nowIso = now.toISOString();

    const soon = new Date(now.getTime() + 45 * 60000);
    let soonStart = `${pad2(soon.getHours())}:${pad2(soon.getMinutes())}`;
    if (toISODate(soon) !== today || soon.getHours() >= 22) soonStart = "16:30";
    const soonEnd = minToTime(timeToMin(soonStart) + 45);

    const events = [
      {
        id: `evt_${randomHex(8)}`,
        workspace_id: workspaceId,
        title: "Review tiến độ dự án tuần này",
        category: "work",
        event_date: today,
        start_time: soonStart,
        end_time: soonEnd,
        location: "Văn phòng / Online",
        meeting_link: "https://meet.google.com/abc-defg-hij",
        notes: "Chuẩn bị slide tóm tắt 3 đầu việc chính",
        remind_before: 15,
        status: "upcoming",
        reminded: false,
        snooze_until: null,
        source_poll_slug: null,
        created_at: nowIso,
      },
      {
        id: `evt_${randomHex(8)}`,
        workspace_id: workspaceId,
        title: "Chạy bộ nhẹ & giãn cơ buổi chiều",
        category: "personal",
        event_date: today,
        start_time: "18:00",
        end_time: "19:00",
        location: "Công viên gần nhà",
        meeting_link: "",
        notes: "Mang theo bình nước và đồng hồ chạy bộ",
        remind_before: 15,
        status: "upcoming",
        reminded: false,
        snooze_until: null,
        source_poll_slug: null,
        created_at: nowIso,
      },
      {
        id: `evt_${randomHex(8)}`,
        workspace_id: workspaceId,
        title: "Họp 1:1 với team thiết kế",
        category: "online",
        event_date: tomorrow,
        start_time: "10:00",
        end_time: "11:00",
        location: "Google Meet",
        meeting_link: "https://meet.google.com/xyz-mnop-qrs",
        notes: "Duyệt giao diện bản mới",
        remind_before: 15,
        status: "upcoming",
        reminded: false,
        snooze_until: null,
        source_poll_slug: null,
        created_at: nowIso,
      },
    ];

    const pollSlug = `ca-phe-cuoi-tuan-${randomHex(4)}`;
    const s1 = `slot_${randomHex(6)}`;
    const s2 = `slot_${randomHex(6)}`;
    const s3 = `slot_${randomHex(6)}`;
    const s4 = `slot_${randomHex(6)}`;

    const poll2Slug = `hop-online-y-tuong-${randomHex(4)}`;

    const polls = [
      {
        slug: pollSlug,
        workspace_id: workspaceId,
        title: "Hẹn cà phê tám chuyện cuối tuần",
        meetup_type: "coffee",
        host_name: hostName || "Khoa",
        location: "The Coffee House / Highlands trung tâm",
        meeting_link: "",
        duration_minutes: 90,
        notes: "Mấy bạn chọn giúp mình các khung giờ rảnh nhé! Giờ nào đông người rảnh nhất mình chốt luôn.",
        allow_friend_slots: true,
        status: "open",
        confirmed_slot_id: null,
        created_at: nowIso,
      },
      {
        slug: poll2Slug,
        workspace_id: workspaceId,
        title: "Họp online brainstorm dự án mới",
        meetup_type: "online",
        host_name: hostName || "Khoa",
        location: "Google Meet",
        meeting_link: "https://meet.google.com/new",
        duration_minutes: 60,
        notes: "Họp nhanh 60 phút để chốt scope và chia việc.",
        allow_friend_slots: true,
        status: "open",
        confirmed_slot_id: null,
        created_at: nowIso,
      },
    ];

    const slots = [
      { id: s1, poll_slug: pollSlug, slot_date: tomorrow, start_time: "15:00", end_time: "16:30", proposed_by: "host", created_at: nowIso },
      { id: s2, poll_slug: pollSlug, slot_date: tomorrow, start_time: "19:00", end_time: "20:30", proposed_by: "host", created_at: nowIso },
      { id: s3, poll_slug: pollSlug, slot_date: dayAfter, start_time: "10:00", end_time: "11:30", proposed_by: "host", created_at: nowIso },
      { id: s4, poll_slug: pollSlug, slot_date: dayAfter, start_time: "15:30", end_time: "17:00", proposed_by: "host", created_at: nowIso },
      { id: `slot_${randomHex(6)}`, poll_slug: poll2Slug, slot_date: tomorrow, start_time: "14:00", end_time: "15:00", proposed_by: "host", created_at: nowIso },
      { id: `slot_${randomHex(6)}`, poll_slug: poll2Slug, slot_date: tomorrow, start_time: "20:00", end_time: "21:00", proposed_by: "host", created_at: nowIso },
      { id: `slot_${randomHex(6)}`, poll_slug: poll2Slug, slot_date: dayThree, start_time: "09:30", end_time: "10:30", proposed_by: "host", created_at: nowIso },
    ];

    const responses = [
      {
        id: `resp_${randomHex(6)}`,
        poll_slug: pollSlug,
        friend_name: "Minh Anh",
        friend_name_norm: "minh anh",
        note: "Chiều ngày mai hoặc sáng ngày kia mình đều tiện!",
        availability: { [s1]: "free", [s2]: "maybe", [s3]: "free", [s4]: "free" },
        updated_at: nowIso,
      },
      {
        id: `resp_${randomHex(6)}`,
        poll_slug: pollSlug,
        friend_name: "Đức Huy",
        friend_name_norm: "đức huy",
        note: "Mình ưu tiên sáng hoặc chiều ngày kia nha",
        availability: { [s1]: "free", [s3]: "free", [s4]: "maybe" },
        updated_at: nowIso,
      },
    ];

    return { events, polls, slots, responses };
  }

  // ---------- Unified Backend Adapter (Supabase | Local Python API | Browser Local) ----------
  async function localApiFetch(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
    return data;
  }

  // ---------- Supabase Gmail Auth Manager (Google OAuth + 6-digit Gmail OTP) ----------
  const Auth = {
    extractUser(rawUser) {
      if (!rawUser || !rawUser.id || !rawUser.email) return null;
      const meta = rawUser.user_metadata || {};
      const name = meta.full_name || meta.name || rawUser.email.split("@")[0];
      const avatar = meta.avatar_url || meta.picture || "";
      return { id: rawUser.id, email: rawUser.email, name, avatar };
    },

    saveSession(session) {
      if (!session || !session.access_token || !session.user) {
        this.clearSession();
        return null;
      }
      const user = session.user.email ? this.extractUser(session.user) || session.user : null;
      if (!user) return null;
      const expiresAt =
        session.expires_at ||
        Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600);
      const clean = {
        access_token: session.access_token,
        refresh_token: session.refresh_token || "",
        expires_at: expiresAt,
        user,
      };
      state.auth = clean;
      localStorage.setItem(LS_KEYS.authSession, JSON.stringify(clean));
      return clean;
    },

    clearSession() {
      state.auth = null;
      localStorage.removeItem(LS_KEYS.authSession);
    },

    loadSavedSession() {
      try {
        const raw = JSON.parse(localStorage.getItem(LS_KEYS.authSession) || "null");
        if (raw && raw.access_token && raw.user && raw.user.email) {
          state.auth = raw;
          return raw;
        }
      } catch {
        // ignore
      }
      return null;
    },

    async fetchUser(accessToken) {
      const { supabaseUrl, supabaseAnonKey } = getSupabaseConfig();
      const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!res.ok) throw new Error("Phiên đăng nhập Gmail đã hết hạn");
      const raw = await res.json();
      return this.extractUser(raw);
    },

    async refreshIfNeeded(force = false) {
      if (!state.auth || !state.auth.refresh_token) return state.auth;
      const nowSec = Math.floor(Date.now() / 1000);
      if (!force && state.auth.expires_at && state.auth.expires_at - nowSec > 120) {
        return state.auth;
      }
      const { supabaseUrl, supabaseAnonKey } = getSupabaseConfig();
      if (!supabaseUrl || !supabaseAnonKey) return state.auth;
      try {
        const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
          method: "POST",
          headers: {
            apikey: supabaseAnonKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ refresh_token: state.auth.refresh_token }),
        });
        if (!res.ok) {
          this.clearSession();
          return null;
        }
        const data = await res.json();
        return this.saveSession(data);
      } catch {
        return state.auth;
      }
    },

    async initFromUrlAndStorage() {
      this.loadSavedSession();

      // Capture OAuth / Magic Link callback from URL hash (#access_token=...)
      if (window.location.hash && window.location.hash.includes("access_token=")) {
        const hp = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const accessToken = hp.get("access_token");
        const refreshToken = hp.get("refresh_token") || "";
        const expiresIn = Number(hp.get("expires_in") || 3600);
        if (accessToken) {
          try {
            const user = await this.fetchUser(accessToken);
            if (user) {
              this.saveSession({
                access_token: accessToken,
                refresh_token: refreshToken,
                expires_in: expiresIn,
                user,
              });
              showToast(`✅ Đã xác minh Gmail: ${user.email}`);
            }
          } catch (err) {
            showToast(err.message);
          }
        }
        // Clean hash and restore pre-auth invite URL if Supabase redirected to root
        const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.search}`;
        history.replaceState({}, "", cleanUrl);
        const returnUrl = localStorage.getItem(LS_KEYS.postAuthReturn);
        if (returnUrl) {
          localStorage.removeItem(LS_KEYS.postAuthReturn);
          try {
            const parsedRet = new URL(returnUrl);
            if (parsedRet.origin === window.location.origin && parsedRet.search !== window.location.search) {
              history.replaceState({}, "", parsedRet.pathname + parsedRet.search);
            }
          } catch {
            // ignore
          }
        }
      } else if (state.auth) {
        await this.refreshIfNeeded(false);
      }
    },

    startGoogleLogin() {
      const { supabaseUrl } = getSupabaseConfig();
      if (!supabaseUrl) {
        showToast("Cần kết nối Supabase Cloud để đăng nhập Google/Gmail");
        return;
      }
      localStorage.setItem(LS_KEYS.postAuthReturn, window.location.href);
      const redirectTo = encodeURIComponent(window.location.href);
      window.location.href = `${supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`;
    },

    isValidGmail(email) {
      return /^[^\s@]+@(gmail\.com|googlemail\.com)$/i.test((email || "").trim());
    },

    async sendGmailOtp(email) {
      const clean = (email || "").trim().toLowerCase();
      if (!this.isValidGmail(clean)) {
        throw new Error("Vui lòng nhập đúng địa chỉ Gmail (đuôi @gmail.com)");
      }
      const { supabaseUrl, supabaseAnonKey } = getSupabaseConfig();
      if (!supabaseUrl || !supabaseAnonKey) {
        throw new Error("Cần kết nối Supabase Cloud để xác minh Gmail");
      }
      localStorage.setItem(LS_KEYS.postAuthReturn, window.location.href);
      const res = await fetch(`${supabaseUrl}/auth/v1/otp`, {
        method: "POST",
        headers: {
          apikey: supabaseAnonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: clean,
          create_user: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.msg || data.error_description || data.message || "Không gửi được mã xác minh về Gmail");
      }
      state.otpPendingEmail = clean;
      return clean;
    },

    async verifyGmailOtp(email, code) {
      const cleanEmail = (email || "").trim().toLowerCase();
      const cleanCode = (code || "").trim().replace(/\s+/g, "");
      if (!cleanEmail || cleanCode.length < 6) {
        throw new Error("Vui lòng nhập đủ mã xác minh 6 số gửi về Gmail");
      }
      const { supabaseUrl, supabaseAnonKey } = getSupabaseConfig();
      const tryVerify = async (type) => {
        const res = await fetch(`${supabaseUrl}/auth/v1/verify`, {
          method: "POST",
          headers: {
            apikey: supabaseAnonKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: cleanEmail, token: cleanCode, type }),
        });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, data };
      };

      let result = await tryVerify("email");
      if (!result.ok) {
        result = await tryVerify("magiclink");
      }
      if (!result.ok) {
        throw new Error(result.data.msg || result.data.error_description || "Mã xác minh không đúng hoặc đã hết hạn");
      }
      state.otpPendingEmail = "";
      return this.saveSession(result.data);
    },

    async signOut() {
      const { supabaseUrl, supabaseAnonKey } = getSupabaseConfig();
      if (state.auth && state.auth.access_token && supabaseUrl && supabaseAnonKey) {
        try {
          await fetch(`${supabaseUrl}/auth/v1/logout`, {
            method: "POST",
            headers: {
              apikey: supabaseAnonKey,
              Authorization: `Bearer ${state.auth.access_token}`,
            },
          });
        } catch {
          // ignore
        }
      }
      this.clearSession();
      state.otpPendingEmail = "";
    },
  };

  async function sbFetch(path, { method = "GET", body = null, prefer = null, cfg = null, useAuth = false, _retried = false } = {}) {
    const { supabaseUrl, supabaseAnonKey } = cfg || getSupabaseConfig();
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error("Chưa cấu hình Supabase URL & Anon Key");
    }
    if (useAuth && state.auth) {
      await Auth.refreshIfNeeded(false);
    }
    const headers = {
      apikey: supabaseAnonKey,
      "Content-Type": "application/json",
    };
    if (state.auth && state.auth.access_token) {
      headers.Authorization = `Bearer ${state.auth.access_token}`;
    } else if (supabaseAnonKey.startsWith("eyJ")) {
      headers.Authorization = `Bearer ${supabaseAnonKey}`;
    }
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && state.auth && state.auth.refresh_token && !_retried) {
      const refreshed = await Auth.refreshIfNeeded(true);
      if (refreshed) {
        return sbFetch(path, { method, body, prefer, cfg, useAuth, _retried: true });
      }
    }
    if (res.status === 204) return null;
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const msg = (data && (data.message || data.hint || data.details)) || `Supabase error (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function readBrowserDb() {
    try {
      const raw = localStorage.getItem(LS_KEYS.localDb);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.events) && Array.isArray(parsed.polls)) return parsed;
      }
    } catch {
      // ignore
    }
    const seed = buildDemoSeed(state.workspaceId, state.profile.display_name);
    localStorage.setItem(LS_KEYS.localDb, JSON.stringify(seed));
    return seed;
  }

  function writeBrowserDb(db) {
    localStorage.setItem(LS_KEYS.localDb, JSON.stringify(db));
  }

  async function detectBackendMode() {
    const cfg = getSupabaseConfig();
    if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
      state.backendMode = "supabase";
      return "supabase";
    }
    // Check if local python server.py is reachable
    if (window.location.protocol.startsWith("http") && (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")) {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (res.ok) {
          state.backendMode = "local_api";
          return "local_api";
        }
      } catch {
        // fallback to browser_local
      }
    }
    state.backendMode = "browser_local";
    return "browser_local";
  }

  const Backend = {
    async bootstrap() {
      if (state.backendMode === "local_api") {
        return await localApiFetch("/api/bootstrap");
      }
      if (state.backendMode === "supabase") {
        const ws = encodeURIComponent(state.workspaceId);
        const [events, polls] = await Promise.all([
          sbFetch(`rmt_events?workspace_id=eq.${ws}&order=event_date.asc,start_time.asc`),
          sbFetch(`rmt_polls?workspace_id=eq.${ws}&order=created_at.desc`),
        ]);

        // If brand-new workspace in Supabase, seed helpful starter data once
        if ((!events || events.length === 0) && (!polls || polls.length === 0) && !localStorage.getItem(`rmt_seeded_${state.workspaceId}`)) {
          localStorage.setItem(`rmt_seeded_${state.workspaceId}`, "1");
          const seed = buildDemoSeed(state.workspaceId, state.profile.display_name);
          await sbFetch("rmt_events", { method: "POST", body: seed.events, prefer: "return=minimal" });
          await sbFetch("rmt_polls", { method: "POST", body: seed.polls, prefer: "return=minimal" });
          await sbFetch("rmt_poll_slots", { method: "POST", body: seed.slots, prefer: "return=minimal" });
          await sbFetch("rmt_poll_responses", { method: "POST", body: seed.responses, prefer: "return=minimal" });
          return await this.bootstrap();
        }

        let slots = [];
        let responses = [];
        if (polls && polls.length) {
          const slugFilter = polls.map((p) => `"${p.slug.replace(/"/g, "")}"`).join(",");
          [slots, responses] = await Promise.all([
            sbFetch(`rmt_poll_slots?poll_slug=in.(${encodeURIComponent(slugFilter)})&order=slot_date.asc,start_time.asc`),
            sbFetch(`rmt_poll_responses?poll_slug=in.(${encodeURIComponent(slugFilter)})&order=updated_at.asc`),
          ]);
        }

        const fullPolls = (polls || []).map((p) =>
          enrichPoll(
            p,
            (slots || []).filter((s) => s.poll_slug === p.slug),
            (responses || []).filter((r) => r.poll_slug === p.slug),
            events || [],
            true
          )
        );

        // Also fetch Event Invites & verified Gmail RSVPs for this workspace
        let eventInvites = [];
        try {
          const invites = await sbFetch(`rmt_event_invites?workspace_id=eq.${ws}&order=created_at.desc`);
          let rsvps = [];
          if (invites && invites.length) {
            const codeFilter = invites.map((inv) => `"${inv.invite_code.replace(/"/g, "")}"`).join(",");
            rsvps = await sbFetch(`rmt_event_rsvps?invite_code=in.(${encodeURIComponent(codeFilter)})&order=updated_at.desc`);
          }
          eventInvites = (invites || []).map((inv) => ({
            invite: inv,
            rsvps: (rsvps || []).filter((r) => r.invite_code === inv.invite_code),
          }));
        } catch {
          eventInvites = [];
        }

        return { profile: loadLocalProfile(), events: events || [], polls: fullPolls, eventInvites };
      }

      // browser_local mode
      const db = readBrowserDb();
      const fullPolls = db.polls.map((p) =>
        enrichPoll(
          p,
          db.slots.filter((s) => s.poll_slug === p.slug),
          db.responses.filter((r) => r.poll_slug === p.slug),
          db.events,
          true
        )
      );
      return { profile: loadLocalProfile(), events: db.events, polls: fullPolls };
    },

    async updateProfile(profile) {
      saveLocalProfile(profile);
      if (state.backendMode === "local_api") {
        const res = await localApiFetch("/api/profile", { method: "PUT", body: JSON.stringify(profile) });
        return res.profile;
      }
      return profile;
    },

    async createEvent(payload) {
      if (timeToMin(payload.end_time) <= timeToMin(payload.start_time)) {
        throw new Error("Giờ kết thúc phải sau giờ bắt đầu");
      }
      if (state.backendMode === "local_api") {
        const res = await localApiFetch("/api/events", { method: "POST", body: JSON.stringify(payload) });
        return res.event;
      }
      const row = {
        id: `evt_${randomHex(10)}`,
        workspace_id: state.workspaceId,
        title: payload.title,
        category: payload.category || "personal",
        event_date: payload.event_date,
        start_time: payload.start_time,
        end_time: payload.end_time,
        location: payload.location || "",
        meeting_link: payload.meeting_link || "",
        notes: payload.notes || "",
        remind_before: Number(payload.remind_before ?? 15),
        status: "upcoming",
        reminded: false,
        snooze_until: null,
        source_poll_slug: payload.source_poll_slug || null,
        created_at: new Date().toISOString(),
      };
      if (state.backendMode === "supabase") {
        const res = await sbFetch("rmt_events", { method: "POST", body: row, prefer: "return=representation" });
        return res[0];
      }
      const db = readBrowserDb();
      db.events.push(row);
      writeBrowserDb(db);
      return row;
    },

    async updateEvent(id, patch) {
      if (patch.start_time && patch.end_time && timeToMin(patch.end_time) <= timeToMin(patch.start_time)) {
        throw new Error("Giờ kết thúc phải sau giờ bắt đầu");
      }
      if (state.backendMode === "local_api") {
        const res = await localApiFetch(`/api/events/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify(patch),
        });
        return res.event;
      }
      if (state.backendMode === "supabase") {
        const cleanPatch = { ...patch };
        if ("reminded" in cleanPatch) cleanPatch.reminded = Boolean(cleanPatch.reminded);
        const res = await sbFetch(`rmt_events?id=eq.${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: cleanPatch,
          prefer: "return=representation",
        });
        return res[0];
      }
      const db = readBrowserDb();
      const idx = db.events.findIndex((e) => e.id === id);
      if (idx >= 0) {
        db.events[idx] = { ...db.events[idx], ...patch };
        writeBrowserDb(db);
        return db.events[idx];
      }
      return null;
    },

    async deleteEvent(id) {
      if (state.backendMode === "local_api") {
        await localApiFetch(`/api/events/${encodeURIComponent(id)}`, { method: "DELETE" });
        return;
      }
      if (state.backendMode === "supabase") {
        await sbFetch(`rmt_events?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=minimal" });
        return;
      }
      const db = readBrowserDb();
      db.events = db.events.filter((e) => e.id !== id);
      writeBrowserDb(db);
    },

    async createPoll(payload) {
      if (state.backendMode === "local_api") {
        const res = await localApiFetch("/api/polls", { method: "POST", body: JSON.stringify(payload) });
        return res.poll;
      }
      const slug = slugify(payload.title);
      const nowIso = new Date().toISOString();
      const pollRow = {
        slug,
        workspace_id: state.workspaceId,
        title: payload.title,
        meetup_type: payload.meetup_type || "coffee",
        host_name: payload.host_name || "Bạn",
        location: payload.location || "",
        meeting_link: payload.meeting_link || "",
        duration_minutes: Number(payload.duration_minutes || 60),
        notes: payload.notes || "",
        allow_friend_slots: Boolean(payload.allow_friend_slots),
        status: "open",
        confirmed_slot_id: null,
        created_at: nowIso,
      };
      const slotRows = (payload.slots || []).map((s) => ({
        id: `slot_${randomHex(8)}`,
        poll_slug: slug,
        slot_date: s.slot_date,
        start_time: s.start_time,
        end_time: s.end_time,
        proposed_by: "host",
        created_at: nowIso,
      }));
      if (state.backendMode === "supabase") {
        await sbFetch("rmt_polls", { method: "POST", body: pollRow, prefer: "return=minimal" });
        if (slotRows.length) {
          await sbFetch("rmt_poll_slots", { method: "POST", body: slotRows, prefer: "return=minimal" });
        }
        return enrichPoll(pollRow, slotRows, [], state.events, true);
      }
      const db = readBrowserDb();
      db.polls.unshift(pollRow);
      db.slots.push(...slotRows);
      writeBrowserDb(db);
      return enrichPoll(pollRow, slotRows, [], db.events, true);
    },

    async deletePoll(slug) {
      if (state.backendMode === "local_api") {
        await localApiFetch(`/api/polls/${encodeURIComponent(slug)}`, { method: "DELETE" });
        return;
      }
      if (state.backendMode === "supabase") {
        await sbFetch(`rmt_polls?slug=eq.${encodeURIComponent(slug)}`, { method: "DELETE", prefer: "return=minimal" });
        return;
      }
      const db = readBrowserDb();
      db.polls = db.polls.filter((p) => p.slug !== slug);
      db.slots = db.slots.filter((s) => s.poll_slug !== slug);
      db.responses = db.responses.filter((r) => r.poll_slug !== slug);
      writeBrowserDb(db);
    },

    async getPublicPoll(slug) {
      if (state.backendMode === "local_api") {
        const res = await localApiFetch(`/api/polls/${encodeURIComponent(slug)}`);
        return res.poll;
      }
      if (state.backendMode === "supabase") {
        const enc = encodeURIComponent(slug);
        const [polls, slots, responses] = await Promise.all([
          sbFetch(`rmt_polls?slug=eq.${enc}`),
          sbFetch(`rmt_poll_slots?poll_slug=eq.${enc}&order=slot_date.asc,start_time.asc`),
          sbFetch(`rmt_poll_responses?poll_slug=eq.${enc}&order=updated_at.asc`),
        ]);
        if (!polls || !polls.length) {
          throw new Error("Không tìm thấy link hẹn lịch này");
        }
        return enrichPoll(polls[0], slots || [], responses || [], [], false);
      }
      const db = readBrowserDb();
      const poll = db.polls.find((p) => p.slug === slug);
      if (!poll) throw new Error("Không tìm thấy link hẹn lịch này (hãy kết nối Supabase để chia sẻ link cho bạn bè trên máy khác)");
      return enrichPoll(
        poll,
        db.slots.filter((s) => s.poll_slug === slug),
        db.responses.filter((r) => r.poll_slug === slug),
        db.events,
        false
      );
    },

    async submitFriendResponse(slug, { friend_name, note, availability, extra_slot }) {
      if (state.backendMode === "local_api") {
        const res = await localApiFetch(`/api/polls/${encodeURIComponent(slug)}/respond`, {
          method: "POST",
          body: JSON.stringify({ friend_name, note, availability, extra_slot }),
        });
        return res.poll;
      }

      const nowIso = new Date().toISOString();
      const availCopy = { ...availability };

      if (state.backendMode === "supabase") {
        if (extra_slot && extra_slot.slot_date && extra_slot.start_time && extra_slot.end_time) {
          if (timeToMin(extra_slot.end_time) <= timeToMin(extra_slot.start_time)) {
            throw new Error("Giờ kết thúc đề xuất thêm phải sau giờ bắt đầu");
          }
          const newSlotId = `slot_${randomHex(8)}`;
          await sbFetch("rmt_poll_slots", {
            method: "POST",
            body: {
              id: newSlotId,
              poll_slug: slug,
              slot_date: extra_slot.slot_date,
              start_time: extra_slot.start_time,
              end_time: extra_slot.end_time,
              proposed_by: friend_name,
              created_at: nowIso,
            },
            prefer: "return=minimal",
          });
          availCopy[newSlotId] = "free";
        }

        const norm = friend_name.trim().toLowerCase();
        await sbFetch("rmt_poll_responses?on_conflict=poll_slug,friend_name_norm", {
          method: "POST",
          body: {
            id: `resp_${randomHex(8)}`,
            poll_slug: slug,
            friend_name: friend_name.trim(),
            friend_name_norm: norm,
            note: note || "",
            availability: availCopy,
            updated_at: nowIso,
          },
          prefer: "resolution=merge-duplicates,return=minimal",
        });
        return await this.getPublicPoll(slug);
      }

      // browser_local
      const db = readBrowserDb();
      if (extra_slot && extra_slot.slot_date && extra_slot.start_time && extra_slot.end_time) {
        if (timeToMin(extra_slot.end_time) <= timeToMin(extra_slot.start_time)) {
          throw new Error("Giờ kết thúc đề xuất thêm phải sau giờ bắt đầu");
        }
        const newSlotId = `slot_${randomHex(8)}`;
        db.slots.push({
          id: newSlotId,
          poll_slug: slug,
          slot_date: extra_slot.slot_date,
          start_time: extra_slot.start_time,
          end_time: extra_slot.end_time,
          proposed_by: friend_name,
          created_at: nowIso,
        });
        availCopy[newSlotId] = "free";
      }
      const norm = friend_name.trim().toLowerCase();
      const idx = db.responses.findIndex((r) => r.poll_slug === slug && r.friend_name_norm === norm);
      const row = {
        id: idx >= 0 ? db.responses[idx].id : `resp_${randomHex(8)}`,
        poll_slug: slug,
        friend_name: friend_name.trim(),
        friend_name_norm: norm,
        note: note || "",
        availability: availCopy,
        updated_at: nowIso,
      };
      if (idx >= 0) db.responses[idx] = row;
      else db.responses.push(row);
      writeBrowserDb(db);
      return await this.getPublicPoll(slug);
    },

    async confirmPoll(slug, slotId, remindBefore = 15) {
      if (state.backendMode === "local_api") {
        return await localApiFetch(`/api/polls/${encodeURIComponent(slug)}/confirm`, {
          method: "POST",
          body: JSON.stringify({ slot_id: slotId, add_to_calendar: true, remind_before: remindBefore }),
        });
      }

      const poll = state.polls.find((p) => p.slug === slug);
      const slot = poll ? poll.slots.find((s) => s.id === slotId) : null;
      if (!poll || !slot) throw new Error("Không tìm thấy khung giờ cần chốt");

      const attendees = slot.free_names.length ? slot.free_names.join(", ") : "Bạn bè";
      const noteParts = [`Đã chốt từ link hẹn lịch (${attendees})`];
      if (poll.notes) noteParts.push(poll.notes);
      const category = poll.meetup_type === "coffee" ? "coffee" : poll.meetup_type === "online" ? "online" : "personal";

      if (state.backendMode === "supabase") {
        await sbFetch(`rmt_polls?slug=eq.${encodeURIComponent(slug)}`, {
          method: "PATCH",
          body: { status: "confirmed", confirmed_slot_id: slotId },
          prefer: "return=minimal",
        });
        await sbFetch(`rmt_events?workspace_id=eq.${encodeURIComponent(state.workspaceId)}&source_poll_slug=eq.${encodeURIComponent(slug)}`, {
          method: "DELETE",
          prefer: "return=minimal",
        });
        const evt = await this.createEvent({
          title: poll.title,
          category,
          event_date: slot.slot_date,
          start_time: slot.start_time,
          end_time: slot.end_time,
          location: poll.location,
          meeting_link: poll.meeting_link,
          notes: noteParts.join(" · "),
          remind_before: remindBefore,
          source_poll_slug: slug,
        });
        return { event: evt };
      }

      const db = readBrowserDb();
      const pIdx = db.polls.findIndex((p) => p.slug === slug);
      if (pIdx >= 0) {
        db.polls[pIdx].status = "confirmed";
        db.polls[pIdx].confirmed_slot_id = slotId;
      }
      db.events = db.events.filter((e) => e.source_poll_slug !== slug);
      const evt = {
        id: `evt_${randomHex(10)}`,
        workspace_id: state.workspaceId,
        title: poll.title,
        category,
        event_date: slot.slot_date,
        start_time: slot.start_time,
        end_time: slot.end_time,
        location: poll.location,
        meeting_link: poll.meeting_link,
        notes: noteParts.join(" · "),
        remind_before: remindBefore,
        status: "upcoming",
        reminded: false,
        snooze_until: null,
        source_poll_slug: slug,
        created_at: new Date().toISOString(),
      };
      db.events.push(evt);
      writeBrowserDb(db);
      return { event: evt };
    },

    async reopenPoll(slug) {
      if (state.backendMode === "local_api") {
        await localApiFetch(`/api/polls/${encodeURIComponent(slug)}/reopen`, { method: "POST", body: JSON.stringify({}) });
        return;
      }
      if (state.backendMode === "supabase") {
        await sbFetch(`rmt_polls?slug=eq.${encodeURIComponent(slug)}`, {
          method: "PATCH",
          body: { status: "open", confirmed_slot_id: null },
          prefer: "return=minimal",
        });
        return;
      }
      const db = readBrowserDb();
      const pIdx = db.polls.findIndex((p) => p.slug === slug);
      if (pIdx >= 0) {
        db.polls[pIdx].status = "open";
        db.polls[pIdx].confirmed_slot_id = null;
        writeBrowserDb(db);
      }
    },

    async upsertEventInvite(evt, inviteMessage) {
      if (state.backendMode !== "supabase") {
        throw new Error("Tính năng mời xác minh Gmail yêu cầu kết nối Supabase Cloud Online");
      }
      if (!state.auth || !state.auth.user) {
        throw new Error("Vui lòng đăng nhập & xác minh Gmail trước khi tạo link mời");
      }
      const existingBundle = state.eventInvites.get(evt.id);
      const nowIso = new Date().toISOString();
      const hostName = state.profile.display_name || state.auth.user.name || state.auth.user.email.split("@")[0];

      if (existingBundle && existingBundle.invite) {
        const inv = existingBundle.invite;
        const patch = {
          host_name: hostName,
          event_title: evt.title,
          event_category: evt.category || "personal",
          event_date: evt.event_date,
          start_time: evt.start_time,
          end_time: evt.end_time,
          location: evt.location || "",
          meeting_link: evt.meeting_link || "",
          notes: evt.notes || "",
          invite_message: (inviteMessage || "").trim(),
          updated_at: nowIso,
        };
        const updated = await sbFetch(`rmt_event_invites?invite_code=eq.${encodeURIComponent(inv.invite_code)}`, {
          method: "PATCH",
          body: patch,
          prefer: "return=representation",
          useAuth: true,
        });
        const newInv = (updated && updated[0]) || { ...inv, ...patch };
        return { invite: newInv, rsvps: existingBundle.rsvps || [] };
      }

      const inviteCode = slugify(evt.title);
      const row = {
        invite_code: inviteCode,
        event_id: evt.id,
        workspace_id: state.workspaceId,
        host_user_id: state.auth.user.id,
        host_email: state.auth.user.email.toLowerCase(),
        host_name: hostName,
        event_title: evt.title,
        event_category: evt.category || "personal",
        event_date: evt.event_date,
        start_time: evt.start_time,
        end_time: evt.end_time,
        location: evt.location || "",
        meeting_link: evt.meeting_link || "",
        notes: evt.notes || "",
        invite_message: (inviteMessage || "").trim(),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const created = await sbFetch("rmt_event_invites", {
        method: "POST",
        body: row,
        prefer: "return=representation",
        useAuth: true,
      });
      return { invite: (created && created[0]) || row, rsvps: [] };
    },

    async getPublicEventInvite(code) {
      if (state.backendMode !== "supabase") {
        throw new Error("Link mời sự kiện yêu cầu kết nối Supabase Cloud Online");
      }
      const enc = encodeURIComponent(code);
      const [invites, rsvps] = await Promise.all([
        sbFetch(`rmt_event_invites?invite_code=eq.${enc}`),
        sbFetch(`rmt_event_rsvps?invite_code=eq.${enc}&order=updated_at.desc`),
      ]);
      if (!invites || !invites.length) {
        throw new Error("Không tìm thấy lời mời sự kiện này");
      }
      return { invite: invites[0], rsvps: rsvps || [] };
    },

    async submitEventRsvp(code, { status, guest_name, note }) {
      if (state.backendMode !== "supabase") {
        throw new Error("Xác nhận tham gia yêu cầu kết nối Supabase Cloud Online");
      }
      if (!state.auth || !state.auth.user) {
        throw new Error("Bạn cần đăng nhập & xác minh Gmail trước khi xác nhận tham gia");
      }
      const nowIso = new Date().toISOString();
      const email = state.auth.user.email.toLowerCase();
      const row = {
        id: `rsvp_${randomHex(8)}`,
        invite_code: code,
        guest_user_id: state.auth.user.id,
        guest_email: email,
        guest_name: (guest_name || state.auth.user.name || email.split("@")[0]).trim(),
        guest_avatar: state.auth.user.avatar || "",
        status,
        note: (note || "").trim(),
        updated_at: nowIso,
      };
      await sbFetch("rmt_event_rsvps?on_conflict=invite_code,guest_email", {
        method: "POST",
        body: row,
        prefer: "resolution=merge-duplicates,return=minimal",
        useAuth: true,
      });
      return await this.getPublicEventInvite(code);
    },
  };

  // ---------- Toast, Audio & Clipboard ----------
  function showToast(msg) {
    const container = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 2900);
  }

  function playGentleChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [587.33, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + i * 0.16 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.16 + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.16);
        osc.stop(ctx.currentTime + i * 0.16 + 0.46);
      });
    } catch {
      // Ignore autoplay restriction
    }
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg || "Đã sao chép!");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(successMsg || "Đã sao chép!");
    }
  }

  // ---------- GitHub Pages-Native Routing (?poll=<slug> + legacy /poll/<slug>) ----------
  function getAppBaseUrl() {
    let path = window.location.pathname;
    path = path.replace(/\/poll\/[^/]+\/?$/, "/");
    return `${window.location.origin}${path}`;
  }

  function buildSharePollUrl(slug) {
    return `${getAppBaseUrl()}?poll=${encodeURIComponent(slug)}`;
  }

  function buildShareInviteUrl(code) {
    return `${getAppBaseUrl()}?invite=${encodeURIComponent(code)}`;
  }

  function getRoute() {
    const params = new URLSearchParams(window.location.search);
    const qInvite = params.get("invite");
    if (qInvite) return { mode: "event_invite", code: qInvite.trim() };

    const qPoll = params.get("poll");
    if (qPoll) return { mode: "friend", slug: qPoll.trim() };

    const m = window.location.pathname.match(/\/poll\/([^/]+)\/?$/);
    if (m) return { mode: "friend", slug: decodeURIComponent(m[1]) };

    return { mode: "host" };
  }

  function navigateToHost() {
    history.pushState({}, "", getAppBaseUrl());
    handleRoute();
  }

  function navigateToPoll(slug) {
    history.pushState({}, "", buildSharePollUrl(slug));
    handleRoute();
  }

  function navigateToInvite(code) {
    history.pushState({}, "", buildShareInviteUrl(code));
    handleRoute();
  }

  async function handleRoute() {
    const route = getRoute();
    const hostShell = document.getElementById("host-shell");
    const friendShell = document.getElementById("friend-shell");

    if (route.mode === "event_invite") {
      hostShell.classList.add("hidden");
      friendShell.classList.remove("hidden");
      await loadPublicEventInvite(route.code);
    } else if (route.mode === "friend") {
      hostShell.classList.add("hidden");
      friendShell.classList.remove("hidden");
      await loadFriendPoll(route.slug);
    } else {
      friendShell.classList.add("hidden");
      hostShell.classList.remove("hidden");
      await loadHostBootstrap();
    }
  }

  // ---------- Cloud Status Indicator & Modal ----------
  function renderCloudStatus() {
    const dot = document.getElementById("cloud-dot");
    const label = document.getElementById("cloud-label");
    dot.className = "status-dot";
    if (state.backendMode === "supabase") {
      dot.classList.add("online");
      label.textContent = "Cloud Online";
    } else if (state.backendMode === "local_api") {
      dot.classList.add("local");
      label.textContent = "Local Server";
    } else {
      dot.classList.add("offline");
      label.textContent = "Nối Supabase";
    }
  }

  function openCloudModal() {
    const cfg = getSupabaseConfig();
    document.getElementById("cloud-url").value = cfg.supabaseUrl || "";
    document.getElementById("cloud-key").value = cfg.supabaseAnonKey || "";
    document.getElementById("cloud-workspace-id").value = state.workspaceId;

    const banner = document.getElementById("cloud-status-banner");
    if (state.backendMode === "supabase") {
      banner.style.background = "var(--free-soft)";
      banner.style.borderColor = "var(--free-border)";
      banner.style.color = "var(--free)";
      banner.textContent = "✅ Đang kết nối Supabase Cloud Online — bạn bè ở mọi nơi có thể mở link và chọn giờ rảnh real-time!";
    } else if (state.backendMode === "local_api") {
      banner.style.background = "var(--online-soft)";
      banner.style.borderColor = "var(--online-border)";
      banner.style.color = "var(--online)";
      banner.textContent = "💻 Đang chạy chế độ Local Server (SQLite). Nhập Supabase URL & Key bên dưới nếu muốn đồng bộ lên GitHub Pages Online.";
    } else {
      banner.style.background = "var(--maybe-soft)";
      banner.style.borderColor = "var(--maybe-border)";
      banner.style.color = "var(--maybe)";
      banner.textContent = "🌐 Đang lưu tạm trên trình duyệt này. Kết nối Supabase (miễn phí) để bạn bè trên điện thoại khác mở link chọn lịch được!";
    }

    document.getElementById("modal-cloud").classList.remove("hidden");
  }

  // ---------- Host Data Loading & Rendering ----------
  async function loadHostBootstrap(silent = false) {
    try {
      const data = await Backend.bootstrap();
      state.profile = data.profile || state.profile;
      state.events = data.events || [];
      state.polls = data.polls || [];
      state.eventInvites = new Map();
      (data.eventInvites || []).forEach((bundle) => {
        if (bundle && bundle.invite) {
          state.eventInvites.set(bundle.invite.event_id, bundle);
        }
      });
      if (!state.selectedPollSlug || !state.polls.some((p) => p.slug === state.selectedPollSlug)) {
        state.selectedPollSlug = state.polls.length ? state.polls[0].slug : null;
      }
      renderHostAll();
      checkReminders();
    } catch (err) {
      if (!silent) showToast(`Lỗi tải dữ liệu: ${err.message}`);
    }
  }

  function renderHostAll() {
    renderCloudStatus();
    renderGmailAuthButton();
    renderHeaderProfile();
    renderSummaryStrip();
    renderWeekStrip();
    renderEventsList();
    renderDayTimeline();
    renderPollsSidebar();
    renderPollDetail();
    updateNotificationButton();
  }

  function renderGmailAuthButton() {
    const btn = document.getElementById("btn-gmail-auth");
    const icon = document.getElementById("gmail-icon");
    const label = document.getElementById("gmail-label");
    if (!btn) return;
    if (state.auth && state.auth.user) {
      btn.classList.add("gmail-verified");
      icon.textContent = "✓";
      label.textContent = state.auth.user.email;
      btn.title = `Gmail đã xác minh: ${state.auth.user.email}`;
    } else {
      btn.classList.remove("gmail-verified");
      icon.textContent = "📧";
      label.textContent = "Đăng nhập Gmail";
      btn.title = "Đăng nhập / Xác minh Gmail để mời bạn bè đi sự kiện";
    }
  }

  function renderHeaderProfile() {
    const name = state.profile.display_name || "Bạn";
    document.getElementById("profile-name").textContent = name;
    document.getElementById("profile-initial").textContent = name.charAt(0).toUpperCase();

    const upcomingCount = state.events.filter((e) => e.status !== "done").length;
    document.getElementById("badge-upcoming").textContent = upcomingCount;
    const openPollsCount = state.polls.filter((p) => p.status === "open").length;
    document.getElementById("badge-polls").textContent = openPollsCount;
  }

  function renderSummaryStrip() {
    const now = new Date();
    const todayIso = toISODate(now);
    const todayEvents = state.events.filter((e) => e.event_date === todayIso && e.status !== "done");
    document.getElementById("stat-today-count").textContent = `${todayEvents.length} lịch hẹn`;
    document.getElementById("stat-live-clock").textContent = `${WEEKDAYS_FULL[now.getDay()]}, ${pad2(now.getDate())}/${pad2(now.getMonth() + 1)} · ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

    const upcoming = state.events
      .filter((e) => e.status !== "done" && getEventEndDateTime(e) > now)
      .sort((a, b) => getEventStartDateTime(a) - getEventStartDateTime(b));

    if (upcoming.length) {
      const next = upcoming[0];
      const cd = formatCountdown(getEventStartDateTime(next), getEventEndDateTime(next));
      const cat = CATEGORY_META[next.category] || CATEGORY_META.personal;
      document.getElementById("stat-next-title").textContent = `${cat.emoji} ${next.title}`;
      document.getElementById("stat-next-countdown").textContent = `${formatDateShort(next.event_date)} · ${next.start_time}–${next.end_time} (${cd.text})`;
    } else {
      document.getElementById("stat-next-title").textContent = "Bạn đang rảnh hoàn toàn";
      document.getElementById("stat-next-countdown").textContent = "Thêm nhắc lịch cá nhân hoặc tạo link rủ bạn cà phê";
    }

    const openPolls = state.polls.filter((p) => p.status === "open");
    const totalResp = state.polls.reduce((acc, p) => acc + (p.response_count || 0), 0);
    document.getElementById("stat-open-polls").textContent = `${openPolls.length} link đang mở`;
    document.getElementById("stat-total-responses").textContent = `${totalResp} lượt phản hồi từ bạn bè`;
  }

  // ---------- Week Strip ----------
  function renderWeekStrip() {
    const container = document.getElementById("week-strip");
    const today = new Date();
    const todayIso = toISODate(today);

    document.getElementById("btn-date-all").classList.toggle("active", state.selectedDateFilter === null);
    document.getElementById("btn-date-today").classList.toggle("active", state.selectedDateFilter === todayIso);

    let html = "";
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      const iso = toISODate(d);
      const dayEvts = state.events.filter((e) => e.event_date === iso && e.status !== "done");
      const isFocused = state.selectedDateFilter === iso;
      const dotsHtml = dayEvts
        .slice(0, 4)
        .map((e) => `<span class="day-dot ${escapeHtml(e.category)}"></span>`)
        .join("");

      html += `
        <button type="button" class="day-card ${iso === todayIso ? "today" : ""} ${isFocused ? "selected" : ""}" data-date="${iso}">
          <span class="day-wd">${i === 0 ? "Hôm nay" : WEEKDAYS_SHORT[d.getDay()]}</span>
          <span class="day-num">${pad2(d.getDate())}</span>
          <span class="day-dots">${dotsHtml}</span>
          <span class="day-count-label">${dayEvts.length ? `${dayEvts.length} lịch` : "Rảnh"}</span>
        </button>
      `;
    }
    container.innerHTML = html;

    container.querySelectorAll(".day-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = btn.dataset.date;
        state.selectedDateFilter = d;
        state.timelineDate = d;
        renderWeekStrip();
        renderEventsList();
        renderDayTimeline();
      });
    });
  }

  // ---------- Events / Reminders List ----------
  function renderEventsList() {
    const container = document.getElementById("events-list");
    const heading = document.getElementById("agenda-heading");
    const sub = document.getElementById("agenda-sub");

    let list = [...state.events];

    if (state.categoryFilter === "done") {
      list = list.filter((e) => e.status === "done");
    } else {
      list = list.filter((e) => e.status !== "done");
      if (state.categoryFilter !== "all") {
        list = list.filter((e) => e.category === state.categoryFilter);
      }
    }

    if (state.selectedDateFilter) {
      list = list.filter((e) => e.event_date === state.selectedDateFilter);
      heading.textContent = `Lịch ngày ${formatDateLabel(state.selectedDateFilter)}`;
      sub.textContent = list.length
        ? `${list.length} lịch trong ngày — bấm "Hôm nay" hoặc "Tất cả sắp tới" để đổi góc nhìn`
        : "Ngày này bạn đang trống lịch, rất hợp để hẹn cà phê hoặc họp online!";
    } else {
      heading.textContent = state.categoryFilter === "done" ? "Lịch đã hoàn thành" : "Danh sách lịch sắp tới";
      sub.textContent = "Tự động đếm ngược và gửi thông báo nhắc trước giờ hẹn";
    }

    list.sort((a, b) => getEventStartDateTime(a) - getEventStartDateTime(b));

    if (!list.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🌿</div>
          <div class="empty-title">Không có lịch nào ở mục này</div>
          <p>Bạn có thể thêm lịch nhắc cá nhân hoặc tạo link hẹn bạn bè vào ngày rảnh này.</p>
          <div class="inline-actions" style="justify-content:center;margin-top:12px;">
            <button type="button" class="btn btn-secondary btn-sm" id="empty-add-evt">+ Thêm lịch nhắc</button>
            <button type="button" class="btn btn-primary btn-sm" id="empty-add-poll">☕ Hỏi lịch bạn bè</button>
          </div>
        </div>
      `;
      container.querySelector("#empty-add-evt")?.addEventListener("click", () => openEventModal(null, state.selectedDateFilter || toISODate(new Date())));
      container.querySelector("#empty-add-poll")?.addEventListener("click", () => openPollModal({ date: state.selectedDateFilter || toISODate(addDays(new Date(), 1)) }));
      return;
    }

    container.innerHTML = list
      .map((evt) => {
        const cat = CATEGORY_META[evt.category] || CATEGORY_META.personal;
        const startDt = getEventStartDateTime(evt);
        const endDt = getEventEndDateTime(evt);
        const cd = evt.status === "done"
          ? { text: "Đã xong", cls: "countdown-past" }
          : formatCountdown(startDt, endDt);

        const inviteBundle = state.eventInvites.get(evt.id);
        const goingCount = inviteBundle ? inviteBundle.rsvps.filter((r) => r.status === "going").length : 0;
        const totalRsvpCount = inviteBundle ? inviteBundle.rsvps.length : 0;
        const inviteBadgeHtml = inviteBundle
          ? `<span class="pill pill-free">💌 ${goingCount > 0 ? `${goingCount} bạn cùng đi` : `${totalRsvpCount} phản hồi`}</span>`
          : "";

        return `
          <article class="event-card cat-${escapeHtml(evt.category)} ${evt.status === "done" ? "is-done" : ""}" data-id="${escapeHtml(evt.id)}">
            <div class="event-top">
              <div>
                <h3 class="event-title">${escapeHtml(evt.title)}</h3>
                <div class="event-badges">
                  <span class="pill ${cat.pillClass}">${cat.emoji} ${cat.label}</span>
                  <span class="pill tabular">📅 ${formatDateShort(evt.event_date)} · ${evt.start_time} – ${evt.end_time}</span>
                  <span class="pill">🔔 Nhắc trước ${evt.remind_before}p</span>
                  ${inviteBadgeHtml}
                </div>
              </div>
              <span class="countdown-pill ${cd.cls}">${cd.text}</span>
            </div>
            ${(evt.location || evt.meeting_link) ? `
              <div class="event-meta">
                ${evt.location ? `<span>📍 ${escapeHtml(evt.location)}</span>` : ""}
                ${evt.meeting_link ? `<a href="${escapeHtml(evt.meeting_link)}" target="_blank" rel="noopener" style="color:var(--online);font-weight:700;">🔗 Mở link họp</a>` : ""}
              </div>
            ` : ""}
            ${evt.notes ? `<div class="event-notes">${escapeHtml(evt.notes)}</div>` : ""}
            <div class="event-actions">
              <button type="button" class="btn btn-primary btn-xs" data-action="invite" data-id="${escapeHtml(evt.id)}">
                💌 ${inviteBundle ? `Mời & Xem (${goingCount} đi cùng)` : "Mời bạn bè"}
              </button>
              <button type="button" class="btn btn-soft btn-xs" data-action="toggle-done" data-id="${escapeHtml(evt.id)}">
                ${evt.status === "done" ? "↩️ Mở lại" : "✅ Đánh dấu xong"}
              </button>
              <button type="button" class="btn btn-ghost btn-xs" data-action="edit" data-id="${escapeHtml(evt.id)}">✏️ Sửa</button>
              <button type="button" class="btn btn-ghost btn-xs" data-action="ics" data-id="${escapeHtml(evt.id)}">📥 Tải .ics</button>
              <button type="button" class="btn btn-danger-ghost btn-xs" data-action="delete" data-id="${escapeHtml(evt.id)}">🗑️ Xóa</button>
            </div>
          </article>
        `;
      })
      .join("");

    container.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        const evt = state.events.find((e) => e.id === id);
        if (!evt) return;
        if (action === "invite") {
          openEventInviteModal(evt);
        } else if (action === "toggle-done") {
          const nextStatus = evt.status === "done" ? "upcoming" : "done";
          await Backend.updateEvent(id, { status: nextStatus });
          showToast(nextStatus === "done" ? "Đã hoàn thành lịch hẹn!" : "Đã mở lại lịch hẹn");
          await loadHostBootstrap();
        } else if (action === "edit") {
          openEventModal(evt);
        } else if (action === "ics") {
          const desc = [evt.notes, evt.meeting_link ? `Link họp: ${evt.meeting_link}` : ""].filter(Boolean).join("\n");
          downloadIcs({
            title: evt.title,
            date: evt.event_date,
            start: evt.start_time,
            end: evt.end_time,
            location: evt.location || evt.meeting_link,
            description: desc,
            filename: `remind-me-time-${evt.id}.ics`,
            uid: evt.id,
          });
        } else if (action === "delete") {
          await Backend.deleteEvent(id);
          showToast("Đã xóa lịch hẹn");
          await loadHostBootstrap();
        }
      });
    });
  }

  // ---------- Day Free/Busy Visual Timeline ----------
  function computeFreeGaps(isoDate) {
    const dayStart = 8 * 60;
    const dayEnd = 21 * 60 + 30;
    const busy = state.events
      .filter((e) => e.event_date === isoDate && e.status !== "done")
      .map((e) => [Math.max(dayStart, timeToMin(e.start_time)), Math.min(dayEnd, timeToMin(e.end_time))])
      .filter(([s, e]) => e > s)
      .sort((a, b) => a[0] - b[0]);

    const merged = [];
    for (const [s, e] of busy) {
      if (!merged.length || s > merged[merged.length - 1][1]) merged.push([s, e]);
      else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
    }

    const gaps = [];
    let cursor = dayStart;
    for (const [s, e] of merged) {
      if (s - cursor >= 60) gaps.push({ start: minToTime(cursor), end: minToTime(s), mins: s - cursor });
      cursor = Math.max(cursor, e);
    }
    if (dayEnd - cursor >= 60) gaps.push({ start: minToTime(cursor), end: minToTime(dayEnd), mins: dayEnd - cursor });
    return gaps;
  }

  function renderDayTimeline() {
    const iso = state.timelineDate;
    document.getElementById("timeline-date-label").textContent = formatDateLabel(iso);

    const gaps = computeFreeGaps(iso);
    const gapsBox = document.getElementById("day-free-gaps");
    if (gaps.length) {
      gapsBox.innerHTML = `
        <div class="free-gaps-title">✨ Khung giờ trống bạn có thể rủ bạn bè (bấm để tạo link hẹn):</div>
        <div class="free-gap-chips">
          ${gaps
            .map((g) => {
              const suggestEnd = minToTime(Math.min(timeToMin(g.end), timeToMin(g.start) + 90));
              return `<button type="button" class="free-gap-chip" data-start="${g.start}" data-end="${suggestEnd}" title="Tạo link hẹn cà phê/họp vào khung giờ rảnh này">☕ ${g.start} – ${g.end}</button>`;
            })
            .join("")}
        </div>
      `;
      gapsBox.querySelectorAll(".free-gap-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          openPollModal({
            date: iso,
            initialSlots: [{ slot_date: iso, start_time: btn.dataset.start, end_time: btn.dataset.end }],
          });
        });
      });
    } else {
      gapsBox.innerHTML = `<div class="free-gaps-title" style="margin:0;">Lịch ngày này khá kín — thử chọn ngày khác để hẹn bạn bè nhé!</div>`;
    }

    const dayEvts = state.events.filter((e) => e.event_date === iso && e.status !== "done");
    const hours = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
    const timelineEl = document.getElementById("day-timeline");
    timelineEl.innerHTML = hours
      .map((h) => {
        const s = `${pad2(h)}:00`;
        const e = `${pad2(h + 1)}:00`;
        const hit = dayEvts.find((ev) => overlaps(s, e, ev.start_time, ev.end_time));
        if (hit) {
          const cat = CATEGORY_META[hit.category] || CATEGORY_META.personal;
          return `
            <div class="timeline-row">
              <div class="timeline-hour">${s}</div>
              <div class="timeline-slot is-busy cat-${escapeHtml(hit.category)}">
                <span class="truncate">${cat.emoji} ${escapeHtml(hit.title)}</span>
                <span class="tabular" style="font-size:11px;opacity:0.75;">${hit.start_time}–${hit.end_time}</span>
              </div>
            </div>
          `;
        }
        return `
          <div class="timeline-row">
            <div class="timeline-hour">${s}</div>
            <button type="button" class="timeline-slot is-free" data-hour="${s}" data-end="${e}">
              <span>Trống · Bấm để thêm lịch</span>
              <span>+</span>
            </button>
          </div>
        `;
      })
      .join("");

    timelineEl.querySelectorAll(".timeline-slot.is-free").forEach((btn) => {
      btn.addEventListener("click", () => openEventModal(null, iso, btn.dataset.hour, btn.dataset.end));
    });
  }

  // ---------- Polls Sidebar & Detail (Host View) ----------
  function renderPollsSidebar() {
    const listEl = document.getElementById("polls-list");
    if (!state.polls.length) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding:24px 10px;">
          <div class="empty-icon">☕</div>
          <div class="empty-title">Chưa có link hẹn nào</div>
          <p>Tạo link đề xuất giờ rảnh để gửi cho bạn bè chọn lịch nhé!</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = state.polls
      .map((p) => {
        const cat = CATEGORY_META[p.meetup_type] || CATEGORY_META.coffee;
        const isActive = p.slug === state.selectedPollSlug;
        const statusBadge =
          p.status === "confirmed"
            ? `<span class="pill pill-free">✅ Đã chốt</span>`
            : `<span class="pill pill-coffee">⏳ Đang hỏi</span>`;
        return `
          <button type="button" class="poll-list-item ${isActive ? "active" : ""}" data-slug="${escapeHtml(p.slug)}">
            <div class="poll-item-top">
              <span class="pill ${cat.pillClass}">${cat.emoji} ${cat.label}</span>
              ${statusBadge}
            </div>
            <div class="poll-item-title">${escapeHtml(p.title)}</div>
            <div class="poll-item-meta">
              <span>👥 ${p.response_count} bạn đã chọn</span>
              <span>🕒 ${p.slots.length} khung giờ</span>
            </div>
          </button>
        `;
      })
      .join("");

    listEl.querySelectorAll(".poll-list-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedPollSlug = btn.dataset.slug;
        renderPollsSidebar();
        renderPollDetail();
      });
    });
  }

  function downloadPollIcs(poll) {
    const targetSlot =
      (poll.confirmed_slot_id && poll.slots.find((s) => s.id === poll.confirmed_slot_id)) ||
      (poll.best_slot_id && poll.slots.find((s) => s.id === poll.best_slot_id)) ||
      poll.slots[0];
    if (!targetSlot) return;
    const desc = [
      `Người mời: ${poll.host_name}`,
      poll.notes || "",
      poll.meeting_link ? `Link họp online: ${poll.meeting_link}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    downloadIcs({
      title: poll.title,
      date: targetSlot.slot_date,
      start: targetSlot.start_time,
      end: targetSlot.end_time,
      location: poll.location || poll.meeting_link,
      description: desc,
      filename: `${poll.slug}.ics`,
      uid: `poll-${poll.slug}`,
    });
  }

  function renderPollDetail() {
    const pane = document.getElementById("poll-detail-pane");
    const poll = state.polls.find((p) => p.slug === state.selectedPollSlug);

    if (!poll) {
      pane.innerHTML = `
        <div class="card empty-state">
          <div class="empty-icon">🔗</div>
          <div class="empty-title">Tạo link hỏi lịch bạn bè đầu tiên</div>
          <p>Đề xuất các khung giờ bạn rảnh, gửi link qua Zalo/Messenger để bạn bè chọn giờ phù hợp nhất cho buổi cà phê hoặc họp online.</p>
          <button type="button" class="btn btn-primary" style="margin-top:12px;" id="btn-empty-create-poll">+ Tạo link hỏi lịch ngay</button>
        </div>
      `;
      pane.querySelector("#btn-empty-create-poll")?.addEventListener("click", () => openPollModal());
      return;
    }

    const cat = CATEGORY_META[poll.meetup_type] || CATEGORY_META.coffee;
    const shareUrl = buildSharePollUrl(poll.slug);
    const confirmedSlot = poll.confirmed_slot_id ? poll.slots.find((s) => s.id === poll.confirmed_slot_id) : null;
    const bestSlot = poll.best_slot_id ? poll.slots.find((s) => s.id === poll.best_slot_id) : null;

    const inviteMsg =
      `${cat.emoji} ${poll.title}\n` +
      `Mình là ${poll.host_name}. Mọi người bấm link chọn ngày giờ rảnh giúp mình nha (${poll.duration_minutes} phút` +
      `${poll.location ? ` · ${poll.location}` : ""}):\n${shareUrl}`;

    const offlineNoticeHtml =
      state.backendMode === "browser_local"
        ? `
          <div class="cloud-hint-banner" style="margin-bottom:14px;">
            <span>⚠️ Đang ở chế độ <strong>trình duyệt cục bộ</strong>. Để bạn bè trên máy khác mở link này và gửi lịch rảnh, hãy nối Supabase miễn phí.</span>
            <button type="button" class="btn btn-primary btn-xs" id="btn-inline-connect-cloud">☁️ Kết nối Supabase</button>
          </div>
        `
        : "";

    let highlightBannerHtml = "";
    if (poll.status === "confirmed" && confirmedSlot) {
      const attendees = confirmedSlot.free_names.length
        ? `Người tham gia: ${poll.host_name}, ${confirmedSlot.free_names.join(", ")}`
        : `Đã chốt và lưu vào lịch cá nhân của bạn`;
      highlightBannerHtml = `
        <div class="golden-banner confirmed">
          <div>
            <div class="golden-kicker" style="color:var(--online);">🎉 ĐÃ CHỐT LỊCH HẸN</div>
            <div class="golden-time">${formatDateLabel(confirmedSlot.slot_date)} · ${confirmedSlot.start_time} – ${confirmedSlot.end_time}</div>
            <div class="golden-sub">${escapeHtml(attendees)}</div>
          </div>
          <div class="inline-actions">
            <button type="button" class="btn btn-dark btn-sm" id="btn-download-poll-ics">📅 Tải lịch (.ics)</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-reopen-poll">Mở lại bình chọn</button>
          </div>
        </div>
      `;
    } else if (bestSlot) {
      highlightBannerHtml = `
        <div class="golden-banner">
          <div>
            <div class="golden-kicker">✨ KHUNG GIỜ VÀNG (NHIỀU NGƯỜI RẢNH NHẤT)</div>
            <div class="golden-time">${formatDateLabel(bestSlot.slot_date)} · ${bestSlot.start_time} – ${bestSlot.end_time}</div>
            <div class="golden-sub">
              ${bestSlot.free_count} bạn rảnh (${escapeHtml(bestSlot.free_names.join(", ") || "—")})${bestSlot.maybe_count ? ` · ${bestSlot.maybe_count} có thể` : ""}
              · ${bestSlot.host_busy ? "⚠️ Bạn có lịch trùng giờ này" : "✅ Bạn cũng đang rảnh!"}
            </div>
          </div>
          <button type="button" class="btn btn-success" id="btn-confirm-best" data-slot-id="${escapeHtml(bestSlot.id)}">
            ✅ Chốt giờ này &amp; Nhắc lịch
          </button>
        </div>
      `;
    } else {
      highlightBannerHtml = `
        <div class="golden-banner" style="background:var(--surface-soft);border-color:var(--border);">
          <div>
            <div class="golden-kicker" style="color:var(--ink-secondary);">ĐANG CHỜ PHẢN HỒI</div>
            <div class="golden-sub">Gửi link bên trên cho bạn bè — ngay khi có người chọn giờ rảnh, khung giờ trùng khớp nhất sẽ tự động nổi bật ở đây.</div>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="btn-preview-friend-2">👀 Thử chọn như bạn bè</button>
        </div>
      `;
    }

    const friendCols = poll.responses.map((r) => `<th class="vote-cell">${escapeHtml(r.friend_name)}</th>`).join("");

    const matrixRows = poll.slots
      .map((s) => {
        const isBest = poll.status === "open" && s.id === poll.best_slot_id;
        const isConfirmed = poll.status === "confirmed" && s.id === poll.confirmed_slot_id;
        const hostCell = s.host_busy
          ? `<span class="vote-chip vote-busy" title="${escapeHtml(s.host_conflicts.map((c) => `${c.title} (${c.start_time}-${c.end_time})`).join(", "))}">⚠️ Trùng lịch</span>`
          : `<span class="vote-chip vote-free">✅ Rảnh</span>`;

        const friendCells = poll.responses
          .map((r) => {
            const v = r.availability[s.id];
            if (v === "free") return `<td class="vote-cell"><span class="vote-chip vote-free">✅ Rảnh</span></td>`;
            if (v === "maybe") return `<td class="vote-cell"><span class="vote-chip vote-maybe">🤔 Có thể</span></td>`;
            return `<td class="vote-cell"><span class="vote-chip vote-none">—</span></td>`;
          })
          .join("");

        return `
          <tr class="${isConfirmed ? "is-confirmed" : isBest ? "is-best" : ""}">
            <td>
              <div style="font-weight:800;" class="tabular">${formatDateShort(s.slot_date)} · ${s.start_time}–${s.end_time}</div>
              <div style="font-size:11.5px;color:var(--ink-muted);">
                ${s.proposed_by !== "host" ? `💡 ${escapeHtml(s.proposed_by)} đề xuất thêm` : `${s.free_count} bạn rảnh${s.maybe_count ? `, ${s.maybe_count} có thể` : ""}`}
                ${isBest ? " · ⭐ Đề xuất tốt nhất" : ""}
                ${isConfirmed ? " · 🎉 Đã chốt" : ""}
              </div>
            </td>
            <td class="vote-cell">${hostCell}</td>
            ${friendCells}
            <td class="vote-cell">
              ${
                poll.status === "open"
                  ? `<button type="button" class="btn btn-soft btn-xs" data-confirm-slot="${escapeHtml(s.id)}">Chốt giờ này</button>`
                  : isConfirmed
                  ? `<span class="pill pill-free">Đã chốt</span>`
                  : `<span style="color:var(--ink-muted);font-size:12px;">—</span>`
              }
            </td>
          </tr>
        `;
      })
      .join("");

    const notesHtml = poll.responses
      .filter((r) => r.note)
      .map(
        (r) => `
          <div class="friend-note-item">
            <strong>${escapeHtml(r.friend_name)}:</strong> "${escapeHtml(r.note)}"
          </div>
        `
      )
      .join("");

    pane.innerHTML = `
      <div class="card">
        <div class="card-header-row wrap">
          <div>
            <div class="inline-actions" style="margin-bottom:6px;">
              <span class="pill ${cat.pillClass}">${cat.emoji} ${cat.label}</span>
              <span class="pill">⏱️ ${poll.duration_minutes} phút</span>
              ${poll.location ? `<span class="pill">📍 ${escapeHtml(poll.location)}</span>` : ""}
              ${poll.meeting_link ? `<a class="pill pill-online" href="${escapeHtml(poll.meeting_link)}" target="_blank" rel="noopener">🔗 Link họp</a>` : ""}
            </div>
            <h2 class="section-title" style="font-size:21px;">${escapeHtml(poll.title)}</h2>
            ${poll.notes ? `<p class="section-sub">${escapeHtml(poll.notes)}</p>` : ""}
          </div>
          <div class="inline-actions">
            <button type="button" class="btn btn-secondary btn-xs" id="btn-refresh-poll">🔄 Làm mới</button>
            <button type="button" class="btn btn-danger-ghost btn-xs" id="btn-delete-poll">🗑️ Xóa cuộc hẹn</button>
          </div>
        </div>

        ${offlineNoticeHtml}

        <div class="share-box" style="margin-bottom:16px;">
          <div class="share-box-label">🔗 Link tương tác gửi bạn bè chọn giờ rảnh</div>
          <div class="share-url-row">
            <input type="text" class="share-url-input" id="share-url-input" readonly value="${escapeHtml(shareUrl)}" />
            <button type="button" class="btn btn-primary btn-sm" id="btn-copy-link">📋 Chép link</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-invite">💬 Chép lời mời Zalo</button>
            <button type="button" class="btn btn-dark btn-sm" id="btn-open-friend-view">👀 Mở trang bạn bè</button>
          </div>
        </div>

        ${highlightBannerHtml}

        <div style="margin-top:18px;">
          <h3 class="section-title" style="font-size:15px;margin-bottom:10px;">Bảng tổng hợp khung giờ rảnh (${poll.responses.length} bạn đã trả lời)</h3>
          <div class="matrix-wrap">
            <table class="matrix-table">
              <thead>
                <tr>
                  <th>Ngày &amp; Khung giờ</th>
                  <th class="vote-cell">Bạn (${escapeHtml(poll.host_name)})</th>
                  ${friendCols}
                  <th class="vote-cell">Hành động</th>
                </tr>
              </thead>
              <tbody>${matrixRows}</tbody>
            </table>
          </div>
        </div>

        ${
          notesHtml
            ? `<div style="margin-top:16px;">
                 <h3 class="section-title" style="font-size:14px;">💬 Ghi chú từ bạn bè</h3>
                 <div class="notes-list">${notesHtml}</div>
               </div>`
            : ""
        }
      </div>
    `;

    pane.querySelector("#btn-inline-connect-cloud")?.addEventListener("click", openCloudModal);
    pane.querySelector("#btn-refresh-poll")?.addEventListener("click", async () => {
      await loadHostBootstrap();
      showToast("🔄 Đã cập nhật phản hồi mới nhất!");
    });
    pane.querySelector("#btn-copy-link")?.addEventListener("click", () => copyText(shareUrl, "Đã sao chép link gửi bạn bè!"));
    pane.querySelector("#btn-copy-invite")?.addEventListener("click", () => copyText(inviteMsg, "Đã sao chép lời mời kèm link — dán thẳng vào Zalo/Messenger!"));
    pane.querySelector("#btn-open-friend-view")?.addEventListener("click", () => navigateToPoll(poll.slug));
    pane.querySelector("#btn-preview-friend-2")?.addEventListener("click", () => navigateToPoll(poll.slug));
    pane.querySelector("#btn-download-poll-ics")?.addEventListener("click", () => downloadPollIcs(poll));

    pane.querySelector("#btn-confirm-best")?.addEventListener("click", (e) => {
      confirmPollSlot(poll.slug, e.currentTarget.dataset.slotId);
    });
    pane.querySelectorAll("[data-confirm-slot]").forEach((btn) => {
      btn.addEventListener("click", () => confirmPollSlot(poll.slug, btn.dataset.confirmSlot));
    });
    pane.querySelector("#btn-reopen-poll")?.addEventListener("click", async () => {
      await Backend.reopenPoll(poll.slug);
      showToast("Đã mở lại bình chọn khung giờ");
      await loadHostBootstrap();
    });
    pane.querySelector("#btn-delete-poll")?.addEventListener("click", async () => {
      await Backend.deletePoll(poll.slug);
      showToast("Đã xóa cuộc hẹn");
      await loadHostBootstrap();
    });
  }

  async function confirmPollSlot(slug, slotId) {
    try {
      const res = await Backend.confirmPoll(slug, slotId, state.profile.default_remind_before || 15);
      showToast("🎉 Đã chốt lịch & tự động thêm nhắc hẹn vào Lịch cá nhân!");
      if (res && res.event) state.timelineDate = res.event.event_date;
      await loadHostBootstrap();
    } catch (err) {
      showToast(err.message);
    }
  }

  // ---------- Modals: Personal Event ----------
  function openEventModal(evt = null, defaultDate = null, defaultStart = "09:00", defaultEnd = "10:00") {
    const modal = document.getElementById("modal-event");
    document.getElementById("modal-event-title").textContent = evt ? "Chỉnh sửa lịch hẹn" : "Thêm lịch cá nhân & nhắc hẹn";
    document.getElementById("evt-id").value = evt ? evt.id : "";
    document.getElementById("evt-title").value = evt ? evt.title : "";
    document.getElementById("evt-category").value = evt ? evt.category : "personal";
    document.getElementById("evt-remind").value = evt ? String(evt.remind_before) : String(state.profile.default_remind_before || 15);
    document.getElementById("evt-date").value = evt ? evt.event_date : (defaultDate || toISODate(new Date()));
    document.getElementById("evt-start").value = evt ? evt.start_time : defaultStart;
    document.getElementById("evt-end").value = evt ? evt.end_time : defaultEnd;
    document.getElementById("evt-location").value = evt ? evt.location : "";
    document.getElementById("evt-link").value = evt ? evt.meeting_link : "";
    document.getElementById("evt-notes").value = evt ? evt.notes : "";
    const inviteBtn = document.getElementById("btn-modal-invite-event");
    if (inviteBtn) {
      inviteBtn.classList.toggle("hidden", !evt);
    }
    updateEventConflictHint();
    modal.classList.remove("hidden");
    document.getElementById("evt-title").focus();
  }

  // ---------- Reusable Gmail Verification UI Widget ----------
  const GOOGLE_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3.01h3.88c2.27-2.09 3.58-5.17 3.58-8.84z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.26v3.11A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.27 14.27a7.2 7.2 0 0 1 0-4.54V6.62H1.26a12 12 0 0 0 0 10.76l4.01-3.11z"/><path fill="#EA4335" d="M12 4.77c1.76 0 3.35.61 4.6 1.8l3.45-3.45C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.26 6.62l4.01 3.11c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>`;

  function renderGmailAuthBoxHtml(prefix, subtitle) {
    const pending = state.otpPendingEmail;
    return `
      <div class="auth-gate-box" data-auth-box="${prefix}">
        <div>
          <strong style="font-size:15px;">🔐 Xác minh tài khoản Gmail</strong>
          <p class="hint-text" style="margin-top:3px;">${escapeHtml(subtitle)}</p>
        </div>

        <button type="button" class="btn-google" data-google-login="${prefix}">
          ${GOOGLE_SVG}
          <span>Đăng nhập nhanh bằng Google (Gmail)</span>
        </button>

        <div class="auth-divider">hoặc xác minh ngay bằng mã 6 số gửi về Gmail</div>

        <div class="form-group">
          <label for="${prefix}-otp-email">Địa chỉ Gmail của bạn</label>
          <div class="share-url-row">
            <input type="email" id="${prefix}-otp-email" class="share-url-input" placeholder="tenban@gmail.com" value="${escapeHtml(pending)}" />
            <button type="button" class="btn btn-primary btn-sm" data-send-otp="${prefix}">Gửi mã 6 số</button>
          </div>
        </div>

        <div class="form-group ${pending ? "" : "hidden"}" id="${prefix}-otp-step2">
          <label for="${prefix}-otp-code">Nhập mã xác minh 6 số trong hộp thư Gmail</label>
          <div class="share-url-row">
            <input type="text" id="${prefix}-otp-code" class="share-url-input tabular" inputmode="numeric" maxlength="8" placeholder="VD: 123456" />
            <button type="button" class="btn btn-success btn-sm" data-verify-otp="${prefix}">✅ Xác minh</button>
          </div>
          <span class="hint-text">Kiểm tra hộp thư đến (hoặc mục Spam/Quảng cáo) của <strong>${escapeHtml(pending)}</strong>.</span>
        </div>
      </div>
    `;
  }

  function bindGmailAuthBox(rootEl, prefix, onVerified) {
    rootEl.querySelector(`[data-google-login="${prefix}"]`)?.addEventListener("click", () => {
      Auth.startGoogleLogin();
    });

    rootEl.querySelector(`[data-send-otp="${prefix}"]`)?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const emailInput = rootEl.querySelector(`#${prefix}-otp-email`);
      const email = (emailInput?.value || "").trim();
      btn.disabled = true;
      btn.textContent = "Đang gửi...";
      try {
        await Auth.sendGmailOtp(email);
        showToast(`📧 Đã gửi mã 6 số tới ${email}!`);
        if (onVerified) onVerified(false);
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "Gửi mã 6 số";
      }
    });

    rootEl.querySelector(`[data-verify-otp="${prefix}"]`)?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const email = (rootEl.querySelector(`#${prefix}-otp-email`)?.value || state.otpPendingEmail || "").trim();
      const code = (rootEl.querySelector(`#${prefix}-otp-code`)?.value || "").trim();
      btn.disabled = true;
      btn.textContent = "Đang xác minh...";
      try {
        const session = await Auth.verifyGmailOtp(email, code);
        showToast(`✅ Đã xác minh Gmail: ${session.user.email}`);
        renderGmailAuthButton();
        if (onVerified) onVerified(true);
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "✅ Xác minh";
      }
    });
  }

  // ---------- Modal: Gmail Auth ----------
  function openAuthModal() {
    renderAuthModalBody();
    document.getElementById("modal-auth").classList.remove("hidden");
  }

  function renderAuthModalBody() {
    const body = document.getElementById("modal-auth-body");
    if (state.auth && state.auth.user) {
      const u = state.auth.user;
      body.innerHTML = `
        <div class="rsvp-guest-row" style="background:var(--free-soft);border-color:var(--free-border);">
          <div class="rsvp-guest-info">
            <div class="guest-avatar">${u.avatar ? `<img src="${escapeHtml(u.avatar)}" alt="" />` : escapeHtml((u.name || u.email).charAt(0).toUpperCase())}</div>
            <div>
              <div style="font-weight:800;">${escapeHtml(u.name)}</div>
              <div style="font-size:12.5px;color:var(--free);font-weight:700;">✓ ${escapeHtml(u.email)}</div>
            </div>
          </div>
          <span class="verified-badge">Đã xác minh</span>
        </div>
        <p class="hint-text">Tài khoản Gmail này sẽ hiển thị là <strong>Người mời đã xác minh</strong> khi bạn gửi lời mời sự kiện, hoặc dùng để xác nhận tham gia sự kiện từ bạn bè.</p>
        <div class="modal-footer">
          <button type="button" class="btn btn-danger-ghost btn-sm" id="btn-auth-signout">Đăng xuất Gmail</button>
          <button type="button" class="btn btn-primary btn-sm" data-close-auth="1">Đóng</button>
        </div>
      `;
      body.querySelector("#btn-auth-signout")?.addEventListener("click", async () => {
        await Auth.signOut();
        renderGmailAuthButton();
        renderAuthModalBody();
        showToast("Đã đăng xuất Gmail");
      });
      body.querySelector("[data-close-auth]")?.addEventListener("click", () => {
        document.getElementById("modal-auth").classList.add("hidden");
      });
      return;
    }

    body.innerHTML = renderGmailAuthBoxHtml(
      "modal-auth",
      "Đăng nhập Gmail để xác minh danh tính người mời và người tham gia sự kiện."
    );
    bindGmailAuthBox(body, "modal-auth", (verified) => {
      renderAuthModalBody();
      if (verified) {
        document.getElementById("modal-auth").classList.add("hidden");
        if (state.activeInviteEventId) {
          const evt = state.events.find((e) => e.id === state.activeInviteEventId);
          if (evt) openEventInviteModal(evt);
        }
      }
    });
  }

  // ---------- Modal: Event Invite & Verified RSVP Manager (Host Side) ----------
  async function openEventInviteModal(evt) {
    state.activeInviteEventId = evt.id;
    document.getElementById("modal-invite").classList.remove("hidden");
    renderEventInviteModal(evt);
  }

  function renderRsvpStatusPill(status) {
    if (status === "going") return `<span class="pill pill-free">✅ Cùng đi</span>`;
    if (status === "maybe") return `<span class="pill pill-maybe">🤔 Có thể</span>`;
    return `<span class="pill pill-danger">❌ Bận</span>`;
  }

  function renderEventInviteModal(evt) {
    const body = document.getElementById("modal-invite-body");
    const cat = CATEGORY_META[evt.category] || CATEGORY_META.personal;
    const bundle = state.eventInvites.get(evt.id);
    const invite = bundle ? bundle.invite : null;
    const rsvps = bundle ? bundle.rsvps : [];

    const eventSummaryHtml = `
      <div class="slot-picker-box" style="padding:13px 15px;">
        <div class="inline-actions">
          <span class="pill ${cat.pillClass}">${cat.emoji} ${cat.label}</span>
          <span class="pill tabular">📅 ${formatDateLabel(evt.event_date)} · ${evt.start_time} – ${evt.end_time}</span>
        </div>
        <div style="font-size:17px;font-weight:800;">${escapeHtml(evt.title)}</div>
        ${evt.location ? `<div style="font-size:13px;color:var(--ink-secondary);">📍 ${escapeHtml(evt.location)}</div>` : ""}
      </div>
    `;

    if (state.backendMode !== "supabase") {
      body.innerHTML = `
        ${eventSummaryHtml}
        <div class="inline-alert">⚠️ Tính năng gửi link mời xác minh Gmail yêu cầu kết nối Supabase Cloud Online.</div>
      `;
      return;
    }

    if (!state.auth || !state.auth.user) {
      body.innerHTML = `
        ${eventSummaryHtml}
        ${renderGmailAuthBoxHtml(
          "host-inv",
          "Để gửi link mời cho sự kiện này, bạn cần đăng nhập Gmail của mình để xác minh người mời trước."
        )}
      `;
      bindGmailAuthBox(body, "host-inv", () => renderEventInviteModal(evt));
      return;
    }

    const hostEmail = state.auth.user.email;
    const defaultMsg = invite ? invite.invite_message : `Đi "${evt.title}" cùng mình nhé!`;
    const shareUrl = invite ? buildShareInviteUrl(invite.invite_code) : "";
    const goingCount = rsvps.filter((r) => r.status === "going").length;
    const maybeCount = rsvps.filter((r) => r.status === "maybe").length;
    const declinedCount = rsvps.filter((r) => r.status === "declined").length;

    const rsvpListHtml = rsvps.length
      ? rsvps
          .map(
            (r) => `
              <div class="rsvp-guest-row">
                <div class="rsvp-guest-info">
                  <div class="guest-avatar">${r.guest_avatar ? `<img src="${escapeHtml(r.guest_avatar)}" alt="" />` : escapeHtml((r.guest_name || r.guest_email).charAt(0).toUpperCase())}</div>
                  <div>
                    <div style="font-weight:700;font-size:13.5px;">${escapeHtml(r.guest_name)}</div>
                    <div style="font-size:12px;color:var(--free);font-weight:600;">✓ ${escapeHtml(r.guest_email)}</div>
                    ${r.note ? `<div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">"${escapeHtml(r.note)}"</div>` : ""}
                  </div>
                </div>
                ${renderRsvpStatusPill(r.status)}
              </div>
            `
          )
          .join("")
      : `<div class="hint-text" style="text-align:center;padding:12px;">Chưa có bạn bè nào xác nhận. Gửi link mời để bạn bè đăng nhập Gmail và bấm xác nhận nhé!</div>`;

    body.innerHTML = `
      ${eventSummaryHtml}

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <span class="verified-badge">✓ Người mời đã xác minh: ${escapeHtml(hostEmail)}</span>
        <button type="button" class="btn btn-ghost btn-xs" id="btn-invite-switch-gmail">Đổi Gmail</button>
      </div>

      <div class="form-group">
        <label for="invite-msg-input">Lời nhắn gửi bạn bè</label>
        <div class="share-url-row">
          <input type="text" id="invite-msg-input" class="share-url-input" placeholder="VD: Đi Tiệc Tất Niên Vinalink cùng mình nhé!" value="${escapeHtml(defaultMsg)}" />
          <button type="button" class="btn btn-primary btn-sm" id="btn-generate-invite-link">
            ${invite ? "💾 Cập nhật lời mời" : "✨ Tạo link mời xác minh Gmail"}
          </button>
        </div>
      </div>

      ${
        invite
          ? `
            <div class="share-box">
              <div class="share-box-label">🔗 Link mời bạn bè xác nhận cùng đi (yêu cầu đăng nhập Gmail)</div>
              <div class="share-url-row">
                <input type="text" class="share-url-input" readonly value="${escapeHtml(shareUrl)}" />
                <button type="button" class="btn btn-primary btn-sm" id="btn-copy-invite-url">📋 Chép link</button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-invite-zalo">💬 Chép tin Zalo</button>
                <button type="button" class="btn btn-dark btn-sm" id="btn-preview-event-invite">👀 Mở trang mời</button>
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="font-size:14.5px;">Danh sách xác nhận (đã xác minh Gmail)</strong>
              <button type="button" class="btn btn-secondary btn-xs" id="btn-refresh-rsvps">🔄 Làm mới</button>
            </div>

            <div class="rsvp-stats-grid">
              <div class="rsvp-stat-box going">
                <div class="rsvp-stat-num">${goingCount}</div>
                <div class="rsvp-stat-lbl">✅ Cùng đi</div>
              </div>
              <div class="rsvp-stat-box maybe">
                <div class="rsvp-stat-num">${maybeCount}</div>
                <div class="rsvp-stat-lbl">🤔 Có thể</div>
              </div>
              <div class="rsvp-stat-box declined">
                <div class="rsvp-stat-num">${declinedCount}</div>
                <div class="rsvp-stat-lbl">❌ Bận</div>
              </div>
            </div>

            <div class="rsvp-guest-list">${rsvpListHtml}</div>
          `
          : `<div class="hint-text">Bấm <strong>"✨ Tạo link mời xác minh Gmail"</strong> để lấy link gửi cho bạn bè qua Zalo/Messenger. Khi bạn bè mở link, họ sẽ đăng nhập Gmail của mình để xác nhận có cùng đi sự kiện này hay không.</div>`
      }
    `;

    body.querySelector("#btn-invite-switch-gmail")?.addEventListener("click", openAuthModal);

    body.querySelector("#btn-generate-invite-link")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const msg = body.querySelector("#invite-msg-input").value.trim();
      btn.disabled = true;
      try {
        const res = await Backend.upsertEventInvite(evt, msg);
        state.eventInvites.set(evt.id, res);
        renderEventsList();
        renderEventInviteModal(evt);
        const url = buildShareInviteUrl(res.invite.invite_code);
        copyText(url, "💌 Đã tạo & sao chép link mời sự kiện!");
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    if (invite) {
      const zaloMsg =
        `💌 Lời mời tham gia: ${evt.title}\n` +
        `👤 Người mời: ${invite.host_name} (${invite.host_email})\n` +
        `📅 ${formatDateLabel(evt.event_date)} · ${evt.start_time} – ${evt.end_time}\n` +
        `${evt.location ? `📍 ${evt.location}\n` : ""}` +
        `${invite.invite_message ? `💬 "${invite.invite_message}"\n` : ""}` +
        `👉 Bấm link và đăng nhập Gmail để xác nhận đi cùng mình nhé:\n${shareUrl}`;

      body.querySelector("#btn-copy-invite-url")?.addEventListener("click", () => copyText(shareUrl, "📋 Đã sao chép link mời sự kiện!"));
      body.querySelector("#btn-copy-invite-zalo")?.addEventListener("click", () => copyText(zaloMsg, "💬 Đã chép lời mời Zalo kèm link!"));
      body.querySelector("#btn-preview-event-invite")?.addEventListener("click", () => {
        document.getElementById("modal-invite").classList.add("hidden");
        navigateToInvite(invite.invite_code);
      });
      body.querySelector("#btn-refresh-rsvps")?.addEventListener("click", async () => {
        await loadHostBootstrap();
        const freshEvt = state.events.find((x) => x.id === evt.id) || evt;
        renderEventInviteModal(freshEvt);
        showToast("🔄 Đã cập nhật danh sách xác nhận!");
      });
    }
  }

  // ---------- Friend Public Event Invite Page (?invite=<code>) ----------
  async function loadPublicEventInvite(code) {
    const container = document.getElementById("friend-content");
    container.innerHTML = `<div class="card empty-state"><div class="empty-icon">💌</div><div class="empty-title">Đang tải thiệp mời sự kiện...</div></div>`;
    try {
      const bundle = await Backend.getPublicEventInvite(code);
      state.publicEventInvite = bundle;
      state.rsvpSubmitted = false;
      if (state.auth && state.auth.user) {
        const mine = bundle.rsvps.find((r) => r.guest_email.toLowerCase() === state.auth.user.email.toLowerCase());
        state.rsvpDraftStatus = mine ? mine.status : "going";
      } else {
        state.rsvpDraftStatus = "going";
      }
      renderPublicEventInvite();
    } catch (err) {
      container.innerHTML = `
        <div class="card empty-state">
          <div class="empty-icon">🔎</div>
          <div class="empty-title">${escapeHtml(err.message)}</div>
          <p>Link lời mời có thể đã bị xóa hoặc không tồn tại.</p>
          <button type="button" class="btn btn-primary" style="margin-top:12px;" id="btn-inv-notfound-home">Về trang chủ</button>
        </div>
      `;
      container.querySelector("#btn-inv-notfound-home")?.addEventListener("click", navigateToHost);
    }
  }

  function renderPublicEventInvite() {
    const bundle = state.publicEventInvite;
    if (!bundle || !bundle.invite) return;
    const { invite, rsvps } = bundle;
    const container = document.getElementById("friend-content");
    const cat = CATEGORY_META[invite.event_category] || CATEGORY_META.personal;

    const startDt = parseISODate(invite.event_date);
    const [sh, sm] = invite.start_time.split(":").map(Number);
    startDt.setHours(sh || 0, sm || 0, 0, 0);
    const cd = formatCountdown(startDt);

    const goingList = rsvps.filter((r) => r.status === "going");
    const maybeList = rsvps.filter((r) => r.status === "maybe");
    const declinedList = rsvps.filter((r) => r.status === "declined");

    const user = state.auth && state.auth.user ? state.auth.user : null;
    const existingMine = user
      ? rsvps.find((r) => r.guest_email.toLowerCase() === user.email.toLowerCase())
      : null;

    const heroHtml = `
      <section class="invite-hero type-${escapeHtml(invite.event_category)}">
        <div class="inline-actions">
          <span class="pill ${cat.pillClass}">${cat.emoji} ${cat.label}</span>
          <span class="verified-badge">✓ Lời mời xác minh Gmail</span>
          <span class="countdown-pill ${cd.cls}">${cd.text}</span>
        </div>
        <h1 class="invite-title">${escapeHtml(invite.event_title)}</h1>
        <div class="invite-meta-grid">
          <div class="invite-meta-pill">👤 Người mời: <strong>${escapeHtml(invite.host_name)}</strong> (${escapeHtml(invite.host_email)})</div>
          <div class="invite-meta-pill tabular">📅 ${formatDateLabel(invite.event_date)} · ${invite.start_time} – ${invite.end_time}</div>
          ${invite.location ? `<div class="invite-meta-pill">📍 ${escapeHtml(invite.location)}</div>` : ""}
          ${invite.meeting_link ? `<a class="invite-meta-pill" style="color:var(--online);" href="${escapeHtml(invite.meeting_link)}" target="_blank" rel="noopener">🔗 Link tham gia online</a>` : ""}
        </div>
        ${invite.invite_message ? `<div class="invite-note-quote">"${escapeHtml(invite.invite_message)}"</div>` : ""}
        ${invite.notes ? `<div class="hint-text" style="margin-top:10px;">📝 ${escapeHtml(invite.notes)}</div>` : ""}
      </section>
    `;

    let rsvpSectionHtml = "";
    if (!user) {
      rsvpSectionHtml = `
        <section class="card">
          ${renderGmailAuthBoxHtml(
            "guest-rsvp",
            `Đăng nhập Gmail của bạn để xác minh danh tính và xác nhận có cùng đi "${invite.event_title}" với ${invite.host_name} hay không.`
          )}
        </section>
      `;
    } else {
      const displayNameVal = existingMine ? existingMine.guest_name : user.name;
      const noteVal = existingMine ? existingMine.note : "";
      const confirmedBanner =
        state.rsvpSubmitted || existingMine
          ? `
            <div class="golden-banner ${state.rsvpDraftStatus === "declined" ? "confirmed" : ""}">
              <div>
                <div class="golden-kicker">${
                  (existingMine?.status || state.rsvpDraftStatus) === "going"
                    ? "🎉 BẠN ĐÃ XÁC NHẬN CÙNG ĐI!"
                    : (existingMine?.status || state.rsvpDraftStatus) === "maybe"
                    ? "🤔 BẠN ĐÃ CHỌN: CÓ THỂ ĐI"
                    : "📌 BẠN ĐÃ BÁO BẬN"
                }</div>
                <div class="golden-sub">Đã xác minh bằng Gmail <strong>${escapeHtml(user.email)}</strong>. Bạn có thể thay đổi phản hồi bất cứ lúc nào bên dưới.</div>
              </div>
              <button type="button" class="btn btn-dark btn-sm" id="btn-guest-download-ics">📅 Lưu vào lịch (.ics)</button>
            </div>
          `
          : "";

      rsvpSectionHtml = `
        ${confirmedBanner}
        <form id="form-guest-rsvp" class="card" style="display:flex;flex-direction:column;gap:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span class="verified-badge">✓ Đang xác nhận bằng: ${escapeHtml(user.email)}</span>
            <button type="button" class="btn btn-ghost btn-xs" id="btn-guest-signout">Đổi Gmail khác</button>
          </div>

          <div>
            <strong style="font-size:15px;">Bạn có cùng đi sự kiện này với ${escapeHtml(invite.host_name)} không?</strong>
            <div class="rsvp-action-grid" style="margin-top:10px;">
              <button type="button" class="rsvp-choice-card ${state.rsvpDraftStatus === "going" ? "active-going" : ""}" data-rsvp-status="going">
                <span class="rsvp-emoji">✅</span>
                <span>Có, mình cùng đi!</span>
              </button>
              <button type="button" class="rsvp-choice-card ${state.rsvpDraftStatus === "maybe" ? "active-maybe" : ""}" data-rsvp-status="maybe">
                <span class="rsvp-emoji">🤔</span>
                <span>Để mình xem thêm</span>
              </button>
              <button type="button" class="rsvp-choice-card ${state.rsvpDraftStatus === "declined" ? "active-declined" : ""}" data-rsvp-status="declined">
                <span class="rsvp-emoji">❌</span>
                <span>Tiếc quá, mình bận</span>
              </button>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label for="rsvp-guest-name">Tên hiển thị của bạn *</label>
              <input type="text" id="rsvp-guest-name" required value="${escapeHtml(displayNameVal)}" placeholder="VD: Minh Anh..." />
            </div>
            <div class="form-group">
              <label for="rsvp-guest-note">Lời nhắn gửi ${escapeHtml(invite.host_name)} (tuỳ chọn)</label>
              <input type="text" id="rsvp-guest-note" value="${escapeHtml(noteVal)}" placeholder="VD: Hẹn gặp lúc 9h ở sảnh nhé!" />
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;gap:10px;padding-top:6px;border-top:1px solid var(--border);">
            <button type="submit" class="btn btn-primary" id="btn-submit-rsvp">✅ Gửi xác nhận (đã xác minh Gmail)</button>
          </div>
        </form>
      `;
    }

    const attendeesHtml = rsvps.length
      ? rsvps
          .map(
            (r) => `
              <div class="rsvp-guest-row">
                <div class="rsvp-guest-info">
                  <div class="guest-avatar">${r.guest_avatar ? `<img src="${escapeHtml(r.guest_avatar)}" alt="" />` : escapeHtml((r.guest_name || r.guest_email).charAt(0).toUpperCase())}</div>
                  <div>
                    <div style="font-weight:700;font-size:13.5px;">${escapeHtml(r.guest_name)}</div>
                    <div style="font-size:12px;color:var(--free);font-weight:600;">✓ ${escapeHtml(r.guest_email)}</div>
                    ${r.note ? `<div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">"${escapeHtml(r.note)}"</div>` : ""}
                  </div>
                </div>
                ${renderRsvpStatusPill(r.status)}
              </div>
            `
          )
          .join("")
      : `<div class="hint-text" style="text-align:center;padding:12px;">Hãy là người đầu tiên xác nhận đi cùng ${escapeHtml(invite.host_name)} nhé!</div>`;

    container.innerHTML = `
      ${heroHtml}
      ${rsvpSectionHtml}
      <section class="card" style="display:flex;flex-direction:column;gap:14px;">
        <div class="card-header-row" style="margin-bottom:0;">
          <div>
            <h2 class="section-title">Danh sách phản hồi (${rsvps.length})</h2>
            <p class="section-sub">Tất cả phản hồi đều đã xác minh qua tài khoản Gmail</p>
          </div>
          <div class="inline-actions">
            <span class="pill pill-free">✅ ${goingList.length} cùng đi</span>
            <span class="pill pill-maybe">🤔 ${maybeList.length} có thể</span>
            <span class="pill pill-danger">❌ ${declinedList.length} bận</span>
          </div>
        </div>
        <div class="rsvp-guest-list">${attendeesHtml}</div>
      </section>
    `;

    if (!user) {
      bindGmailAuthBox(container, "guest-rsvp", (verified) => {
        if (verified) loadPublicEventInvite(invite.invite_code);
        else renderPublicEventInvite();
      });
    } else {
      container.querySelector("#btn-guest-signout")?.addEventListener("click", async () => {
        await Auth.signOut();
        renderGmailAuthButton();
        renderPublicEventInvite();
        showToast("Đã đăng xuất Gmail");
      });

      container.querySelector("#btn-guest-download-ics")?.addEventListener("click", () => {
        const desc = [
          `Người mời: ${invite.host_name} (${invite.host_email})`,
          invite.invite_message || "",
          invite.notes || "",
          invite.meeting_link ? `Link: ${invite.meeting_link}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        downloadIcs({
          title: invite.event_title,
          date: invite.event_date,
          start: invite.start_time,
          end: invite.end_time,
          location: invite.location || invite.meeting_link,
          description: desc,
          filename: `${invite.invite_code}.ics`,
          uid: `inv-${invite.invite_code}`,
        });
      });

      container.querySelectorAll("[data-rsvp-status]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.rsvpDraftStatus = btn.dataset.rsvpStatus;
          container.querySelectorAll("[data-rsvp-status]").forEach((b) => {
            b.classList.remove("active-going", "active-maybe", "active-declined");
          });
          btn.classList.add(`active-${state.rsvpDraftStatus}`);
        });
      });

      container.querySelector("#form-guest-rsvp")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = container.querySelector("#btn-submit-rsvp");
        const guestName = container.querySelector("#rsvp-guest-name").value.trim();
        const note = container.querySelector("#rsvp-guest-note").value.trim();
        btn.disabled = true;
        btn.textContent = "Đang gửi xác nhận...";
        try {
          const updated = await Backend.submitEventRsvp(invite.invite_code, {
            status: state.rsvpDraftStatus,
            guest_name: guestName,
            note,
          });
          state.publicEventInvite = updated;
          state.rsvpSubmitted = true;
          showToast(
            state.rsvpDraftStatus === "going"
              ? "🎉 Đã xác nhận cùng đi sự kiện!"
              : "✅ Đã gửi phản hồi của bạn!"
          );
          renderPublicEventInvite();
        } catch (err) {
          showToast(err.message);
        } finally {
          btn.disabled = false;
        }
      });
    }
  }

  function updateEventConflictHint() {
    const id = document.getElementById("evt-id").value;
    const d = document.getElementById("evt-date").value;
    const s = document.getElementById("evt-start").value;
    const e = document.getElementById("evt-end").value;
    const hintEl = document.getElementById("evt-conflict-hint");
    if (!d || !s || !e) {
      hintEl.classList.add("hidden");
      return;
    }
    const conflicts = state.events.filter(
      (ev) => ev.id !== id && ev.status !== "done" && ev.event_date === d && overlaps(s, e, ev.start_time, ev.end_time)
    );
    if (conflicts.length) {
      hintEl.textContent = `⚠️ Lưu ý: Giờ này đang trùng với "${conflicts[0].title}" (${conflicts[0].start_time}–${conflicts[0].end_time})`;
      hintEl.classList.remove("hidden");
    } else {
      hintEl.classList.add("hidden");
    }
  }

  // ---------- Modals: Create Meetup Poll with Smart Free-Slot Picker ----------
  function openPollModal(opts = {}) {
    const modal = document.getElementById("modal-poll");
    const defaultDate = opts.date || toISODate(addDays(new Date(), 1));
    state.pollDraft = {
      meetup_type: opts.type || "coffee",
      activeDate: defaultDate,
      slots: opts.initialSlots ? [...opts.initialSlots] : [],
    };

    document.getElementById("poll-title").value = "";
    document.getElementById("poll-duration").value = "60";
    document.getElementById("poll-location").value = "";
    document.getElementById("poll-link").value = "";
    document.getElementById("poll-notes").value = "Bạn bấm chọn các khung giờ rảnh giúp mình nha!";
    document.getElementById("poll-allow-friend-slots").checked = true;
    document.getElementById("custom-slot-date").value = defaultDate;

    syncPollTypeUI();
    renderPollDateChips();
    renderPollTimeGrid();
    renderSelectedSlotsChips();

    modal.classList.remove("hidden");
    document.getElementById("poll-title").focus();
  }

  function syncPollTypeUI() {
    const type = state.pollDraft.meetup_type;
    document.querySelectorAll("#poll-type-selector .type-option").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.type === type);
    });
    const locInput = document.getElementById("poll-location");
    const titleInput = document.getElementById("poll-title");
    if (type === "coffee") {
      titleInput.placeholder = "VD: Hẹn cà phê cuối tuần, Cà phê trò chuyện...";
      locInput.placeholder = "VD: Highlands / The Coffee House / Quán quen";
    } else if (type === "online") {
      titleInput.placeholder = "VD: Họp online chốt dự án, Call trao đổi nhanh...";
      locInput.placeholder = "VD: Google Meet / Zoom / Microsoft Teams";
    } else {
      titleInput.placeholder = "VD: Ăn trưa nhóm bạn, Tụ họp cuối tuần...";
      locInput.placeholder = "VD: Địa điểm dự kiến";
    }
  }

  function findHostConflicts(isoDate, startTime, endTime) {
    return state.events.filter(
      (ev) => ev.status !== "done" && ev.event_date === isoDate && overlaps(startTime, endTime, ev.start_time, ev.end_time)
    );
  }

  function renderPollDateChips() {
    const container = document.getElementById("poll-date-chips");
    const today = new Date();
    let html = "";
    for (let i = 0; i < 14; i++) {
      const d = addDays(today, i);
      const iso = toISODate(d);
      const pickedCount = state.pollDraft.slots.filter((s) => s.slot_date === iso).length;
      const busyCount = state.events.filter((e) => e.event_date === iso && e.status !== "done").length;
      html += `
        <button type="button" class="date-chip ${iso === state.pollDraft.activeDate ? "active" : ""} ${pickedCount ? "has-picks" : ""}" data-date="${iso}">
          <div class="date-chip-wd">${i === 0 ? "Hôm nay" : WEEKDAYS_SHORT[d.getDay()]}</div>
          <div class="date-chip-d">${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}</div>
          <div class="date-chip-meta">${pickedCount ? `✓ ${pickedCount} giờ` : busyCount ? `${busyCount} lịch bận` : "Rảnh"}</div>
        </button>
      `;
    }
    container.innerHTML = html;
    container.querySelectorAll(".date-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.pollDraft.activeDate = btn.dataset.date;
        document.getElementById("custom-slot-date").value = btn.dataset.date;
        renderPollDateChips();
        renderPollTimeGrid();
      });
    });
  }

  function renderPollTimeGrid() {
    const date = state.pollDraft.activeDate;
    const duration = Number(document.getElementById("poll-duration").value || 60);
    document.getElementById("picker-active-date-label").textContent = `Chọn khung giờ cho ${formatDateLabel(date)}:`;

    const candidateStarts = ["08:30", "09:30", "10:30", "14:00", "15:30", "17:00", "19:00", "20:00"];
    const grid = document.getElementById("poll-time-grid");

    grid.innerHTML = candidateStarts
      .map((start) => {
        const end = minToTime(timeToMin(start) + duration);
        const conflicts = findHostConflicts(date, start, end);
        const isBusy = conflicts.length > 0;
        const isPicked = state.pollDraft.slots.some(
          (s) => s.slot_date === date && s.start_time === start && s.end_time === end
        );
        return `
          <button type="button" class="time-slot-btn ${isBusy ? "is-busy" : ""} ${isPicked ? "is-picked" : ""}"
            data-start="${start}" data-end="${end}" title="${isBusy ? `Trùng: ${escapeHtml(conflicts[0].title)}` : "Bạn đang rảnh giờ này"}">
            <span class="ts-range">${start} – ${end}</span>
            <span class="ts-status">${isPicked ? "✓ Đã chọn" : isBusy ? `⚠️ ${escapeHtml(conflicts[0].title)}` : "✅ Bạn rảnh"}</span>
          </button>
        `;
      })
      .join("");

    grid.querySelectorAll(".time-slot-btn").forEach((btn) => {
      btn.addEventListener("click", () => toggleDraftSlot(date, btn.dataset.start, btn.dataset.end));
    });
  }

  function toggleDraftSlot(slot_date, start_time, end_time) {
    const idx = state.pollDraft.slots.findIndex(
      (s) => s.slot_date === slot_date && s.start_time === start_time && s.end_time === end_time
    );
    if (idx >= 0) {
      state.pollDraft.slots.splice(idx, 1);
    } else {
      state.pollDraft.slots.push({ slot_date, start_time, end_time });
      state.pollDraft.slots.sort((a, b) => `${a.slot_date}${a.start_time}`.localeCompare(`${b.slot_date}${b.start_time}`));
    }
    renderPollDateChips();
    renderPollTimeGrid();
    renderSelectedSlotsChips();
  }

  function autoSuggestFreeSlots() {
    const duration = Number(document.getElementById("poll-duration").value || 60);
    const preferredStarts = ["09:30", "15:30", "19:00"];
    const baseDate = parseISODate(state.pollDraft.activeDate);
    let added = 0;

    for (let offset = 0; offset < 2; offset++) {
      const iso = toISODate(addDays(baseDate, offset));
      for (const start of preferredStarts) {
        const end = minToTime(timeToMin(start) + duration);
        if (findHostConflicts(iso, start, end).length === 0) {
          const exists = state.pollDraft.slots.some(
            (s) => s.slot_date === iso && s.start_time === start && s.end_time === end
          );
          if (!exists) {
            state.pollDraft.slots.push({ slot_date: iso, start_time: start, end_time: end });
            added++;
          }
        }
        if (added >= 4) break;
      }
      if (added >= 4) break;
    }

    state.pollDraft.slots.sort((a, b) => `${a.slot_date}${a.start_time}`.localeCompare(`${b.slot_date}${b.start_time}`));
    renderPollDateChips();
    renderPollTimeGrid();
    renderSelectedSlotsChips();
    showToast(added ? `✨ Đã tự chọn ${added} khung giờ bạn đang rảnh!` : "Các khung giờ rảnh đẹp đã được chọn rồi!");
  }

  function renderSelectedSlotsChips() {
    const countEl = document.getElementById("selected-slots-count");
    const chipsEl = document.getElementById("selected-slots-chips");
    countEl.textContent = state.pollDraft.slots.length;

    if (!state.pollDraft.slots.length) {
      chipsEl.innerHTML = `<span class="hint-text">Chưa chọn khung giờ nào — bấm vào các ô giờ bên trên hoặc nút "✨ Tự đề xuất giờ tôi rảnh".</span>`;
      return;
    }

    chipsEl.innerHTML = state.pollDraft.slots
      .map(
        (s, idx) => `
          <span class="picked-chip">
            ${formatDateShort(s.slot_date)} · ${s.start_time}–${s.end_time}
            <button type="button" data-remove-slot="${idx}" aria-label="Bỏ khung giờ này">✕</button>
          </span>
        `
      )
      .join("");

    chipsEl.querySelectorAll("[data-remove-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.pollDraft.slots.splice(Number(btn.dataset.removeSlot), 1);
        renderPollDateChips();
        renderPollTimeGrid();
        renderSelectedSlotsChips();
      });
    });
  }

  // ---------- Friend Public Invite View (?poll=<slug>) ----------
  async function loadFriendPoll(slug) {
    const container = document.getElementById("friend-content");
    container.innerHTML = `<div class="card empty-state"><div class="empty-icon">⏳</div><div class="empty-title">Đang tải lời mời hẹn lịch...</div></div>`;
    try {
      const poll = await Backend.getPublicPoll(slug);
      state.friendPoll = poll;
      state.friendSubmitted = false;

      const existing = state.friendPoll.responses.find(
        (r) => state.friendName && r.friend_name.trim().toLowerCase() === state.friendName.trim().toLowerCase()
      );
      if (existing) {
        state.friendAvail = { ...existing.availability };
        state.friendNote = existing.note || "";
      } else {
        state.friendAvail = {};
        state.friendNote = "";
      }
      renderFriendView();
    } catch (err) {
      container.innerHTML = `
        <div class="card empty-state">
          <div class="empty-icon">🔎</div>
          <div class="empty-title">${escapeHtml(err.message)}</div>
          <p>Link hẹn lịch có thể đã bị xóa hoặc chưa được đồng bộ lên Supabase.</p>
          <button type="button" class="btn btn-primary" style="margin-top:12px;" id="btn-notfound-home">Về trang chủ</button>
        </div>
      `;
      container.querySelector("#btn-notfound-home")?.addEventListener("click", navigateToHost);
    }
  }

  function renderFriendView() {
    const poll = state.friendPoll;
    if (!poll) return;
    const container = document.getElementById("friend-content");
    const cat = CATEGORY_META[poll.meetup_type] || CATEGORY_META.coffee;

    const confirmedSlot = poll.confirmed_slot_id ? poll.slots.find((s) => s.id === poll.confirmed_slot_id) : null;

    const slotsByDate = new Map();
    for (const s of poll.slots) {
      if (!slotsByDate.has(s.slot_date)) slotsByDate.set(s.slot_date, []);
      slotsByDate.get(s.slot_date).push(s);
    }

    const heroHtml = `
      <section class="invite-hero type-${escapeHtml(poll.meetup_type)}">
        <div class="inline-actions">
          <span class="pill ${cat.pillClass}">${cat.emoji} ${cat.label}</span>
          <span class="pill">👤 ${escapeHtml(poll.host_name)} mời bạn</span>
          ${
            poll.status === "confirmed"
              ? `<span class="pill pill-free">🎉 Đã chốt giờ</span>`
              : `<span class="pill pill-maybe">⏳ Đang hỏi giờ rảnh</span>`
          }
        </div>
        <h1 class="invite-title">${escapeHtml(poll.title)}</h1>
        <div class="invite-meta-grid">
          <div class="invite-meta-pill">⏱️ Thời lượng: ${poll.duration_minutes} phút</div>
          ${poll.location ? `<div class="invite-meta-pill">📍 ${escapeHtml(poll.location)}</div>` : ""}
          ${poll.meeting_link ? `<a class="invite-meta-pill" style="color:var(--online);" href="${escapeHtml(poll.meeting_link)}" target="_blank" rel="noopener">🔗 Link phòng họp online</a>` : ""}
          <div class="invite-meta-pill">👥 ${poll.response_count} bạn đã gửi lịch</div>
        </div>
        ${poll.notes ? `<div class="invite-note-quote">"${escapeHtml(poll.notes)}"</div>` : ""}
      </section>
    `;

    if (poll.status === "confirmed" && confirmedSlot) {
      const startDt = parseISODate(confirmedSlot.slot_date);
      const [h, m] = confirmedSlot.start_time.split(":").map(Number);
      startDt.setHours(h, m, 0, 0);
      const cd = formatCountdown(startDt);

      container.innerHTML = `
        ${heroHtml}
        <section class="card" style="text-align:center;padding:28px 22px;">
          <div style="font-size:40px;margin-bottom:6px;">🎉</div>
          <div class="golden-kicker" style="color:var(--online);">THỜI GIAN ĐÃ ĐƯỢC CHỐT</div>
          <h2 style="font-size:24px;font-weight:800;margin:6px 0;" class="tabular">
            ${formatDateLabel(confirmedSlot.slot_date)}<br/>${confirmedSlot.start_time} – ${confirmedSlot.end_time}
          </h2>
          <p class="section-sub" style="margin-bottom:16px;">${cd.text} · Tham gia: ${escapeHtml(poll.host_name)}${confirmedSlot.free_names.length ? `, ${escapeHtml(confirmedSlot.free_names.join(", "))}` : ""}</p>
          <div class="inline-actions" style="justify-content:center;">
            <button type="button" class="btn btn-primary" id="btn-friend-confirmed-ics">📅 Lưu vào lịch (.ics)</button>
            ${poll.meeting_link ? `<a class="btn btn-dark" href="${escapeHtml(poll.meeting_link)}" target="_blank" rel="noopener">💻 Mở link họp online</a>` : ""}
          </div>
        </section>
      `;
      container.querySelector("#btn-friend-confirmed-ics")?.addEventListener("click", () => downloadPollIcs(poll));
      return;
    }

    const existingFriendChips = poll.responses.length
      ? `
        <div style="margin-top:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--ink-muted);">
          <span>Đã trả lời:</span>
          ${poll.responses
            .map(
              (r) =>
                `<button type="button" class="chip-btn" data-load-friend="${escapeHtml(r.friend_name)}" title="Bấm để xem hoặc sửa lịch của ${escapeHtml(r.friend_name)}">${escapeHtml(r.friend_name)}</button>`
            )
            .join("")}
        </div>
      `
      : "";

    let groupsHtml = "";
    for (const [dateStr, slots] of slotsByDate.entries()) {
      groupsHtml += `
        <div class="friend-slot-group">
          <div class="friend-date-heading">📅 ${formatDateLabel(dateStr)}</div>
          <div class="friend-slots-grid">
            ${slots
              .map((s) => {
                const choice = state.friendAvail[s.id] || "";
                const votersText = s.free_names.length
                  ? `${s.free_count} bạn rảnh: ${s.free_names.join(", ")}`
                  : "Chưa ai chọn khung giờ này";
                return `
                  <div class="friend-slot-card ${choice === "free" ? "state-free" : choice === "maybe" ? "state-maybe" : ""}">
                    <div>
                      <div class="friend-slot-time">${s.start_time} – ${s.end_time}</div>
                      <div class="friend-slot-votes">${escapeHtml(votersText)}</div>
                    </div>
                    <div class="slot-choice-btns">
                      <button type="button" class="choice-btn ${choice === "free" ? "active-free" : ""}" data-slot="${escapeHtml(s.id)}" data-val="free">✅ Rảnh</button>
                      <button type="button" class="choice-btn ${choice === "maybe" ? "active-maybe" : ""}" data-slot="${escapeHtml(s.id)}" data-val="maybe">🤔 Có thể</button>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `;
    }

    const bestSlot = poll.best_slot_id ? poll.slots.find((s) => s.id === poll.best_slot_id) : null;
    const submittedBanner = state.friendSubmitted
      ? `
        <div class="golden-banner">
          <div>
            <div class="golden-kicker">✅ ĐÃ GỬI LỊCH RẢNH CỦA BẠN!</div>
            <div class="golden-sub">
              Cảm ơn <strong>${escapeHtml(state.friendName)}</strong>! ${escapeHtml(poll.host_name)} đã nhận được lịch của bạn.
              ${bestSlot ? `<br/>Khung giờ đông người rảnh nhất hiện tại: <strong>${formatDateShort(bestSlot.slot_date)} (${bestSlot.start_time}–${bestSlot.end_time})</strong>.` : ""}
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-xs" id="btn-friend-submitted-ics">📥 Lưu tạm .ics</button>
        </div>
      `
      : "";

    const defaultExtraDate = poll.slots.length ? poll.slots[0].slot_date : toISODate(addDays(new Date(), 1));

    container.innerHTML = `
      ${heroHtml}
      ${submittedBanner}

      <form id="friend-respond-form" class="card" style="display:flex;flex-direction:column;gap:16px;">
        <div class="form-row">
          <div class="form-group">
            <label for="friend-name-input">1. Tên của bạn *</label>
            <input type="text" id="friend-name-input" required placeholder="VD: Minh Anh, Tuấn..." value="${escapeHtml(state.friendName)}" />
            ${existingFriendChips}
          </div>
          <div class="form-group">
            <label for="friend-note-input">Lời nhắn (tuỳ chọn)</label>
            <input type="text" id="friend-note-input" placeholder="VD: Mình ưu tiên quán khu trung tâm nha" value="${escapeHtml(state.friendNote)}" />
          </div>
        </div>

        <div>
          <div class="card-header-row" style="margin-bottom:4px;">
            <div>
              <strong style="font-size:15px;">2. Bạn rảnh vào khung giờ nào?</strong>
              <p class="hint-text">Bấm "✅ Rảnh" vào tất cả các giờ bạn có thể tham gia (có thể chọn nhiều giờ)</p>
            </div>
            <button type="button" class="btn btn-soft btn-xs" id="btn-friend-select-all">Chọn rảnh tất cả</button>
          </div>
          ${groupsHtml}
        </div>

        ${
          poll.allow_friend_slots
            ? `
              <details class="slot-picker-box" style="padding:12px 14px;">
                <summary style="cursor:pointer;font-weight:700;font-size:13.5px;">➕ Bận các giờ trên? Đề xuất thêm khung giờ bạn rảnh</summary>
                <div class="custom-slot-row" style="border-top:none;padding-top:10px;">
                  <input type="date" id="friend-extra-date" value="${escapeHtml(defaultExtraDate)}" />
                  <input type="time" id="friend-extra-start" value="18:30" />
                  <span>đến</span>
                  <input type="time" id="friend-extra-end" value="19:30" />
                  <label class="checkbox-row" style="margin-left:4px;">
                    <input type="checkbox" id="friend-extra-enabled" />
                    <span>Gửi kèm giờ này</span>
                  </label>
                </div>
              </details>
            `
            : ""
        }

        <div style="display:flex;justify-content:flex-end;gap:10px;align-items:center;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border);">
          <span class="hint-text" id="friend-picked-summary">Đã chọn ${Object.keys(state.friendAvail).length} khung giờ</span>
          <button type="submit" class="btn btn-primary" id="btn-submit-friend">✅ Gửi lịch rảnh của mình</button>
        </div>
      </form>
    `;

    container.querySelector("#btn-friend-submitted-ics")?.addEventListener("click", () => downloadPollIcs(poll));

    container.querySelectorAll(".choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.slot;
        const val = btn.dataset.val;
        if (state.friendAvail[sid] === val) delete state.friendAvail[sid];
        else state.friendAvail[sid] = val;
        state.friendName = container.querySelector("#friend-name-input").value;
        state.friendNote = container.querySelector("#friend-note-input").value;
        renderFriendView();
      });
    });

    container.querySelector("#btn-friend-select-all")?.addEventListener("click", () => {
      state.friendName = container.querySelector("#friend-name-input").value;
      state.friendNote = container.querySelector("#friend-note-input").value;
      poll.slots.forEach((s) => {
        state.friendAvail[s.id] = "free";
      });
      renderFriendView();
    });

    container.querySelectorAll("[data-load-friend]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.loadFriend;
        const resp = poll.responses.find((r) => r.friend_name === name);
        if (!resp) return;
        state.friendName = resp.friend_name;
        state.friendNote = resp.note || "";
        state.friendAvail = { ...resp.availability };
        renderFriendView();
        showToast(`Đã tải lựa chọn của ${name} để chỉnh sửa`);
      });
    });

    container.querySelector("#friend-respond-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = container.querySelector("#friend-name-input").value.trim();
      const note = container.querySelector("#friend-note-input").value.trim();
      if (!name) {
        showToast("Vui lòng nhập tên của bạn");
        return;
      }

      let extraSlot = null;
      const extraToggle = container.querySelector("#friend-extra-enabled");
      if (extraToggle && extraToggle.checked) {
        extraSlot = {
          slot_date: container.querySelector("#friend-extra-date").value,
          start_time: container.querySelector("#friend-extra-start").value,
          end_time: container.querySelector("#friend-extra-end").value,
        };
      }

      if (Object.keys(state.friendAvail).length === 0 && !extraSlot) {
        showToast("Hãy chọn ít nhất 1 khung giờ bạn rảnh hoặc đề xuất thêm giờ mới nhé!");
        return;
      }

      try {
        const updatedPoll = await Backend.submitFriendResponse(poll.slug, {
          friend_name: name,
          note,
          availability: state.friendAvail,
          extra_slot: extraSlot,
        });
        state.friendName = name;
        state.friendNote = note;
        localStorage.setItem(LS_KEYS.friendName, name);
        state.friendPoll = updatedPoll;
        const updatedSelf = updatedPoll.responses.find((r) => r.friend_name.toLowerCase() === name.toLowerCase());
        if (updatedSelf) state.friendAvail = { ...updatedSelf.availability };
        state.friendSubmitted = true;
        showToast("🎉 Đã gửi lịch rảnh thành công!");
        renderFriendView();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  // ---------- Live Reminder Engine ----------
  function updateNotificationButton() {
    const btn = document.getElementById("btn-notify-toggle");
    const label = document.getElementById("notify-label");
    if (!("Notification" in window)) {
      label.textContent = "Nhắc trong app";
      return;
    }
    if (Notification.permission === "granted") {
      btn.classList.add("active-notify");
      label.textContent = "Đã bật nhắc";
    } else if (Notification.permission === "denied") {
      btn.classList.remove("active-notify");
      label.textContent = "Bị chặn TB";
    } else {
      btn.classList.remove("active-notify");
      label.textContent = "Bật thông báo";
    }
  }

  function checkReminders() {
    if (getRoute().mode !== "host") return;
    const now = new Date();
    let changed = false;

    for (const evt of state.events) {
      if (evt.status === "done" || evt.reminded) continue;
      if (state.shownReminderIds.has(evt.id)) continue;

      const startDt = getEventStartDateTime(evt);
      const endDt = getEventEndDateTime(evt);
      if (now > endDt) continue;

      let triggerAt = new Date(startDt.getTime() - (evt.remind_before || 15) * 60000);
      if (evt.snooze_until) triggerAt = new Date(evt.snooze_until);

      if (now >= triggerAt) {
        state.shownReminderIds.add(evt.id);
        state.activeReminders.set(evt.id, evt);
        changed = true;
        playGentleChime();
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification(`⏰ Nhắc lịch: ${evt.title}`, {
            body: `${evt.start_time}–${evt.end_time}${evt.location ? ` · ${evt.location}` : ""}`,
          });
        }
      }
    }

    if (changed) renderReminderStack();
  }

  function renderReminderStack() {
    const stack = document.getElementById("reminder-stack");
    const items = Array.from(state.activeReminders.values());
    if (!items.length) {
      stack.innerHTML = "";
      return;
    }
    stack.innerHTML = items
      .map(
        (evt) => `
          <div class="reminder-alert" data-rem-id="${escapeHtml(evt.id)}">
            <div class="reminder-alert-kicker">⏰ ĐẾN GIỜ NHẮC LỊCH</div>
            <div class="reminder-alert-title">${escapeHtml(evt.title)}</div>
            <div class="reminder-alert-meta">📅 ${formatDateShort(evt.event_date)} · ${evt.start_time}–${evt.end_time}${evt.location ? ` · ${escapeHtml(evt.location)}` : ""}</div>
            <div class="reminder-alert-actions">
              <button type="button" class="btn btn-primary btn-xs" data-rem-action="done" data-id="${escapeHtml(evt.id)}">✅ Đã xong</button>
              <button type="button" class="btn btn-secondary btn-xs" style="background:rgba(255,255,255,0.14);color:#fff;border:none;" data-rem-action="snooze" data-id="${escapeHtml(evt.id)}">💤 Báo lại 10p</button>
              <button type="button" class="btn btn-ghost btn-xs" style="color:#ccc;" data-rem-action="dismiss" data-id="${escapeHtml(evt.id)}">Đóng</button>
            </div>
          </div>
        `
      )
      .join("");

    stack.querySelectorAll("[data-rem-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.remAction;
        state.activeReminders.delete(id);
        renderReminderStack();
        if (action === "done") {
          await Backend.updateEvent(id, { status: "done", reminded: 1 });
          await loadHostBootstrap();
        } else if (action === "snooze") {
          const snoozeUntil = new Date(Date.now() + 10 * 60000).toISOString();
          state.shownReminderIds.delete(id);
          await Backend.updateEvent(id, { snooze_until: snoozeUntil, reminded: 0 });
          showToast("Sẽ báo lại sau 10 phút");
          await loadHostBootstrap();
        } else {
          await Backend.updateEvent(id, { reminded: 1 });
        }
      });
    });
  }

  // ---------- Global Events Setup ----------
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.getElementById("view-schedule").classList.toggle("hidden", tab !== "schedule");
    document.getElementById("view-polls").classList.toggle("hidden", tab !== "polls");
  }

  function bindGlobalEvents() {
    window.addEventListener("popstate", handleRoute);

    document.getElementById("brand-home").addEventListener("click", (e) => {
      e.preventDefault();
      switchTab("schedule");
    });

    document.getElementById("friend-brand-link").addEventListener("click", (e) => {
      e.preventDefault();
      navigateToHost();
    });

    document.getElementById("btn-back-to-host").addEventListener("click", () => {
      navigateToHost();
      switchTab("polls");
    });

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.getElementById("btn-gmail-auth").addEventListener("click", openAuthModal);
    document.getElementById("btn-cloud-sync").addEventListener("click", openCloudModal);
    document.getElementById("btn-modal-invite-event").addEventListener("click", () => {
      const evtId = document.getElementById("evt-id").value;
      const evt = state.events.find((e) => e.id === evtId);
      if (!evt) return;
      document.getElementById("modal-event").classList.add("hidden");
      openEventInviteModal(evt);
    });
    document.getElementById("btn-new-event").addEventListener("click", () => openEventModal());
    document.getElementById("btn-new-poll").addEventListener("click", () => openPollModal());
    document.getElementById("btn-sidebar-new-poll").addEventListener("click", () => openPollModal());
    document.getElementById("btn-propose-from-day").addEventListener("click", () => {
      openPollModal({ date: state.timelineDate });
      autoSuggestFreeSlots();
    });

    // Cloud sync modal actions
    document.getElementById("form-cloud").addEventListener("submit", async (e) => {
      e.preventDefault();
      const url = document.getElementById("cloud-url").value.trim().replace(/\/+$/, "");
      const key = document.getElementById("cloud-key").value.trim();
      if (!url || !key) {
        showToast("Vui lòng nhập đầy đủ Supabase Project URL và Anon Key");
        return;
      }
      try {
        await sbFetch("rmt_polls?select=slug&limit=1", { cfg: { supabaseUrl: url, supabaseAnonKey: key } });
        localStorage.setItem(LS_KEYS.supabaseCfg, JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key }));
        state.backendMode = "supabase";
        document.getElementById("modal-cloud").classList.add("hidden");
        showToast("✅ Đã kết nối Supabase Cloud thành công!");
        await loadHostBootstrap();
      } catch (err) {
        showToast(`Chưa kết nối được: ${err.message}`);
      }
    });

    document.getElementById("btn-copy-config-js").addEventListener("click", () => {
      const url = document.getElementById("cloud-url").value.trim().replace(/\/+$/, "");
      const key = document.getElementById("cloud-key").value.trim();
      const snippet = `window.RMT_CONFIG = {\n  supabaseUrl: ${JSON.stringify(url)},\n  supabaseAnonKey: ${JSON.stringify(key)},\n};\n`;
      copyText(snippet, "📋 Đã chép nội dung config.js — dán vào public/config.js trên GitHub!");
    });

    document.getElementById("btn-cloud-disconnect").addEventListener("click", async () => {
      localStorage.removeItem(LS_KEYS.supabaseCfg);
      await detectBackendMode();
      document.getElementById("modal-cloud").classList.add("hidden");
      showToast("Đã ngắt cấu hình Supabase trong trình duyệt");
      await loadHostBootstrap();
    });

    document.getElementById("btn-copy-ws").addEventListener("click", () => {
      copyText(state.workspaceId, "📋 Đã sao chép mã đồng bộ lịch cá nhân!");
    });

    document.getElementById("btn-apply-ws").addEventListener("click", async () => {
      const val = document.getElementById("cloud-workspace-id").value.trim();
      if (val.length < 4) {
        showToast("Mã đồng bộ cần tối thiểu 4 ký tự");
        return;
      }
      state.workspaceId = val;
      localStorage.setItem(LS_KEYS.workspaceId, val);
      document.getElementById("modal-cloud").classList.add("hidden");
      showToast("✅ Đã áp dụng mã đồng bộ thiết bị!");
      await loadHostBootstrap();
    });

    document.getElementById("btn-date-all").addEventListener("click", () => {
      state.selectedDateFilter = null;
      renderWeekStrip();
      renderEventsList();
    });

    document.getElementById("btn-date-today").addEventListener("click", () => {
      const todayIso = toISODate(new Date());
      state.selectedDateFilter = todayIso;
      state.timelineDate = todayIso;
      renderWeekStrip();
      renderEventsList();
      renderDayTimeline();
    });

    document.querySelectorAll("#category-filters .filter-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.categoryFilter = btn.dataset.cat;
        document.querySelectorAll("#category-filters .filter-pill").forEach((b) => b.classList.toggle("active", b === btn));
        renderEventsList();
      });
    });

    document.getElementById("btn-notify-toggle").addEventListener("click", async () => {
      if (!("Notification" in window)) {
        showToast("Trình duyệt không hỗ trợ thông báo ngoài — app vẫn báo nhắc trực tiếp!");
        return;
      }
      if (Notification.permission === "granted") {
        playGentleChime();
        showToast("🔔 Thông báo nhắc lịch đang hoạt động!");
        return;
      }
      const perm = await Notification.requestPermission();
      updateNotificationButton();
      if (perm === "granted") {
        playGentleChime();
        showToast("🔔 Đã bật thông báo nhắc lịch trình duyệt!");
      } else {
        showToast("Bạn vẫn sẽ nhận thông báo nhắc trực tiếp trong ứng dụng");
      }
    });

    document.getElementById("btn-profile").addEventListener("click", () => {
      document.getElementById("prof-name").value = state.profile.display_name || "Khoa";
      document.getElementById("prof-lead").value = String(state.profile.default_remind_before || 15);
      document.getElementById("modal-profile").classList.remove("hidden");
    });

    document.getElementById("form-profile").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const updated = await Backend.updateProfile({
          display_name: document.getElementById("prof-name").value.trim(),
          default_remind_before: Number(document.getElementById("prof-lead").value),
        });
        state.profile = updated;
        document.getElementById("modal-profile").classList.add("hidden");
        renderHeaderProfile();
        showToast("Đã cập nhật tên hiển thị!");
      } catch (err) {
        showToast(err.message);
      }
    });

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => document.getElementById(btn.dataset.close).classList.add("hidden"));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.classList.add("hidden");
      });
    });

    ["evt-date", "evt-start", "evt-end"].forEach((id) => {
      document.getElementById(id).addEventListener("change", updateEventConflictHint);
    });

    document.getElementById("form-event").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("evt-id").value;
      const payload = {
        title: document.getElementById("evt-title").value.trim(),
        category: document.getElementById("evt-category").value,
        event_date: document.getElementById("evt-date").value,
        start_time: document.getElementById("evt-start").value,
        end_time: document.getElementById("evt-end").value,
        location: document.getElementById("evt-location").value.trim(),
        meeting_link: document.getElementById("evt-link").value.trim(),
        notes: document.getElementById("evt-notes").value.trim(),
        remind_before: Number(document.getElementById("evt-remind").value),
      };
      try {
        if (id) {
          await Backend.updateEvent(id, payload);
          showToast("Đã cập nhật lịch nhắc!");
        } else {
          await Backend.createEvent(payload);
          showToast("✅ Đã lưu lịch nhắc cá nhân!");
        }
        document.getElementById("modal-event").classList.add("hidden");
        state.timelineDate = payload.event_date;
        await loadHostBootstrap();
      } catch (err) {
        showToast(err.message);
      }
    });

    document.querySelectorAll("#poll-type-selector .type-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.pollDraft.meetup_type = btn.dataset.type;
        syncPollTypeUI();
      });
    });

    document.getElementById("poll-duration").addEventListener("change", renderPollTimeGrid);
    document.getElementById("btn-auto-suggest-slots").addEventListener("click", autoSuggestFreeSlots);

    document.getElementById("btn-add-custom-slot").addEventListener("click", () => {
      const d = document.getElementById("custom-slot-date").value;
      const s = document.getElementById("custom-slot-start").value;
      const e = document.getElementById("custom-slot-end").value;
      if (!d || !s || !e || timeToMin(e) <= timeToMin(s)) {
        showToast("Giờ kết thúc phải sau giờ bắt đầu");
        return;
      }
      const exists = state.pollDraft.slots.some((x) => x.slot_date === d && x.start_time === s && x.end_time === e);
      if (!exists) {
        state.pollDraft.slots.push({ slot_date: d, start_time: s, end_time: e });
        state.pollDraft.slots.sort((a, b) => `${a.slot_date}${a.start_time}`.localeCompare(`${b.slot_date}${b.start_time}`));
        renderPollDateChips();
        renderPollTimeGrid();
        renderSelectedSlotsChips();
        showToast(`Đã thêm khung giờ ${s}–${e}`);
      }
    });

    document.getElementById("form-poll").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.pollDraft.slots.length) {
        showToast("Vui lòng chọn ít nhất 1 khung giờ rảnh để đề xuất!");
        return;
      }
      const payload = {
        title: document.getElementById("poll-title").value.trim(),
        meetup_type: state.pollDraft.meetup_type,
        host_name: state.profile.display_name || "Bạn",
        duration_minutes: Number(document.getElementById("poll-duration").value),
        location: document.getElementById("poll-location").value.trim(),
        meeting_link: document.getElementById("poll-link").value.trim(),
        notes: document.getElementById("poll-notes").value.trim(),
        allow_friend_slots: document.getElementById("poll-allow-friend-slots").checked,
        slots: state.pollDraft.slots,
      };
      try {
        const poll = await Backend.createPoll(payload);
        document.getElementById("modal-poll").classList.add("hidden");
        state.selectedPollSlug = poll.slug;
        switchTab("polls");
        await loadHostBootstrap();
        copyText(buildSharePollUrl(poll.slug), "🔗 Đã tạo & sao chép link hỏi lịch bạn bè!");
      } catch (err) {
        showToast(err.message);
      }
    });

    // Live clock, reminders & gentle auto-refresh in Supabase mode
    setInterval(() => {
      if (getRoute().mode === "host") {
        renderSummaryStrip();
        checkReminders();
      }
    }, 15000);

    setInterval(() => {
      if (getRoute().mode === "host" && state.backendMode === "supabase" && state.activeTab === "polls") {
        loadHostBootstrap(true);
      }
    }, 25000);
  }

  // ---------- Boot ----------
  async function boot() {
    bindGlobalEvents();
    await detectBackendMode();
    if (state.backendMode === "supabase") {
      await Auth.initFromUrlAndStorage();
    }
    await handleRoute();
  }

  boot();
})();
