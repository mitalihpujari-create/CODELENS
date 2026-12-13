from __future__ import annotations

import ast
import builtins
from dataclasses import dataclass, field
from typing import Any

BUILTIN_NAMES = set(dir(builtins)) | {"__name__", "__file__", "__doc__", "self", "cls"}


@dataclass
class ParsedClass:
    name: str
    qualified_name: str
    line_number: int
    end_line: int
    bases: list[str] = field(default_factory=list)
    docstring: str | None = None


@dataclass
class ParsedFunction:
    name: str
    qualified_name: str
    class_qualified_name: str | None
    line_number: int
    end_line: int
    parameters: list[str] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)
    complexity: int = 1
    loc: int = 1
    is_method: bool = False
    docstring: str | None = None


@dataclass
class ParsedDiagnostic:
    file_path: str
    line_number: int
    column_number: int | None
    severity: str
    category: str
    message: str
    original_code: str
    source: str = "python_ast"
    suggested_code: str | None = None
    explanation: str | None = None
    confidence: str = "high"


@dataclass
class PythonFileAnalysis:
    module_name: str
    file_path: str
    line_count: int
    imports: list[str] = field(default_factory=list)
    classes: list[ParsedClass] = field(default_factory=list)
    functions: list[ParsedFunction] = field(default_factory=list)
    diagnostics: list[ParsedDiagnostic] = field(default_factory=list)
    complexity_sum: int = 0


def _get_line(lines: list[str], lineno: int | None) -> str:
    if not lineno or lineno < 1 or lineno > len(lines):
        return ""
    return lines[lineno - 1]


def _expr_to_name(node: ast.AST | None) -> str:
    if node is None:
        return ""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = _expr_to_name(node.value)
        return f"{base}.{node.attr}" if base else node.attr
    if isinstance(node, ast.Call):
        return _expr_to_name(node.func)
    if isinstance(node, ast.Subscript):
        return _expr_to_name(node.value)
    return ""


def _compute_complexity(node: ast.AST) -> int:
    complexity = 1
    for child in ast.walk(node):
        if isinstance(
            child,
            (
                ast.If,
                ast.For,
                ast.AsyncFor,
                ast.While,
                ast.ExceptHandler,
                ast.With,
                ast.AsyncWith,
                ast.IfExp,
                ast.Assert,
            ),
        ):
            complexity += 1
        elif isinstance(child, ast.BoolOp):
            complexity += max(1, len(child.values) - 1)
        elif isinstance(child, ast.comprehension):
            complexity += 1 + len(child.ifs)
    return complexity


def _extract_calls(node: ast.AST) -> list[str]:
    calls: list[str] = []
    seen: set[str] = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Call):
            name = _expr_to_name(child.func)
            if name and name not in seen:
                seen.add(name)
                calls.append(name)
    return calls


def _extract_params(args: ast.arguments) -> list[str]:
    params: list[str] = []
    for a in getattr(args, "posonlyargs", []):
        params.append(a.arg)
    for a in args.args:
        params.append(a.arg)
    if args.vararg:
        params.append(f"*{args.vararg.arg}")
    for a in args.kwonlyargs:
        params.append(a.arg)
    if args.kwarg:
        params.append(f"**{args.kwarg.arg}")
    return params


