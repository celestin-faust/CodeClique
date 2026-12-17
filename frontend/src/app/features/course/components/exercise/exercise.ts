import { ChangeDetectionStrategy, Component, computed, input, output, signal, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MarkdownCodeChange, MarkdownViewer } from '@shared/components/markdown-viewer/markdown-viewer';
import { Auth } from '@shared/services/auth/auth';
import { ExerciseTestResult, Node, NodeInfo } from '@shared/services/node/node';
import { Pyodide } from '@shared/services/pyodide/pyodide';

const RESULT_PREFIX = '__CODECLIQUE_RESULT__:';

export function createExerciseTestCode(
  studentCode: Record<string, string>,
  testScript: string,
): string {
  return `
import contextlib
import io
import json

_student_sources = json.loads(${JSON.stringify(JSON.stringify(studentCode))})
_test_script = ${JSON.stringify(testScript)}

def _append_result(question_id, name, expected, actual, passed, test_results, failed_cases):
    result = {
        "case": len(test_results) + 1,
        "input": f"{question_id}: {name}",
        "expected": str(expected),
        "actual": str(actual),
        "passed": bool(passed),
    }
    test_results.append(result)
    if not result["passed"]:
        failed_cases.append(result)

def _run_question_tests():
    _test_namespace = {}
    exec(_test_script, _test_namespace)
    _question_tests = _test_namespace.get("QUESTION_TESTS")
    if not isinstance(_question_tests, dict) or not _question_tests:
        return {"configuration_error": "Le fichier ne définit aucun test dans QUESTION_TESTS."}

    _student_namespace = {}
    _test_results = []
    _failed_cases = []

    for _question_id, _question_test in _question_tests.items():
        if not isinstance(_question_id, str) or not isinstance(_question_test, dict):
            return {"configuration_error": "Une entrée de QUESTION_TESTS est invalide."}

        _student_source = _student_sources.get(_question_id)
        if not _student_source:
            _append_result(
                _question_id,
                "bloc de code associé",
                "un bloc Python identifié avec " + _question_id,
                "aucun code fourni",
                False,
                _test_results,
                _failed_cases,
            )
            continue

        _question_output = io.StringIO()
        with contextlib.redirect_stdout(_question_output), contextlib.redirect_stderr(io.StringIO()):
            exec(_student_source, _student_namespace)

        _kind = _question_test.get("kind")
        if _kind in ("variables", "output"):
            _check = _question_test.get("check")
            if not callable(_check):
                return {"configuration_error": "Chaque test variables/output doit définir check."}
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                if _question_test.get("check_source") is True:
                    _outcomes = _check(
                        _student_namespace,
                        _question_output.getvalue(),
                        _student_source,
                    )
                else:
                    _outcomes = _check(_student_namespace, _question_output.getvalue())
            if not isinstance(_outcomes, list):
                return {"configuration_error": "La fonction check doit renvoyer une liste de tests."}
            for _outcome in _outcomes:
                if not isinstance(_outcome, dict) or type(_outcome.get("passed")) is not bool:
                    return {"configuration_error": "Un résultat de check doit contenir un booléen passed."}
                _append_result(
                    _question_id,
                    _outcome.get("name", "test"),
                    _outcome.get("expected", ""),
                    _outcome.get("actual", ""),
                    _outcome["passed"],
                    _test_results,
                    _failed_cases,
                )
        elif _kind == "function":
            _function_name = _question_test.get("function_name")
            _student_function = _student_namespace.get(_function_name)
            _solution = _question_test.get("solution")
            _get_cases = _question_test.get("get_cases")
            _generate_cases = _question_test.get("generate_cases")
            if not isinstance(_function_name, str) or not callable(_student_function):
                return {"configuration_error": "Le nom de fonction testé est absent du code de l'élève."}
            if not callable(_solution) or not callable(_get_cases) or not callable(_generate_cases):
                return {"configuration_error": "Un test de fonction doit définir solution, get_cases et generate_cases."}

            _random_count = _question_test.get("random_count", _test_namespace.get("RANDOM_COUNT", 0))
            if type(_random_count) is not int or _random_count < 0:
                return {"configuration_error": "RANDOM_COUNT doit être un entier positif ou nul."}
            _cases = list(_get_cases()) + list(_generate_cases(_random_count))
            if not _cases:
                return {"configuration_error": "Aucun cas de test n'est défini pour " + _question_id + "."}
            for _arguments in _cases:
                _expected = _solution(*_arguments)
                _actual = _student_function(*_arguments)
                _append_result(
                    _question_id,
                    "entrée " + repr(_arguments),
                    repr(_expected),
                    repr(_actual),
                    _actual == _expected,
                    _test_results,
                    _failed_cases,
                )
        else:
            return {"configuration_error": "Type de test inconnu pour " + _question_id + "."}

    if not _test_results:
        return {"configuration_error": "Aucun cas de test n'a été exécuté."}
    return {
        "passed": not _failed_cases,
        "total": len(_test_results),
        "test_cases": _test_results,
        "failed_cases": _failed_cases,
    }

try:
    _check_result = _run_question_tests()
except BaseException as _error:
    _check_result = {"exception": type(_error).__name__}
print(${JSON.stringify(RESULT_PREFIX)} + json.dumps(_check_result))
`;
}

