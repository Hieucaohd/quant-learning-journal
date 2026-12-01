import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from flask import template_rendered

from app import create_app
from app.db import create_user, get_db


class DashboardAnalysisTest(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.today = date(2026, 11, 19)
        for module in ("routes", "reports", "habits", "scheduler"):
            self.enterContext(patch(f"app.{module}.local_today", return_value=self.today))
        self.app = create_app({"TESTING": True, "DATABASE": str(Path(root) / "journal.db"),
                               "DEFAULT_TIMEZONE": "Asia/Ho_Chi_Minh"})
        self.client = self.app.test_client()
        with self.app.app_context():
            db = get_db()
            course = db.execute("""INSERT INTO courses (name, owner_user_id)
                VALUES ('Analysis', 1)""").lastrowid
            self.course = course
            self.loose_course = db.execute("""INSERT INTO courses (name, owner_user_id)
                VALUES ('Outside plan', 1)""").lastrowid
            other = create_user("other", "other-password", "user", "Other")
            other_course = db.execute("""INSERT INTO courses (name, owner_user_id)
                VALUES ('Private', ?)""", (other,)).lastrowid
            self.other_course = other_course
            self.study_plan = db.execute("""INSERT INTO study_plans (owner_user_id, name, kind, status)
                VALUES (1, 'Study', 'study', 'Tạm dừng')""").lastrowid
            db.execute("INSERT INTO plan_courses (plan_id, course_id, position) VALUES (?, ?, 1)",
                       (self.study_plan, course))
            parent = db.execute("""INSERT INTO lectures (course_id, lecture_number, status,
                estimated_hours, deadline, completed_at)
                VALUES (?, 1, 'Hoàn thành', 8, '2026-11-04', '2026-11-04')""", (course,)).lastrowid
            self.lesson = parent
            db.executemany("""INSERT INTO lecture_tasks (lecture_id, position, kind, title, status,
                estimated_hours, remaining_hours, deadline, completed_at)
                VALUES (?, ?, 'video', 'Part', ?, ?, ?, ?, ?)""", [
                (parent, 1, "Hoàn thành", 2, 0, "2026-11-04", "2026-11-04"),
                (parent, 2, "Hoàn thành", 3, 0, "2026-11-10", "2026-11-14"),
                (parent, 3, "Chưa bắt đầu", 1, 1, "2026-11-09", None),
                (parent, 4, "Chưa bắt đầu", 1, 1, "2026-11-19", None),
                (parent, 5, "Chưa bắt đầu", 1, 1, "2026-11-20", None),
                (parent, 6, "Hoàn thành", 1, 0, "2026-11-06", None),
            ])
            db.executemany("""INSERT INTO lectures (course_id, lecture_number, status,
                estimated_hours, deadline, completed_at) VALUES (?, ?, 'Hoàn thành', 1, ?, ?)""", [
                (course, 2, None, "2026-11-11"),
                (course, 3, "2026-10-29", "2026-10-29"),
                (course, 4, "2026-11-16", "2026-11-25"),
                (other_course, 1, "2026-11-06", "2026-11-06"),
            ])
            task = db.execute("SELECT id FROM lecture_tasks WHERE lecture_id=? AND position=1",
                              (parent,)).fetchone()[0]
            self.task = task
            db.executemany("""INSERT INTO schedule_events (course_id, lecture_id, task_id,
                changed_at, old_deadline, new_deadline, reason, kind)
                VALUES (?, ?, ?, ?, ?, ?, 'Example', ?)""", [
                (course, parent, task, "2026-10-31 19:00:00", "2026-11-01", "2026-11-03", "điều chỉnh"),
                (course, parent, task, "2026-11-15 10:00:00", "2026-11-03", "2026-11-07", "đặt hạn thủ công"),
                (course, parent, task, "2026-11-05 10:00:00", "2026-11-02", "2026-11-04", "hoàn thành"),
                (course, parent, None, "2026-11-05 10:00:00", "2026-11-02", "2026-11-04", "điều chỉnh"),
            ])
            plans = [db.execute("""INSERT INTO study_plans (owner_user_id, name, kind, status)
                VALUES (1, ?, 'habit', ?)""", (name, status)).lastrowid for name, status in (
                ("Active", "Đang hoạt động"), ("Paused", "Tạm dừng"),
            )]
            active, paused = [db.execute("""INSERT INTO habits (plan_id, title, weekdays_json,
                start_date, end_date, excluded_dates_json)
                VALUES (?, ?, '[0,1,2,3,4,5,6]', '2026-11-15', '2026-11-20', '["2026-11-17"]')""",
                (plan, name)).lastrowid for plan, name in zip(plans, ("Activity", "Paused activity"))]
            self.habit_plan, self.paused_plan = plans
            self.active_habit = active
            db.executemany("INSERT INTO habit_entries (habit_id, entry_date, status) VALUES (?, ?, ?)", [
                (active, "2026-11-16", "done"), (active, "2026-11-18", "missed"),
                (active, "2026-11-19", "skipped"), (paused, "2026-11-15", "done"),
            ])
            db.commit()

    def analysis(self, path="/"):
        contexts = []

        def capture(_sender, template, context, **kwargs):
            contexts.append(context["analysis"])

        with template_rendered.connected_to(capture, self.app):
            response = self.client.get(path)
        self.assertEqual(response.status_code, 200)
        self.assertIn('id="dashboard-analytics"', response.text)
        return contexts[0]

    def test_month_uses_distinct_dates_for_completions_deadlines_and_moves(self):
        analysis = self.analysis()
        self.assertEqual(analysis["period"], "month")
        self.assertEqual((analysis["completed"], analysis["hours"]), (3, 6))
        self.assertEqual(analysis["due"], {"on_time": 1, "late": 1, "overdue": 2, "today": 1, "undated": 1})
        self.assertEqual((analysis["completion_percent"], analysis["punctual_percent"]), (33, 50))
        self.assertEqual((analysis["late_average"], analysis["oldest_overdue"]), (4, 10))
        self.assertEqual((analysis["postponed"], analysis["moved_items"], analysis["move_average"]), (2, 1, 3))
        self.assertEqual(analysis["buckets"][0]["postponed"], 1)  # UTC timestamp becomes November 1 locally.
        self.assertEqual(analysis["habits"], {"done": 2, "missed": 1, "pending": 1, "skipped": 1,
                                             "sessions": 5, "recorded": 4, "recorded_percent": 80,
                                             "total": 4, "percent": 50})

    def test_week_and_year_filters_apply_cutoffs_and_calendar_buckets(self):
        week = self.analysis("/?period=week&date=2026-11-12")
        self.assertEqual((week["start"], week["end"]), (date(2026, 11, 9), date(2026, 11, 15)))
        self.assertEqual(len(week["buckets"]), 7)
        self.assertEqual((week["completed"], week["due_total"], week["postponed"]), (2, 2, 1))
        year = self.analysis("/?period=year&date=2026-07-01")
        self.assertEqual(len(year["buckets"]), 12)
        self.assertEqual(year["buckets"][9]["completed"], 1)
        self.assertEqual(year["buckets"][10]["completed"], 3)
        self.assertEqual(year["buckets"][11]["completed"], 0)
        self.assertEqual(self.client.get("/?period=day").status_code, 400)
        self.assertEqual(self.client.get("/?date=2026-11-20").status_code, 400)

    def test_study_filters_apply_to_all_metrics_down_to_one_task(self):
        with self.app.app_context():
            db = get_db()
            db.execute("""INSERT INTO lectures (course_id, lecture_number, status, estimated_hours,
                deadline, completed_at) VALUES (?, 1, 'Hoàn thành', 9, '2026-11-02', '2026-11-02')""",
                (self.loose_course,))
            db.commit()
        plan_url = f"/?plan_id={self.study_plan}"
        course_url = f"{plan_url}&course_id={self.course}"
        lesson_url = f"{course_url}&lecture_id={self.lesson}"
        plan = self.analysis(plan_url)
        self.assertEqual(self.analysis()["completed"], 4)
        self.assertEqual(plan["completed"], 3)
        self.assertEqual(plan["scope"]["fields"][-1]["choices"], [(self.course, "Analysis")])
        self.assertEqual(self.analysis(f"/?course_id={self.loose_course}")["hours"], 9)
        self.assertEqual(self.analysis(lesson_url)["completed"], 2)
        task = self.analysis(f"{lesson_url}&task_id={self.task}")
        self.assertEqual((task["completed"], task["hours"], task["due_total"], task["postponed"]), (1, 2, 1, 2))
        self.assertEqual(task["due"]["on_time"], 1)
        self.assertEqual(task["habits"]["sessions"], 0)
        self.assertEqual(task["scope"]["detail"]["id"], self.task)
        self.assertEqual(self.client.get(f"{plan_url}&course_id={self.loose_course}").status_code, 404)
        self.assertEqual(self.client.get(f"/?course_id={self.other_course}").status_code, 404)
        self.assertEqual(self.client.get(f"/?course_id={self.course}&task_id={self.task}").status_code, 404)

    def test_habit_filter_uses_only_the_selected_plan_or_habit(self):
        with self.app.app_context():
            db = get_db()
            db.execute("""INSERT INTO habits (plan_id, title, weekdays_json, start_date, end_date)
                VALUES (?, 'Another habit', '[0]', '2026-11-16', '2026-11-16')""", (self.habit_plan,))
            db.commit()
        plan_url = f"/?plan_id={self.habit_plan}"
        plan = self.analysis(plan_url)
        self.assertEqual((plan["completed"], plan["habits"]["sessions"]), (0, 5))
        self.assertEqual(plan["scope"]["kind"], "habit")
        habit = self.analysis(f"{plan_url}&habit_id={self.active_habit}")
        self.assertEqual((habit["habits"]["done"], habit["habits"]["sessions"]), (1, 4))
        self.assertEqual(sum(bucket["habit_done"] for bucket in habit["buckets"]), 1)
        self.assertEqual(self.client.get(f"/?plan_id={self.paused_plan}&habit_id={self.active_habit}").status_code, 404)
