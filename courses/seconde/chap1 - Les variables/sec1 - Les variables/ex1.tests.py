"""Tests de l'exercice ex1.md, organisés par identifiant de question.

Les identifiants Q1, Q2 et Q3 correspondent aux trois consignes numérotées.
"""

import ast
import re


def _result(name, passed, expected, actual):
    return {
        "name": name,
        "passed": passed,
        "expected": expected,
        "actual": actual,
    }


def check_Q1(variables, output):
    age = variables.get("age")
    return [
        _result("age définie", "age" in variables, "une variable age", repr(age)),
        _result("age entier", type(age) is int, "un entier", type(age).__name__),
    ]


def check_Q2(variables, output):
    names = ("force", "agilite", "endurance")
    values = [variables.get(name) for name in names]
    tests = [
        _result(
            f"{name} entier",
            type(value) is int,
            "un entier",
            repr(value),
        )
        for name, value in zip(names, values)
    ]
    tests.append(
        _result(
            "10 points répartis",
            all(type(value) is int for value in values)
            and sum(values) == 10,
            "force + agilite + endurance = 10",
            repr(values),
        )
    )
    return tests


def check_Q3(variables, output, source):
    names = ("age", "force", "agilite", "endurance")
    if any(name not in variables for name in names):
        return [
            _result(
                "phrase de l'aventurier",
                False,
                "les variables age, force, agilite et endurance doivent être définies",
                output.strip(),
            )
        ]

    tree = ast.parse(source)
    variables_in_print = any(
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "print"
        and set(names).issubset(
            {
                child.id
                for argument in node.args
                for child in ast.walk(argument)
                if isinstance(child, ast.Name)
            }
        )
        for node in ast.walk(tree)
    )
    expected = (
        f"Mon aventurier a {variables['age']} ans, et ses compétences sont "
        f"force = {variables['force']} , agilite = {variables['agilite']} , "
        f"endurance = {variables['endurance']} ."
    )
    normalized_output = re.sub(r"\s+([,.])", r"\1", " ".join(output.split()))
    normalized_expected = re.sub(r"\s+([,.])", r"\1", " ".join(expected.split()))
    if normalized_output.endswith("."):
        normalized_output = normalized_output[:-1].rstrip()
    if normalized_expected.endswith("."):
        normalized_expected = normalized_expected[:-1].rstrip()

    return [
        _result(
            "variables utilisées dans print",
            variables_in_print,
            "age, force, agilite et endurance dans les arguments de print",
            source.strip(),
        ),
        _result(
            "phrase de l'aventurier",
            normalized_output == normalized_expected,
            expected,
            output.strip(),
        )
    ]


QUESTION_TESTS = {
    "Q1": {"kind": "variables", "check": check_Q1},
    "Q2": {"kind": "variables", "check": check_Q2},
    "Q3": {"kind": "output", "check": check_Q3, "check_source": True},
}