type ExerciseCheckResult =
  | { errorType: string }
  | { configurationError: string }
  | { testResult: ExerciseTestResult };

function isExerciseTestResult(value: unknown): value is ExerciseTestResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  return typeof result['passed'] === 'boolean'
    && typeof result['total'] === 'number'
    && Array.isArray(result['failed_cases'])
    && Array.isArray(result['test_cases']);
}

function parseExerciseCheckResult(output: string): ExerciseCheckResult {
  const resultLine = output.split('\n').reverse().find(line => line.startsWith(RESULT_PREFIX));
  if (!resultLine) throw new Error('Le script de vérification n’a renvoyé aucun résultat.');

  const value: unknown = JSON.parse(resultLine.slice(RESULT_PREFIX.length));
  if (!value || typeof value !== 'object') throw new Error('Le résultat de vérification est invalide.');

  const result = value as Record<string, unknown>;
  if (typeof result['exception'] === 'string') {
    return { errorType: result['exception'] };
  }
  if (typeof result['configuration_error'] === 'string') {
    return { configurationError: result['configuration_error'] };
  }
  if (isExerciseTestResult(value)) return { testResult: value };
  throw new Error('Le résultat de vérification est invalide.');
}

function getPythonExceptionType(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  const lastLine = message.trim().split(/\r?\n/).pop() ?? '';
  return /^([A-Za-z_]\w*)(?::.*)?$/.exec(lastLine)?.[1] ?? null;
}

const PYTHON_EXCEPTION_EXPLANATIONS: Record<string, string> = {
  SyntaxError: 'La syntaxe du code est invalide.',
  IndentationError: 'Les instructions ne sont pas indentées correctement.',
  TabError: 'Le code mélange des tabulations et des espaces pour l’indentation.',
  NameError: 'Une variable ou une fonction utilisée n’est pas définie.',
  UnboundLocalError: 'Une variable locale est utilisée avant d’avoir reçu une valeur.',
  ValueError: 'Une fonction a reçu une valeur du bon type, mais qui n’est pas acceptable.',
  TypeError: 'Une opération ou une fonction a reçu une donnée du mauvais type.',
  IndexError: 'Le code cherche un élément à une position inexistante.',
  KeyError: 'Le dictionnaire ne contient pas la clé demandée.',
  ZeroDivisionError: 'Le code tente une division par zéro.',
  AttributeError: 'L’objet ne possède pas l’attribut demandé.',
  AssertionError: 'Une condition attendue par le code n’est pas respectée.',
  RecursionError: 'Le code effectue trop d’appels récursifs.',
  OverflowError: 'Le résultat d’un calcul dépasse la limite numérique permise.',
  KeyboardInterrupt: 'L’exécution a été interrompue avant sa fin.',
};

