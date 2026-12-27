#!/usr/bin/env python3
"""
Remind Me Time — Personal Schedule, Reminders & Friend Availability Scheduler.
Zero-dependency Python 3.12 server with SQLite persistence and shareable poll links.
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import unicodedata
from datetime import datetime, timedelta
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "remind_me_time.db"

DB_LOCK = threading.Lock()


def get_conn() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def slugify(text: str) -> str:
    normalized = unicodedata.normalize("NFD", text or "hen-gap")
    ascii_text = "".join(c for c in normalized if unicodedata.category(c) != "Mn")
    ascii_text = ascii_text.replace("đ", "d").replace("Đ", "D").lower()
    cleaned = re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")
    prefix = cleaned[:28].strip("-") or "hen-gap"
    suffix = secrets.token_hex(2)
    return f"{prefix}-{suffix}"


def init_db() -> None:
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS profile (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    display_name TEXT NOT NULL DEFAULT 'Bạn',
                    default_remind_before INTEGER NOT NULL DEFAULT 15,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS events (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'personal',
                    event_date TEXT NOT NULL,
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    location TEXT NOT NULL DEFAULT '',
                    meeting_link TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    remind_before INTEGER NOT NULL DEFAULT 15,
                    status TEXT NOT NULL DEFAULT 'upcoming',
                    reminded INTEGER NOT NULL DEFAULT 0,
                    snooze_until TEXT,
                    source_poll_slug TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS polls (
                    slug TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    meetup_type TEXT NOT NULL DEFAULT 'coffee',
                    host_name TEXT NOT NULL DEFAULT 'Bạn',
                    location TEXT NOT NULL DEFAULT '',
                    meeting_link TEXT NOT NULL DEFAULT '',
                    duration_minutes INTEGER NOT NULL DEFAULT 60,
                    notes TEXT NOT NULL DEFAULT '',
                    allow_friend_slots INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'open',
                    confirmed_slot_id TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS poll_slots (
                    id TEXT PRIMARY KEY,
                    poll_slug TEXT NOT NULL,
                    slot_date TEXT NOT NULL,
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    proposed_by TEXT NOT NULL DEFAULT 'host',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (poll_slug) REFERENCES polls(slug) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS poll_responses (
                    id TEXT PRIMARY KEY,
                    poll_slug TEXT NOT NULL,
                    friend_name TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    availability_json TEXT NOT NULL DEFAULT '{}',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (poll_slug) REFERENCES polls(slug) ON DELETE CASCADE
                );
                """
            )

            now_iso = datetime.now().isoformat(timespec="seconds")
            row = conn.execute("SELECT id FROM profile WHERE id = 1").fetchone()
            if not row:
                conn.execute(
                    "INSERT INTO profile (id, display_name, default_remind_before, updated_at) VALUES (1, ?, ?, ?)",
                    ("Khoa", 15, now_iso),
                )

            event_count = conn.execute("SELECT COUNT(*) AS c FROM events").fetchone()["c"]
            poll_count = conn.execute("SELECT COUNT(*) AS c FROM polls").fetchone()["c"]
            if event_count == 0 and poll_count == 0:
                seed_sample_data(conn)

            conn.commit()
        finally:
            conn.close()