def _suggest_python_syntax_fix(lines: list[str], err: SyntaxError) -> tuple[str | None, str | None]:
    lineno = err.lineno or 1
    line = _get_line(lines, lineno)
    stripped = line.rstrip("\r\n")
    indent = stripped[: len(stripped) - len(stripped.lstrip())]
    body = stripped.strip()

    if not body:
        return None, None

    block_keywords = ("def ", "class ", "if ", "elif ", "else", "for ", "while ", "try", "except", "finally", "with ")
    if any(body.startswith(k) for k in block_keywords) and not body.endswith(":"):
        # Check if parens/brackets are balanced
        if body.count("(") == body.count(")") and body.count("[") == body.count("]"):
            return (
                f"{stripped}:",
                f"Python block header '{body.split()[0]}' is missing a trailing colon ':' at line {lineno}.",
            )

    if body.count("(") > body.count(")"):
        missing = body.count("(") - body.count(")")
        return (
            f"{stripped}{')' * missing}",
            f"Line {lineno} has {missing} unclosed opening parenthesis '('.",
        )

    if body.count("[") > body.count("]"):
        missing = body.count("[") - body.count("]")
        return (
            f"{stripped}{']' * missing}",
            f"Line {lineno} has {missing} unclosed opening bracket '['.",
        )

    if "==" not in body and "=" in body and (body.startswith("if ") or body.startswith("elif ")):
        fixed = stripped.replace("=", "==", 1)
        return (
            fixed,
            "Conditional expression uses assignment '=' instead of equality comparison '=='.",
        )

    if body.startswith("print ") and not body.startswith("print("):
        arg = body[len("print ") :].strip()
        return (
            f"{indent}print({arg})",
            "Python 3 requires parentheses for print() calls.",
        )

    return None, None


def _collect_assigned_names(target: ast.AST, out: set[str]) -> None:
    if isinstance(target, ast.Name):
        out.add(target.id)
    elif isinstance(target, (ast.Tuple, ast.List)):
        for elt in target.elts:
            _collect_assigned_names(elt, out)
    elif isinstance(target, ast.Starred):
        _collect_assigned_names(target.value, out)