@Component({
  selector: 'app-exercise',
  imports: [MarkdownViewer, MatButtonModule, MatIconModule],
  templateUrl: './exercise.html',
  styleUrl: './exercise.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Exercise {
  node = input.required<NodeInfo>();
  completed = output<void>();
  pyodide = inject(Pyodide);
  private nodeService = inject(Node);
  auth = inject(Auth);

  studentCodeByQuestion = signal<Record<string, string>>({});
  verificationResult = signal<ExerciseTestResult | null>(null);
  pythonErrorType = signal<string | null>(null);
  configurationError = signal<string | null>(null);
  hasLocalCheck = signal(false);
  isChecking = signal(false);
  submissionError = signal<string | null>(null);
  progressError = signal<string | null>(null);
  hasTestScript = computed(() => Boolean(this.node().content?.test_script?.trim()));
  hasStudentCode = computed(() =>
    Object.values(this.studentCodeByQuestion()).some(code => code.trim().length > 0)
  );

  displayedResult = computed(() => {
    if (!this.hasTestScript() || !this.hasLocalCheck()) return null;
    return this.verificationResult();
  });

  onCodeChanged(change: MarkdownCodeChange): void {
    const questionId = change.questionId;
    if (!questionId) return;
    this.studentCodeByQuestion.update(codes => ({
      ...codes,
      [questionId]: change.code,
    }));
  }

  explainPythonError(type: string): string {
    return PYTHON_EXCEPTION_EXPLANATIONS[type]
      ?? 'Une erreur est survenue pendant l’exécution du code.';
  }

  async verify(): Promise<void> {
    const currentNode = this.node();
    const codeByQuestion = this.studentCodeByQuestion();
    const code = JSON.stringify(codeByQuestion);
    const testScript = currentNode.content?.test_script;
    if (
      !this.auth.currentUser()
      || !this.pyodide.isReady()
      || !this.hasStudentCode()
      || !testScript?.trim()
      || this.isChecking()
    ) return;

    this.isChecking.set(true);
    this.hasLocalCheck.set(true);
    this.verificationResult.set(null);
    this.pythonErrorType.set(null);
    this.configurationError.set(null);
    this.submissionError.set(null);
    this.progressError.set(null);

    try {
      const output = await this.pyodide.runAsync(createExerciseTestCode(codeByQuestion, testScript));
      const checkResult = parseExerciseCheckResult(output);
      if ('errorType' in checkResult) {
        this.pythonErrorType.set(checkResult.errorType);
        return;
      }
      if ('configurationError' in checkResult) {
        this.configurationError.set(checkResult.configurationError);
        return;
      }

      const result = checkResult.testResult;
      this.verificationResult.set(result);

      const response = await this.nodeService.submitExerciseResult(
        currentNode.id,
        code,
        result,
        currentNode.modified_at ?? ''
      );
      if (response.correct !== result.passed) {
        throw new Error('Le résultat enregistré ne correspond pas à la vérification.');
      }

      if (result.passed) {
        try {
          await this.nodeService.updateProgress(currentNode.id, 'completed');
          this.completed.emit();
        } catch (error) {
          console.error('Failed to update exercise progress:', error);
          this.progressError.set('La réussite est enregistrée, mais la progression n’a pas pu être mise à jour.');
        }
      }
    } catch (error) {
      console.error('Exercise verification failed:', error);
      const exceptionType = getPythonExceptionType(error);
      if (exceptionType) {
        this.pythonErrorType.set(exceptionType);
      } else {
        this.submissionError.set('La vérification n’a pas pu être exécutée. Réessayez.');
      }
    } finally {
      this.isChecking.set(false);
    }
  }
}
