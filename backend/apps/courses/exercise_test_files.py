from pathlib import Path
import re


QUESTION_ID_IN_FENCE = re.compile(
    r"(?m)^([ \t]*`{3,}python)(?:[ \t]+[qQ][1-9]\d*)?([ \t]*)$"
)


def normalize_exercise_markdown(markdown):
    return QUESTION_ID_IN_FENCE.sub(r"\1\2", markdown)


def find_exercise_test_files(markdown, courses_root):
    if not markdown or not courses_root.exists():
        return None

    normalized_markdown = normalize_exercise_markdown(markdown)
    matching_exercises = [
        path
        for path in courses_root.rglob("ex*.md")
        if normalize_exercise_markdown(path.read_text(encoding="utf-8"))
        == normalized_markdown
    ]
    if len(matching_exercises) > 1:
        raise ValueError("Le contenu de cet exercice correspond à plusieurs fichiers Markdown.")
    if not matching_exercises:
        return None

    test_path = matching_exercises[0].with_name(
        f"{matching_exercises[0].stem}.tests.py"
    )
    if not test_path.is_file():
        return None

    return (
        matching_exercises[0].read_text(encoding="utf-8"),
        test_path.read_text(encoding="utf-8"),
    )