def _check_undefined_names(
    tree: ast.Module, file_path: str, lines: list[str]
) -> list[ParsedDiagnostic]:
    diagnostics: list[ParsedDiagnostic] = []
    module_defined: set[str] = set(BUILTIN_NAMES)

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            module_defined.add(node.name)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                module_defined.add(alias.asname or alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.name == "*":
                    return diagnostics  # Cannot reliably check undefined names with star imports
                module_defined.add(alias.asname or alias.name)
        elif isinstance(node, ast.Assign):
            for t in node.targets:
                _collect_assigned_names(t, module_defined)
        elif isinstance(node, ast.AnnAssign):
            _collect_assigned_names(node.target, module_defined)
        elif isinstance(node, ast.For):
            _collect_assigned_names(node.target, module_defined)

    def _scan_function(fn: ast.FunctionDef | ast.AsyncFunctionDef, outer_scope: set[str]) -> None:
        local_scope = set(outer_scope)
        for p in _extract_params(fn.args):
            local_scope.add(p.lstrip("*"))

        for child in ast.walk(fn):
            if isinstance(child, ast.Assign):
                for t in child.targets:
                    _collect_assigned_names(t, local_scope)
            elif isinstance(child, (ast.AnnAssign, ast.AugAssign)):
                _collect_assigned_names(child.target, local_scope)
            elif isinstance(child, (ast.For, ast.AsyncFor)):
                _collect_assigned_names(child.target, local_scope)
            elif isinstance(child, ast.With):
                for item in child.items:
                    if item.optional_vars:
                        _collect_assigned_names(item.optional_vars, local_scope)
            elif isinstance(child, ast.ExceptHandler) and child.name:
                local_scope.add(child.name)
            elif isinstance(child, ast.comprehension):
                _collect_assigned_names(child.target, local_scope)
            elif isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                local_scope.add(child.name)
            elif isinstance(child, ast.Import):
                for alias in child.names:
                    local_scope.add(alias.asname or alias.name.split(".")[0])
            elif isinstance(child, ast.ImportFrom):
                for alias in child.names:
                    local_scope.add(alias.asname or alias.name)
            elif isinstance(child, ast.NamedExpr):
                _collect_assigned_names(child.target, local_scope)
            elif isinstance(child, ast.Global):
                local_scope.update(child.names)
            elif isinstance(child, ast.Nonlocal):
                local_scope.update(child.names)

        reported: set[tuple[int, str]] = set()
        for child in ast.walk(fn):
            if isinstance(child, ast.Name) and isinstance(child.ctx, ast.Load):
                if child.id not in local_scope and (child.lineno, child.id) not in reported:
                    reported.add((child.lineno, child.id))
                    orig = _get_line(lines, child.lineno)
                    diagnostics.append(
                        ParsedDiagnostic(
                            file_path=file_path,
                            line_number=child.lineno,
                            column_number=child.col_offset + 1,
                            severity="error",
                            category="undefined_name",
                            message=f"Name '{child.id}' is not defined in this scope.",
                            original_code=orig,
                            source="python_ast",
                            suggested_code=None,
                            explanation=f"Identifier '{child.id}' is referenced in '{fn.name}' before assignment or import.",
                            confidence="medium",
                        )
                    )

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            _scan_function(node, module_defined)
        elif isinstance(node, ast.ClassDef):
            class_scope = set(module_defined) | {node.name}
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    _scan_function(item, class_scope)

    return diagnostics


def analyze_python_file(file_path: str, module_name: str, source_code: str) -> PythonFileAnalysis:
    lines = source_code.splitlines()
    result = PythonFileAnalysis(
        module_name=module_name,
        file_path=file_path,
        line_count=len(lines),
    )

    try:
        tree = ast.parse(source_code, filename=file_path)
    except SyntaxError as err:
        lineno = err.lineno or 1
        orig = _get_line(lines, lineno)
        suggested, explanation = _suggest_python_syntax_fix(lines, err)
        result.diagnostics.append(
            ParsedDiagnostic(
                file_path=file_path,
                line_number=lineno,
                column_number=err.offset,
                severity="error",
                category="syntax_error",
                message=f"SyntaxError: {err.msg}",
                original_code=orig,
                source="python_ast",
                suggested_code=suggested,
                explanation=explanation or f"Python parser failed at line {lineno}: {err.msg}",
                confidence="high" if suggested else "medium",
            )
        )
        return result

    # Imports
    imports: list[str] = []
    seen_imports: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in seen_imports:
                    seen_imports.add(alias.name)
                    imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            mod = "." * node.level + (node.module or "")
            if mod and mod not in seen_imports:
                seen_imports.add(mod)
                imports.append(mod)
    result.imports = imports

    # Classes and Functions
    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            qname = f"{module_name}.{node.name}"
            bases = [_expr_to_name(b) for b in node.bases if _expr_to_name(b)]
            result.classes.append(
                ParsedClass(
                    name=node.name,
                    qualified_name=qname,
                    line_number=node.lineno,
                    end_line=getattr(node, "end_lineno", node.lineno) or node.lineno,
                    bases=bases,
                    docstring=ast.get_docstring(node),
                )
            )
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    comp = _compute_complexity(item)
                    end_l = getattr(item, "end_lineno", item.lineno) or item.lineno
                    result.functions.append(
                        ParsedFunction(
                            name=item.name,
                            qualified_name=f"{qname}.{item.name}",
                            class_qualified_name=qname,
                            line_number=item.lineno,
                            end_line=end_l,
                            parameters=_extract_params(item.args),
                            calls=_extract_calls(item),
                            complexity=comp,
                            loc=max(1, end_l - item.lineno + 1),
                            is_method=True,
                            docstring=ast.get_docstring(item),
                        )
                    )
                    result.complexity_sum += comp
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            comp = _compute_complexity(node)
            end_l = getattr(node, "end_lineno", node.lineno) or node.lineno
            result.functions.append(
                ParsedFunction(
                    name=node.name,
                    qualified_name=f"{module_name}.{node.name}",
                    class_qualified_name=None,
                    line_number=node.lineno,
                    end_line=end_l,
                    parameters=_extract_params(node.args),
                    calls=_extract_calls(node),
                    complexity=comp,
                    loc=max(1, end_l - node.lineno + 1),
                    is_method=False,
                    docstring=ast.get_docstring(node),
                )
            )
            result.complexity_sum += comp

    # Code-quality diagnostics & actionable fixes
    for node in ast.walk(tree):
        # 1. Bare except
        if isinstance(node, ast.ExceptHandler) and node.type is None:
            orig = _get_line(lines, node.lineno)
            indent = orig[: len(orig) - len(orig.lstrip())]
            result.diagnostics.append(
                ParsedDiagnostic(
                    file_path=file_path,
                    line_number=node.lineno,
                    column_number=node.col_offset + 1,
                    severity="warning",
                    category="code_quality",
                    message="Bare 'except:' catches SystemExit and KeyboardInterrupt.",
                    original_code=orig,
                    source="python_ast",
                    suggested_code=f"{indent}except Exception as exc:",
                    explanation="Catching 'Exception' avoids masking SystemExit, KeyboardInterrupt, and generator exits.",
                    confidence="high",
                )
            )

        # 2. Mutable default arguments
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for default in node.args.defaults + [d for d in node.args.kw_defaults if d is not None]:
                if isinstance(default, (ast.List, ast.Dict, ast.Set)):
                    orig = _get_line(lines, node.lineno)
                    fixed = orig.replace("=[]", "=None").replace("= []", "=None").replace("={}", "=None").replace("= {}", "=None")
                    result.diagnostics.append(
                        ParsedDiagnostic(
                            file_path=file_path,
                            line_number=node.lineno,
                            column_number=node.col_offset + 1,
                            severity="warning",
                            category="common_mistake",
                            message=f"Function '{node.name}' uses a mutable default argument.",
                            original_code=orig,
                            source="python_ast",
                            suggested_code=fixed if fixed != orig else None,
                            explanation="Mutable defaults are shared across all calls. Default to None and initialize inside the function body.",
                            confidence="high" if fixed != orig else "medium",
                        )
                    )

        # 3. Comparison with None using == or !=
        if isinstance(node, ast.Compare):
            for op, comp in zip(node.ops, node.comparators):
                if isinstance(comp, ast.Constant) and comp.value is None and isinstance(op, (ast.Eq, ast.NotEq)):
                    orig = _get_line(lines, node.lineno)
                    if isinstance(op, ast.Eq):
                        fixed = orig.replace("== None", "is None")
                    else:
                        fixed = orig.replace("!= None", "is not None")
                    result.diagnostics.append(
                        ParsedDiagnostic(
                            file_path=file_path,
                            line_number=node.lineno,
                            column_number=node.col_offset + 1,
                            severity="info",
                            category="code_quality",
                            message="Comparison to None should use 'is' or 'is not'.",
                            original_code=orig,
                            source="python_ast",
                            suggested_code=fixed if fixed != orig else None,
                            explanation="PEP 8 recommends identity comparison ('is None' / 'is not None') over equality operators.",
                            confidence="high" if fixed != orig else "medium",
                        )
                    )

        # 4. Literal division by zero
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)):
            if isinstance(node.right, ast.Constant) and node.right.value == 0:
                orig = _get_line(lines, node.lineno)
                result.diagnostics.append(
                    ParsedDiagnostic(
                        file_path=file_path,
                        line_number=node.lineno,
                        column_number=node.col_offset + 1,
                        severity="error",
                        category="runtime_risk",
                        message="Division or modulo by literal zero will raise ZeroDivisionError.",
                        original_code=orig,
                        source="python_ast",
                        suggested_code=None,
                        explanation="Guard the denominator or replace literal 0 before dividing.",
                        confidence="high",
                    )
                )

    # 5. Undefined names
    result.diagnostics.extend(_check_undefined_names(tree, file_path, lines))

    # 6. High complexity warning
    for fn in result.functions:
        if fn.complexity >= 10:
            orig = _get_line(lines, fn.line_number)
            result.diagnostics.append(
                ParsedDiagnostic(
                    file_path=file_path,
                    line_number=fn.line_number,
                    column_number=1,
                    severity="warning",
                    category="high_complexity",
                    message=f"Function '{fn.name}' has cyclomatic complexity {fn.complexity} (>= 10).",
                    original_code=orig,
                    source="python_ast",
                    suggested_code=None,
                    explanation="Consider extracting cohesive helper functions to reduce branching complexity.",
                    confidence="high",
                )
            )

    return result
