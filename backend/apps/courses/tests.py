from pathlib import Path
from tempfile import TemporaryDirectory

from django.test import TestCase, override_settings
from django.urls import reverse
from rest_framework.test import APITestCase
from rest_framework import status

from apps.courses.exercise_test_files import find_exercise_test_files
from apps.courses.models import Node
from apps.courses.serializers import NodeDetailSerializer
from apps.records.models import Attempt
from apps.users.models import User


class ExerciseTestFileTests(TestCase):
    def test_finds_test_file_next_to_matching_exercise_markdown(self):
        markdown = "Exercise statement"
        with TemporaryDirectory() as temporary_directory:
            courses_root = Path(temporary_directory)
            exercise_directory = courses_root / "chap1"
            exercise_directory.mkdir()
            (exercise_directory / "ex1.md").write_text(markdown, encoding="utf-8")
            test_file = exercise_directory / "ex1.tests.py"
            test_file.write_text("QUESTION_TESTS = {}", encoding="utf-8")

            self.assertEqual(
                find_exercise_test_files(markdown, courses_root),
                (markdown, "QUESTION_TESTS = {}"),
            )

    def test_returns_no_script_when_the_exercise_has_no_test_file(self):
        with TemporaryDirectory() as temporary_directory:
            courses_root = Path(temporary_directory)
            exercise_directory = courses_root / "chap1"
            exercise_directory.mkdir()
            (exercise_directory / "ex1.md").write_text("Exercise statement", encoding="utf-8")

            self.assertIsNone(
                find_exercise_test_files("Exercise statement", courses_root)
            )

    def test_question_identifiers_do_not_break_markdown_matching(self):
        stored_markdown = "Prompt\n```python\n\n```"
        source_markdown = "Prompt\n```python Q1\n\n```"
        with TemporaryDirectory() as temporary_directory:
            courses_root = Path(temporary_directory)
            exercise_directory = courses_root / "chap1"
            exercise_directory.mkdir()
            (exercise_directory / "ex1.md").write_text(source_markdown, encoding="utf-8")
            (exercise_directory / "ex1.tests.py").write_text(
                "QUESTION_TESTS = {}", encoding="utf-8"
            )

            result = find_exercise_test_files(stored_markdown, courses_root)

            self.assertEqual(
                result,
                (source_markdown, "QUESTION_TESTS = {}"),
            )

    def test_lowercase_legacy_identifiers_match_uppercase_source(self):
        stored_markdown = "Prompt\n```python q1\n\n```"
        source_markdown = "Prompt\n```python Q1\n\n```"
        with TemporaryDirectory() as temporary_directory:
            courses_root = Path(temporary_directory)
            exercise_directory = courses_root / "chap1"
            exercise_directory.mkdir()
            (exercise_directory / "ex1.md").write_text(source_markdown, encoding="utf-8")
            (exercise_directory / "ex1.tests.py").write_text(
                "QUESTION_TESTS = {}", encoding="utf-8"
            )

            self.assertEqual(
                find_exercise_test_files(stored_markdown, courses_root),
                (source_markdown, "QUESTION_TESTS = {}"),
            )

    def test_exercise_detail_includes_its_test_script_when_present(self):
        stored_markdown = "Prompt\n```python\n\n```"
        source_markdown = "Prompt\n```python Q1\n\n```"
        with TemporaryDirectory() as temporary_directory:
            courses_root = Path(temporary_directory)
            exercise_directory = courses_root / "chap1"
            exercise_directory.mkdir()
            (exercise_directory / "ex1.md").write_text(source_markdown, encoding="utf-8")
            (exercise_directory / "ex1.tests.py").write_text(
                "QUESTION_TESTS = {}", encoding="utf-8"
            )
            node = Node.objects.create(
                type=Node.Type.EXERCISE,
                public=True,
                title="Exercise",
                description="",
                grade_level="",
                subject="",
                content={"content": stored_markdown},
            )

            with override_settings(COURSES_DATA_DIR=courses_root):
                result = NodeDetailSerializer(node).data

            self.assertEqual(result["content"]["content"], source_markdown)
            self.assertEqual(result["content"]["test_script"], "QUESTION_TESTS = {}")

    def test_exercise_detail_omits_test_script_when_no_file_exists(self):
        markdown = "Exercise statement"
        with TemporaryDirectory() as temporary_directory:
            courses_root = Path(temporary_directory)
            exercise_directory = courses_root / "chap1"
            exercise_directory.mkdir()
            (exercise_directory / "ex1.md").write_text(markdown, encoding="utf-8")
            node = Node.objects.create(
                type=Node.Type.EXERCISE,
                public=True,
                title="Exercise",
                description="",
                grade_level="",
                subject="",
                content={"content": markdown},
            )

            with override_settings(COURSES_DATA_DIR=courses_root):
                result = NodeDetailSerializer(node).data

            self.assertNotIn("test_script", result["content"])


class ExerciseAnswerTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="student",
            password="password",
            role=User.Role.STUDENT,
        )
        self.node = Node.objects.create(
            type=Node.Type.EXERCISE,
            public=True,
            title="Double",
            description="",
            grade_level="",
            subject="",
            content={"content": "", "answer": "legacy output"},
        )
        self.client.force_authenticate(self.user)
        self.url = reverse("node-answer", kwargs={"pk": self.node.pk})

    def test_saves_passed_and_failed_exercise_results(self):
        cases = [
            {"passed": True, "total": 13, "failed_cases": []},
            {
                "passed": False,
                "total": 13,
                "failed_cases": [{
                    "case": 2,
                    "input": "(-3,)",
                    "expected": "-6",
                    "actual": "3",
                }],
            },
        ]

        for result in cases:
            with self.subTest(passed=result["passed"]):
                response = self.client.post(
                    self.url,
                    {
                        "answer": "def double(x): return x * 2",
                        "result": result,
                        "modified_at": self.node.modified_at.isoformat(),
                    },
                    format="json",
                )

                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertEqual(response.data["correct"], result["passed"])
                latest_attempt = Attempt.objects.order_by("-id").first()
                self.assertEqual(latest_attempt.attempt["result"], result)

    def test_rejects_inconsistent_verification_results(self):
        response = self.client.post(
            self.url,
            {
                "answer": "def double(x): return x * 2",
                "result": {
                    "passed": True,
                    "total": 13,
                    "failed_cases": [{
                        "case": 1,
                        "input": "(1,)",
                        "expected": "2",
                        "actual": "0",
                    }],
                },
                "modified_at": self.node.modified_at.isoformat(),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Attempt.objects.exists())