def seed_sample_data(conn: sqlite3.Connection) -> None:
    now = datetime.now()
    today = now.date()
    tomorrow = today + timedelta(days=1)
    day_after = today + timedelta(days=2)
    day_three = today + timedelta(days=3)
    now_iso = now.isoformat(timespec="seconds")

    # Ensure at least one upcoming reminder later today (e.g. +1 hour)
    soon_start = (now + timedelta(minutes=45)).replace(second=0, microsecond=0)
    if soon_start.date() != today or soon_start.hour >= 22:
        soon_start = datetime.combine(today, datetime.strptime("16:30", "%H:%M").time())
    soon_end = soon_start + timedelta(minutes=45)

    sample_events = [
        (
            f"evt_{secrets.token_hex(4)}",
            "Review tiến độ dự án tuần này",
            "work",
            today.isoformat(),
            soon_start.strftime("%H:%M"),
            soon_end.strftime("%H:%M"),
            "Văn phòng / Online",
            "https://meet.google.com/abc-defg-hij",
            "Chuẩn bị slide tóm tắt 3 đầu việc chính",
            15,
            "upcoming",
            0,
            None,
            None,
            now_iso,
        ),
        (
            f"evt_{secrets.token_hex(4)}",
            "Chạy bộ nhẹ & giãn cơ buổi chiều",
            "personal",
            today.isoformat(),
            "18:00",
            "19:00",
            "Công viên gần nhà",
            "",
            "Mang theo bình nước và đồng hồ chạy bộ",
            15,
            "upcoming",
            0,
            None,
            None,
            now_iso,
        ),
        (
            f"evt_{secrets.token_hex(4)}",
            "Họp 1:1 với team thiết kế",
            "online",
            tomorrow.isoformat(),
            "10:00",
            "11:00",
            "Google Meet",
            "https://meet.google.com/xyz-mnop-qrs",
            "Duyệt giao diện bản mới",
            15,
            "upcoming",
            0,
            None,
            None,
            now_iso,
        ),
        (
            f"evt_{secrets.token_hex(4)}",
            "Thanh toán hóa đơn & dọn lịch tuần",
            "personal",
            day_after.isoformat(),
            "09:00",
            "09:45",
            "Tại nhà",
            "",
            "Kiểm tra lịch hẹn cuối tuần với nhóm bạn",
            30,
            "upcoming",
            0,
            None,
            None,
            now_iso,
        ),
    ]

    conn.executemany(
        """
        INSERT INTO events (
            id, title, category, event_date, start_time, end_time,
            location, meeting_link, notes, remind_before, status,
            reminded, snooze_until, source_poll_slug, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        sample_events,
    )

    # Sample Poll 1: Coffee meetup
    poll1_slug = "ca-phe-cuoi-tuan-demo"
    conn.execute(
        """
        INSERT INTO polls (
            slug, title, meetup_type, host_name, location, meeting_link,
            duration_minutes, notes, allow_friend_slots, status, confirmed_slot_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            poll1_slug,
            "Hẹn cà phê tám chuyện cuối tuần",
            "coffee",
            "Khoa",
            "The Coffee House / Highlands trung tâm",
            "",
            90,
            "Mấy bạn chọn giúp mình các khung giờ rảnh nhé! Giờ nào đông người rảnh nhất mình chốt luôn.",
            1,
            "open",
            None,
            now_iso,
        ),
    )

    s1, s2, s3, s4 = "slot_c1", "slot_c2", "slot_c3", "slot_c4"
    conn.executemany(
        """
        INSERT INTO poll_slots (id, poll_slug, slot_date, start_time, end_time, proposed_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (s1, poll1_slug, tomorrow.isoformat(), "15:00", "16:30", "host", now_iso),
            (s2, poll1_slug, tomorrow.isoformat(), "19:00", "20:30", "host", now_iso),
            (s3, poll1_slug, day_after.isoformat(), "10:00", "11:30", "host", now_iso),
            (s4, poll1_slug, day_after.isoformat(), "15:30", "17:00", "host", now_iso),
        ],
    )

    conn.executemany(
        """
        INSERT INTO poll_responses (id, poll_slug, friend_name, note, availability_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        [
            (
                "resp_demo1",
                poll1_slug,
                "Minh Anh",
                "Chiều ngày mai hoặc sáng ngày kia mình đều tiện!",
                json.dumps({s1: "free", s2: "maybe", s3: "free", s4: "free"}),
                now_iso,
            ),
            (
                "resp_demo2",
                poll1_slug,
                "Đức Huy",
                "Mình ưu tiên sáng hoặc chiều ngày kia nha",
                json.dumps({s1: "free", s3: "free", s4: "maybe"}),
                now_iso,
            ),
        ],
    )

    # Sample Poll 2: Online meeting
    poll2_slug = "hop-online-y-tuong-moi"
    conn.execute(
        """
        INSERT INTO polls (
            slug, title, meetup_type, host_name, location, meeting_link,
            duration_minutes, notes, allow_friend_slots, status, confirmed_slot_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            poll2_slug,
            "Họp online brainstorm dự án mới",
            "online",
            "Khoa",
            "Google Meet",
            "https://meet.google.com/new",
            60,
            "Họp nhanh 60 phút để chốt scope và chia việc. Chọn khung giờ rảnh giúp mình nhé!",
            1,
            "open",
            None,
            now_iso,
        ),
    )

    conn.executemany(
        """
        INSERT INTO poll_slots (id, poll_slug, slot_date, start_time, end_time, proposed_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        [
            ("slot_o1", poll2_slug, tomorrow.isoformat(), "14:00", "15:00", "host", now_iso),
            ("slot_o2", poll2_slug, tomorrow.isoformat(), "20:00", "21:00", "host", now_iso),
            ("slot_o3", poll2_slug, day_three.isoformat(), "09:30", "10:30", "host", now_iso),
        ],
    )


def time_to_minutes(t: str) -> int:
    try:
        h, m = map(int, t.strip().split(":"))
        return h * 60 + m
    except Exception:
        return 0


def intervals_overlap(s1: str, e1: str, s2: str, e2: str) -> bool:
    a1, b1 = time_to_minutes(s1), time_to_minutes(e1)
    a2, b2 = time_to_minutes(s2), time_to_minutes(e2)
    return a1 < b2 and a2 < b1


def fetch_poll_full(conn: sqlite3.Connection, slug: str, include_conflict_titles: bool = False) -> dict | None:
    poll_row = conn.execute("SELECT * FROM polls WHERE slug = ?", (slug,)).fetchone()
    if not poll_row:
        return None
    poll = dict(poll_row)
    poll["allow_friend_slots"] = bool(poll["allow_friend_slots"])

    slots_rows = conn.execute(
        "SELECT * FROM poll_slots WHERE poll_slug = ? ORDER BY slot_date ASC, start_time ASC",
        (slug,),
    ).fetchall()
    resp_rows = conn.execute(
        "SELECT * FROM poll_responses WHERE poll_slug = ? ORDER BY updated_at ASC",
        (slug,),
    ).fetchall()

    responses = []
    for r in resp_rows:
        item = dict(r)
        try:
            item["availability"] = json.loads(item.pop("availability_json") or "{}")
        except json.JSONDecodeError:
            item["availability"] = {}
        responses.append(item)

    # Check host schedule conflicts for slots
    slot_dates = sorted({s["slot_date"] for s in slots_rows})
    host_events_by_date: dict[str, list[dict]] = {}
    if slot_dates:
        placeholders = ",".join("?" for _ in slot_dates)
        evt_rows = conn.execute(
            f"SELECT id, title, event_date, start_time, end_time, status, source_poll_slug FROM events WHERE status != 'done' AND event_date IN ({placeholders})",
            slot_dates,
        ).fetchall()
        for e in evt_rows:
            # Don't flag the poll's own confirmed event as a conflict
            if e["source_poll_slug"] == slug:
                continue
            host_events_by_date.setdefault(e["event_date"], []).append(dict(e))

    slots = []
    for s in slots_rows:
        sd = dict(s)
        sid = sd["id"]
        free_names = []
        maybe_names = []
        for r in responses:
            val = r["availability"].get(sid)
            if val == "free":
                free_names.append(r["friend_name"])
            elif val == "maybe":
                maybe_names.append(r["friend_name"])

        conflicts = []
        for evt in host_events_by_date.get(sd["slot_date"], []):
            if intervals_overlap(sd["start_time"], sd["end_time"], evt["start_time"], evt["end_time"]):
                conflicts.append(
                    {
                        "title": evt["title"] if include_conflict_titles else "Lịch bận của người tạo",
                        "start_time": evt["start_time"],
                        "end_time": evt["end_time"],
                    }
                )

        sd["free_count"] = len(free_names)
        sd["maybe_count"] = len(maybe_names)
        sd["free_names"] = free_names
        sd["maybe_names"] = maybe_names
        sd["host_busy"] = len(conflicts) > 0
        sd["host_conflicts"] = conflicts
        # Score prioritizes free friends, then host availability, then maybe friends
        sd["score"] = len(free_names) * 10 + len(maybe_names) * 4 + (0 if sd["host_busy"] else 3)
        slots.append(sd)

    best_slot_id = None
    if slots and responses:
        ranked = sorted(slots, key=lambda x: (-x["free_count"], x["host_busy"], -x["maybe_count"], x["slot_date"], x["start_time"]))
        if ranked[0]["free_count"] > 0 or ranked[0]["maybe_count"] > 0:
            best_slot_id = ranked[0]["id"]

    poll["slots"] = slots
    poll["responses"] = responses
    poll["response_count"] = len(responses)
    poll["best_slot_id"] = best_slot_id
    return poll


def generate_ics(title: str, date_str: str, start_time: str, end_time: str, location: str, description: str, uid: str) -> str:
    def fmt(d: str, t: str) -> str:
        dt = datetime.strptime(f"{d} {t}", "%Y-%m-%d %H:%M")
        return dt.strftime("%Y%m%dT%H%M00")

    def esc(val: str) -> str:
        return (val or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")

    dtstamp = datetime.now().strftime("%Y%m%dT%H%M%S")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Remind Me Time//Scheduler//VI",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:{uid}@remindmetime.local",
        f"DTSTAMP:{dtstamp}",
        f"DTSTART:{fmt(date_str, start_time)}",
        f"DTEND:{fmt(date_str, end_time)}",
        f"SUMMARY:{esc(title)}",
        f"LOCATION:{esc(location)}",
        f"DESCRIPTION:{esc(description)}",
        "BEGIN:VALARM",
        "TRIGGER:-PT15M",
        "ACTION:DISPLAY",
        f"DESCRIPTION:Nhắc lịch: {esc(title)}",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(lines) + "\r\n"


class RemindMeHandler(BaseHTTPRequestHandler):
    server_version = "RemindMeTime/1.0"

    def log_message(self, format: str, *args) -> None:
        # Keep stdout clean yet informative
        sys.stdout.write(f"[{datetime.now().strftime('%H:%M:%S')}] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()

    def send_json(self, data: dict | list, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_text(self, text: str, content_type: str = "text/plain; charset=utf-8", status: int = 200, extra_headers: dict | None = None) -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def serve_static(self, rel_path: str) -> None:
        safe_path = (PUBLIC_DIR / rel_path.lstrip("/")).resolve()
        if not str(safe_path).startswith(str(PUBLIC_DIR.resolve())) or not safe_path.is_file():
            self.send_json({"error": "Not found"}, 404)
            return
        mime, _ = mimetypes.guess_type(str(safe_path))
        if not mime:
            mime = "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json"):
            mime += "; charset=utf-8"
        data = safe_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        # API routes
        if path == "/api/health":
            self.send_json({"ok": True, "time": datetime.now().isoformat(timespec="seconds")})
            return

        if path == "/api/bootstrap":
            with DB_LOCK:
                conn = get_conn()
                try:
                    profile = dict(conn.execute("SELECT * FROM profile WHERE id = 1").fetchone())
                    events = [
                        dict(r)
                        for r in conn.execute(
                            "SELECT * FROM events ORDER BY event_date ASC, start_time ASC"
                        ).fetchall()
                    ]
                    slugs = [
                        r["slug"]
                        for r in conn.execute("SELECT slug FROM polls ORDER BY created_at DESC").fetchall()
                    ]
                    polls = [fetch_poll_full(conn, s, include_conflict_titles=True) for s in slugs]
                finally:
                    conn.close()
            self.send_json({"profile": profile, "events": events, "polls": polls})
            return

        if path == "/api/events":
            with DB_LOCK:
                conn = get_conn()
                try:
                    events = [
                        dict(r)
                        for r in conn.execute(
                            "SELECT * FROM events ORDER BY event_date ASC, start_time ASC"
                        ).fetchall()
                    ]
                finally:
                    conn.close()
            self.send_json({"events": events})
            return

        m_evt_ics = re.fullmatch(r"/api/events/([^/]+)/ics", path)
        if m_evt_ics:
            evt_id = m_evt_ics.group(1)
            with DB_LOCK:
                conn = get_conn()
                try:
                    row = conn.execute("SELECT * FROM events WHERE id = ?", (evt_id,)).fetchone()
                finally:
                    conn.close()
            if not row:
                self.send_json({"error": "Event not found"}, 404)
                return
            evt = dict(row)
            desc = evt["notes"]
            if evt["meeting_link"]:
                desc = (desc + "\n" if desc else "") + f"Link họp: {evt['meeting_link']}"
            ics = generate_ics(
                evt["title"],
                evt["event_date"],
                evt["start_time"],
                evt["end_time"],
                evt["location"] or evt["meeting_link"],
                desc,
                evt["id"],
            )
            self.send_text(
                ics,
                content_type="text/calendar; charset=utf-8",
                extra_headers={"Content-Disposition": f'attachment; filename="remind-me-time-{evt_id}.ics"'},
            )
            return

        if path == "/api/polls":
            with DB_LOCK:
                conn = get_conn()
                try:
                    slugs = [
                        r["slug"]
                        for r in conn.execute("SELECT slug FROM polls ORDER BY created_at DESC").fetchall()
                    ]
                    polls = [fetch_poll_full(conn, s, include_conflict_titles=True) for s in slugs]
                finally:
                    conn.close()
            self.send_json({"polls": polls})
            return

        m_poll_ics = re.fullmatch(r"/api/polls/([^/]+)/ics", path)
        if m_poll_ics:
            slug = m_poll_ics.group(1)
            with DB_LOCK:
                conn = get_conn()
                try:
                    poll = fetch_poll_full(conn, slug, include_conflict_titles=False)
                finally:
                    conn.close()
            if not poll:
                self.send_json({"error": "Poll not found"}, 404)
                return
            target_slot = None
            if poll["confirmed_slot_id"]:
                target_slot = next((s for s in poll["slots"] if s["id"] == poll["confirmed_slot_id"]), None)
            elif poll["best_slot_id"]:
                target_slot = next((s for s in poll["slots"] if s["id"] == poll["best_slot_id"]), None)
            elif poll["slots"]:
                target_slot = poll["slots"][0]
            if not target_slot:
                self.send_json({"error": "No slot available"}, 400)
                return
            desc_parts = [f"Người mời: {poll['host_name']}"]
            if poll["notes"]:
                desc_parts.append(poll["notes"])
            if poll["meeting_link"]:
                desc_parts.append(f"Link họp online: {poll['meeting_link']}")
            ics = generate_ics(
                poll["title"],
                target_slot["slot_date"],
                target_slot["start_time"],
                target_slot["end_time"],
                poll["location"] or poll["meeting_link"],
                "\n".join(desc_parts),
                f"poll-{slug}",
            )
            self.send_text(
                ics,
                content_type="text/calendar; charset=utf-8",
                extra_headers={"Content-Disposition": f'attachment; filename="{slug}.ics"'},
            )
            return

        m_poll = re.fullmatch(r"/api/polls/([^/]+)", path)
        if m_poll:
            slug = m_poll.group(1)
            qs = parse_qs(parsed.query)
            is_host = qs.get("view", [""])[0] == "host"
            with DB_LOCK:
                conn = get_conn()
                try:
                    poll = fetch_poll_full(conn, slug, include_conflict_titles=is_host)
                finally:
                    conn.close()
            if not poll:
                self.send_json({"error": "Không tìm thấy link hẹn lịch này"}, 404)
                return
            self.send_json({"poll": poll})
            return

        # Static assets & SPA routes
        if path in ("/", "/index.html") or path.startswith("/poll/"):
            self.serve_static("index.html")
            return

        self.serve_static(path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            body = self.read_json_body()
        except Exception:
            self.send_json({"error": "Invalid JSON body"}, 400)
            return

        if path == "/api/events":
            title = (body.get("title") or "").strip()
            event_date = (body.get("event_date") or "").strip()
            start_time = (body.get("start_time") or "").strip()
            end_time = (body.get("end_time") or "").strip()
            if not title or not event_date or not start_time or not end_time:
                self.send_json({"error": "Vui lòng nhập tiêu đề, ngày và giờ bắt đầu/kết thúc"}, 400)
                return
            if time_to_minutes(end_time) <= time_to_minutes(start_time):
                self.send_json({"error": "Giờ kết thúc phải sau giờ bắt đầu"}, 400)
                return

            evt_id = f"evt_{secrets.token_hex(5)}"
            now_iso = datetime.now().isoformat(timespec="seconds")
            with DB_LOCK:
                conn = get_conn()
                try:
                    conn.execute(
                        """
                        INSERT INTO events (
                            id, title, category, event_date, start_time, end_time,
                            location, meeting_link, notes, remind_before, status,
                            reminded, snooze_until, source_poll_slug, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', 0, NULL, ?, ?)
                        """,
                        (
                            evt_id,
                            title,
                            body.get("category") or "personal",
                            event_date,
                            start_time,
                            end_time,
                            (body.get("location") or "").strip(),
                            (body.get("meeting_link") or "").strip(),
                            (body.get("notes") or "").strip(),
                            int(body.get("remind_before", 15)),
                            body.get("source_poll_slug"),
                            now_iso,
                        ),
                    )
                    conn.commit()
                    created = dict(conn.execute("SELECT * FROM events WHERE id = ?", (evt_id,)).fetchone())
                finally:
                    conn.close()
            self.send_json({"event": created}, 201)
            return

        if path == "/api/polls":
            title = (body.get("title") or "").strip()
            slots = body.get("slots") or []
            if not title:
                self.send_json({"error": "Vui lòng nhập tiêu đề cuộc hẹn"}, 400)
                return
            if not slots:
                self.send_json({"error": "Vui lòng chọn ít nhất 1 khung giờ đề xuất"}, 400)
                return

            slug = slugify(title)
            now_iso = datetime.now().isoformat(timespec="seconds")
            host_name = (body.get("host_name") or "").strip() or "Bạn"
            with DB_LOCK:
                conn = get_conn()
                try:
                    # Ensure unique slug
                    while conn.execute("SELECT 1 FROM polls WHERE slug = ?", (slug,)).fetchone():
                        slug = slugify(title)
                    conn.execute(
                        """
                        INSERT INTO polls (
                            slug, title, meetup_type, host_name, location, meeting_link,
                            duration_minutes, notes, allow_friend_slots, status, confirmed_slot_id, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?)
                        """,
                        (
                            slug,
                            title,
                            body.get("meetup_type") or "coffee",
                            host_name,
                            (body.get("location") or "").strip(),
                            (body.get("meeting_link") or "").strip(),
                            int(body.get("duration_minutes", 60)),
                            (body.get("notes") or "").strip(),
                            1 if body.get("allow_friend_slots", True) else 0,
                            now_iso,
                        ),
                    )
                    for s in slots:
                        s_date = (s.get("slot_date") or "").strip()
                        s_start = (s.get("start_time") or "").strip()
                        s_end = (s.get("end_time") or "").strip()
                        if not s_date or not s_start or not s_end:
                            continue
                        conn.execute(
                            """
                            INSERT INTO poll_slots (id, poll_slug, slot_date, start_time, end_time, proposed_by, created_at)
                            VALUES (?, ?, ?, ?, ?, 'host', ?)
                            """,
                            (f"slot_{secrets.token_hex(4)}", slug, s_date, s_start, s_end, now_iso),
                        )
                    conn.commit()
                    poll = fetch_poll_full(conn, slug, include_conflict_titles=True)
                finally:
                    conn.close()
            self.send_json({"poll": poll}, 201)
            return

        m_respond = re.fullmatch(r"/api/polls/([^/]+)/respond", path)
        if m_respond:
            slug = m_respond.group(1)
            friend_name = (body.get("friend_name") or "").strip()
            if not friend_name:
                self.send_json({"error": "Vui lòng nhập tên của bạn"}, 400)
                return
            availability = body.get("availability") or {}
            note = (body.get("note") or "").strip()
            extra_slot = body.get("extra_slot")
            now_iso = datetime.now().isoformat(timespec="seconds")

            with DB_LOCK:
                conn = get_conn()
                try:
                    poll_row = conn.execute("SELECT * FROM polls WHERE slug = ?", (slug,)).fetchone()
                    if not poll_row:
                        self.send_json({"error": "Không tìm thấy link hẹn lịch"}, 404)
                        return
                    if poll_row["status"] == "confirmed":
                        self.send_json({"error": "Cuộc hẹn này đã được chốt giờ rồi"}, 400)
                        return

                    # Optional friend-suggested extra slot
                    if extra_slot and poll_row["allow_friend_slots"]:
                        ex_date = (extra_slot.get("slot_date") or "").strip()
                        ex_start = (extra_slot.get("start_time") or "").strip()
                        ex_end = (extra_slot.get("end_time") or "").strip()
                        if ex_date and ex_start and ex_end and time_to_minutes(ex_end) > time_to_minutes(ex_start):
                            existing_slot = conn.execute(
                                "SELECT id FROM poll_slots WHERE poll_slug = ? AND slot_date = ? AND start_time = ? AND end_time = ?",
                                (slug, ex_date, ex_start, ex_end),
                            ).fetchone()
                            if existing_slot:
                                new_slot_id = existing_slot["id"]
                            else:
                                new_slot_id = f"slot_{secrets.token_hex(4)}"
                                conn.execute(
                                    """
                                    INSERT INTO poll_slots (id, poll_slug, slot_date, start_time, end_time, proposed_by, created_at)
                                    VALUES (?, ?, ?, ?, ?, ?, ?)
                                    """,
                                    (new_slot_id, slug, ex_date, ex_start, ex_end, friend_name, now_iso),
                                )
                            availability[new_slot_id] = "free"

                    # Sanitize availability values
                    valid_slots = {
                        r["id"]
                        for r in conn.execute("SELECT id FROM poll_slots WHERE poll_slug = ?", (slug,)).fetchall()
                    }
                    cleaned_avail = {
                        sid: val
                        for sid, val in availability.items()
                        if sid in valid_slots and val in ("free", "maybe")
                    }

                    # Update existing response for same friend name (case-insensitive) or insert new
                    existing_resp = conn.execute(
                        "SELECT id FROM poll_responses WHERE poll_slug = ? AND LOWER(TRIM(friend_name)) = LOWER(TRIM(?))",
                        (slug, friend_name),
                    ).fetchone()
                    if existing_resp:
                        conn.execute(
                            "UPDATE poll_responses SET friend_name = ?, note = ?, availability_json = ?, updated_at = ? WHERE id = ?",
                            (friend_name, note, json.dumps(cleaned_avail, ensure_ascii=False), now_iso, existing_resp["id"]),
                        )
                    else:
                        conn.execute(
                            """
                            INSERT INTO poll_responses (id, poll_slug, friend_name, note, availability_json, updated_at)
                            VALUES (?, ?, ?, ?, ?, ?)
                            """,
                            (
                                f"resp_{secrets.token_hex(4)}",
                                slug,
                                friend_name,
                                note,
                                json.dumps(cleaned_avail, ensure_ascii=False),
                                now_iso,
                            ),
                        )
                    conn.commit()
                    poll = fetch_poll_full(conn, slug, include_conflict_titles=False)
                finally:
                    conn.close()
            self.send_json({"poll": poll})
            return

        m_confirm = re.fullmatch(r"/api/polls/([^/]+)/confirm", path)
        if m_confirm:
            slug = m_confirm.group(1)
            slot_id = (body.get("slot_id") or "").strip()
            add_to_calendar = bool(body.get("add_to_calendar", True))
            remind_before = int(body.get("remind_before", 30))
            if not slot_id:
                self.send_json({"error": "Vui lòng chọn khung giờ để chốt"}, 400)
                return

            now_iso = datetime.now().isoformat(timespec="seconds")
            with DB_LOCK:
                conn = get_conn()
                try:
                    poll_row = conn.execute("SELECT * FROM polls WHERE slug = ?", (slug,)).fetchone()
                    slot_row = conn.execute(
                        "SELECT * FROM poll_slots WHERE id = ? AND poll_slug = ?",
                        (slot_id, slug),
                    ).fetchone()
                    if not poll_row or not slot_row:
                        self.send_json({"error": "Không tìm thấy khung giờ cần chốt"}, 404)
                        return

                    conn.execute(
                        "UPDATE polls SET status = 'confirmed', confirmed_slot_id = ? WHERE slug = ?",
                        (slot_id, slug),
                    )

                    created_event = None
                    if add_to_calendar:
                        # Remove previous auto-created event for this poll if re-confirming
                        conn.execute("DELETE FROM events WHERE source_poll_slug = ?", (slug,))
                        poll_full = fetch_poll_full(conn, slug, include_conflict_titles=True)
                        chosen = next((s for s in poll_full["slots"] if s["id"] == slot_id), None)
                        attendees = ", ".join(chosen["free_names"]) if chosen and chosen["free_names"] else "Bạn bè"
                        note_parts = [f"Đã chốt từ link hẹn lịch ({attendees})"]
                        if poll_row["notes"]:
                            note_parts.append(poll_row["notes"])
                        evt_id = f"evt_{secrets.token_hex(5)}"
                        category = "coffee" if poll_row["meetup_type"] == "coffee" else (
                            "online" if poll_row["meetup_type"] == "online" else "personal"
                        )
                        conn.execute(
                            """
                            INSERT INTO events (
                                id, title, category, event_date, start_time, end_time,
                                location, meeting_link, notes, remind_before, status,
                                reminded, snooze_until, source_poll_slug, created_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', 0, NULL, ?, ?)
                            """,
                            (
                                evt_id,
                                poll_row["title"],
                                category,
                                slot_row["slot_date"],
                                slot_row["start_time"],
                                slot_row["end_time"],
                                poll_row["location"],
                                poll_row["meeting_link"],
                                " · ".join(note_parts),
                                remind_before,
                                slug,
                                now_iso,
                            ),
                        )
                        created_event = dict(conn.execute("SELECT * FROM events WHERE id = ?", (evt_id,)).fetchone())

                    conn.commit()
                    poll = fetch_poll_full(conn, slug, include_conflict_titles=True)
                finally:
                    conn.close()
            self.send_json({"poll": poll, "event": created_event})
            return

        m_reopen = re.fullmatch(r"/api/polls/([^/]+)/reopen", path)
        if m_reopen:
            slug = m_reopen.group(1)
            with DB_LOCK:
                conn = get_conn()
                try:
                    conn.execute(
                        "UPDATE polls SET status = 'open', confirmed_slot_id = NULL WHERE slug = ?",
                        (slug,),
                    )
                    conn.commit()
                    poll = fetch_poll_full(conn, slug, include_conflict_titles=True)
                finally:
                    conn.close()
            if not poll:
                self.send_json({"error": "Không tìm thấy cuộc hẹn"}, 404)
                return
            self.send_json({"poll": poll})
            return

        self.send_json({"error": "Endpoint not found"}, 404)

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            body = self.read_json_body()
        except Exception:
            self.send_json({"error": "Invalid JSON body"}, 400)
            return

        if path == "/api/profile":
            name = (body.get("display_name") or "").strip() or "Bạn"
            lead = int(body.get("default_remind_before", 15))
            now_iso = datetime.now().isoformat(timespec="seconds")
            with DB_LOCK:
                conn = get_conn()
                try:
                    conn.execute(
                        "UPDATE profile SET display_name = ?, default_remind_before = ?, updated_at = ? WHERE id = 1",
                        (name, lead, now_iso),
                    )
                    conn.commit()
                    profile = dict(conn.execute("SELECT * FROM profile WHERE id = 1").fetchone())
                finally:
                    conn.close()
            self.send_json({"profile": profile})
            return

        m_evt = re.fullmatch(r"/api/events/([^/]+)", path)
        if m_evt:
            evt_id = m_evt.group(1)
            with DB_LOCK:
                conn = get_conn()
                try:
                    existing = conn.execute("SELECT * FROM events WHERE id = ?", (evt_id,)).fetchone()
                    if not existing:
                        self.send_json({"error": "Không tìm thấy lịch hẹn"}, 404)
                        return
                    cur = dict(existing)
                    fields = [
                        "title",
                        "category",
                        "event_date",
                        "start_time",
                        "end_time",
                        "location",
                        "meeting_link",
                        "notes",
                        "remind_before",
                        "status",
                        "reminded",
                        "snooze_until",
                    ]
                    for f in fields:
                        if f in body:
                            cur[f] = body[f]
                    if time_to_minutes(cur["end_time"]) <= time_to_minutes(cur["start_time"]):
                        self.send_json({"error": "Giờ kết thúc phải sau giờ bắt đầu"}, 400)
                        return
                    conn.execute(
                        """
                        UPDATE events SET
                            title = ?, category = ?, event_date = ?, start_time = ?, end_time = ?,
                            location = ?, meeting_link = ?, notes = ?, remind_before = ?,
                            status = ?, reminded = ?, snooze_until = ?
                        WHERE id = ?
                        """,
                        (
                            cur["title"],
                            cur["category"],
                            cur["event_date"],
                            cur["start_time"],
                            cur["end_time"],
                            cur["location"],
                            cur["meeting_link"],
                            cur["notes"],
                            int(cur["remind_before"]),
                            cur["status"],
                            int(cur["reminded"]),
                            cur["snooze_until"],
                            evt_id,
                        ),
                    )
                    conn.commit()
                    updated = dict(conn.execute("SELECT * FROM events WHERE id = ?", (evt_id,)).fetchone())
                finally:
                    conn.close()
            self.send_json({"event": updated})
            return

        self.send_json({"error": "Endpoint not found"}, 404)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        m_evt = re.fullmatch(r"/api/events/([^/]+)", path)
        if m_evt:
            evt_id = m_evt.group(1)
            with DB_LOCK:
                conn = get_conn()
                try:
                    conn.execute("DELETE FROM events WHERE id = ?", (evt_id,))
                    conn.commit()
                finally:
                    conn.close()
            self.send_json({"deleted": evt_id})
            return

        m_poll = re.fullmatch(r"/api/polls/([^/]+)", path)
        if m_poll:
            slug = m_poll.group(1)
            with DB_LOCK:
                conn = get_conn()
                try:
                    conn.execute("DELETE FROM polls WHERE slug = ?", (slug,))
                    conn.commit()
                finally:
                    conn.close()
            self.send_json({"deleted": slug})
            return

        self.send_json({"error": "Endpoint not found"}, 404)


def run_server(host: str = "127.0.0.1", port: int = 8765) -> None:
    init_db()
    server = ThreadingHTTPServer((host, port), RemindMeHandler)
    print(f"Remind Me Time running at http://{host}:{port}")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Remind Me Time server.")
        server.server_close()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    host = os.environ.get("HOST", "127.0.0.1")
    run_server(host=host, port=port)
