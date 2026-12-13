from __future__ import annotations

import re
from dataclasses import dataclass, field

import javalang

from app.services.analyzer_python import ParsedClass, ParsedDiagnostic, ParsedFunction


@dataclass
class JavaFileAnalysis:
    module_name: str
    file_path: str
    line_count: int
    package_name: str = ""
    imports: list[str] = field(default_factory=list)
    classes: list[ParsedClass] = field(default_factory=list)
    functions: list[ParsedFunction] = field(default_factory=list)
    diagnostics: list[ParsedDiagnostic] = field(default_factory=list)
    complexity_sum: int = 0


def _get_line(lines: list[str], lineno: int | None) -> str:
    if not lineno or lineno < 1 or lineno > len(lines):
        return ""
    return lines[lineno - 1]


def _java_method_complexity(method_node: object) -> int:
    complexity = 1
    if not hasattr(method_node, "filter"):
        return complexity
    for _, node in method_node:
        if isinstance(
            node,
            (
                javalang.tree.IfStatement,
                javalang.tree.ForStatement,
                javalang.tree.WhileStatement,
                javalang.tree.DoStatement,
                javalang.tree.CatchClause,
                javalang.tree.TernaryExpression,
                javalang.tree.SwitchStatementCase,
            ),
        ):
            complexity += 1
        elif isinstance(node, javalang.tree.BinaryOperation) and node.operator in ("&&", "||"):
            complexity += 1
    return complexity


def _java_method_calls(method_node: object) -> list[str]:
    calls: list[str] = []
    seen: set[str] = set()
    for _, node in method_node:
        if isinstance(node, javalang.tree.MethodInvocation):
            target = f"{node.qualifier}.{node.member}" if node.qualifier else node.member
            if target and target not in seen:
                seen.add(target)
                calls.append(target)
    return calls


def _detect_missing_semicolon(lines: list[str], hint_line: int | None) -> tuple[int, str, str] | None:
    """Inspect around the parser error line for a Java statement missing a trailing semicolon."""
    candidates: list[int] = []
    if hint_line and 1 <= hint_line <= len(lines):
        for offset in (0, -1, -2, -3, 1):
            ln = hint_line + offset
            if 1 <= ln <= len(lines) and ln not in candidates:
                candidates.append(ln)
    else:
        candidates = list(range(1, len(lines) + 1))

    statement_enders = (";", "{", "}", ":")
    for ln in candidates:
        raw = lines[ln - 1]
        stripped = raw.rstrip()
        code_part = stripped.split("//")[0].strip()
        if not code_part:
            continue
        if code_part.startswith(("/*", "*", "@")):
            continue
        if code_part.endswith(statement_enders):
            continue
        # Ignore control headers like if (...) / for (...) / public class ...
        if re.match(r"^(if|else|for|while|switch|try|catch|finally|public|private|protected|class|interface)\b", code_part) and not code_part.startswith(("return ", "throw ")):
            continue
        if code_part.endswith(")") or "=" in code_part or code_part.startswith(("return ", "throw ", "import ", "package ")):
            fixed = f"{stripped};"
            return ln, raw, fixed
    return None


def analyze_java_file(file_path: str, module_name: str, source_code: str) -> JavaFileAnalysis:
    lines = source_code.splitlines()
    result = JavaFileAnalysis(
        module_name=module_name,
        file_path=file_path,
        line_count=len(lines),
    )

    try:
        tree = javalang.parse.parse(source_code)
    except (javalang.parser.JavaSyntaxError, javalang.tokenizer.LexerError) as err:
        hint_line = None
        if hasattr(err, "at") and getattr(err.at, "position", None):
            hint_line = err.at.position.line
        missing = _detect_missing_semicolon(lines, hint_line)
        if missing:
            ln, orig, fixed = missing
            result.diagnostics.append(
                ParsedDiagnostic(
                    file_path=file_path,
                    line_number=ln,
                    column_number=len(orig.rstrip()) + 1,
                    severity="error",
                    category="missing_punctuation",
                    message="Java statement appears to be missing a terminating semicolon ';'.",
                    original_code=orig,
                    source="javalang",
                    suggested_code=fixed,
                    explanation="The Java statement is missing its terminating semicolon.",
                    confidence="high",
                )
            )
        else:
            ln = hint_line or 1
            result.diagnostics.append(
                ParsedDiagnostic(
                    file_path=file_path,
                    line_number=ln,
                    column_number=None,
                    severity="error",
                    category="syntax_error",
                    message=f"Java syntax error: {getattr(err, 'description', str(err))}",
                    original_code=_get_line(lines, ln),
                    source="javalang",
                    suggested_code=None,
                    explanation=f"Java parser failed near line {ln}: {getattr(err, 'description', str(err))}",
                    confidence="medium",
                )
            )
        return result

    if tree.package:
        result.package_name = tree.package.name

    result.imports = [imp.path for imp in tree.imports]

    for type_decl in tree.types:
        if isinstance(
            type_decl,
            (
                javalang.tree.ClassDeclaration,
                javalang.tree.InterfaceDeclaration,
                javalang.tree.EnumDeclaration,
            ),
        ):
            qname = f"{result.package_name}.{type_decl.name}" if result.package_name else type_decl.name
            bases: list[str] = []
            if getattr(type_decl, "extends", None):
                ext = type_decl.extends
                if isinstance(ext, list):
                    bases.extend([e.name for e in ext if hasattr(e, "name")])
                elif hasattr(ext, "name"):
                    bases.append(ext.name)
            if getattr(type_decl, "implements", None):
                bases.extend([i.name for i in type_decl.implements if hasattr(i, "name")])

            cls_line = type_decl.position.line if type_decl.position else 1
            result.classes.append(
                ParsedClass(
                    name=type_decl.name,
                    qualified_name=qname,
                    line_number=cls_line,
                    end_line=cls_line,
                    bases=bases,
                    docstring=type_decl.documentation,
                )
            )

            members = getattr(type_decl, "methods", []) + getattr(type_decl, "constructors", [])
            for m in members:
                m_line = m.position.line if m.position else cls_line
                params = [f"{p.type.name} {p.name}" for p in getattr(m, "parameters", [])]
                comp = _java_method_complexity(m)
                calls = _java_method_calls(m)
                result.functions.append(
                    ParsedFunction(
                        name=m.name,
                        qualified_name=f"{qname}.{m.name}",
                        class_qualified_name=qname,
                        line_number=m_line,
                        end_line=m_line,
                        parameters=params,
                        calls=calls,
                        complexity=comp,
                        loc=1,
                        is_method=True,
                        docstring=getattr(m, "documentation", None),
                    )
                )
                result.complexity_sum += comp

    # Basic Java code-quality checks
    for idx, line in enumerate(lines, start=1):
        if re.search(r'"[^"]*"\s*==\s*[A-Za-z_]\w*|[A-Za-z_]\w*\s*==\s*"[^"]*"', line):
            result.diagnostics.append(
                ParsedDiagnostic(
                    file_path=file_path,
                    line_number=idx,
                    column_number=1,
                    severity="warning",
                    category="common_mistake",
                    message="String comparison with '==' compares references rather than content.",
                    original_code=line,
                    source="java_static",
                    suggested_code=None,
                    explanation="Use .equals(...) instead of '==' when comparing Java String values.",
                    confidence="medium",
                )
            )

    return result
