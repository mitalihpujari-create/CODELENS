import React, { useEffect, useRef } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";

const MONACO_LANGUAGE_MAP: Record<string, string> = {
  python: "python",
  java: "java",
  javascript: "javascript",
  typescript: "typescript",
  c: "c",
  cpp: "cpp",
  html: "html",
  css: "css",
  json: "json",
  markdown: "markdown",
  sql: "sql",
  yaml: "yaml",
  xml: "xml",
  toml: "ini",
  text: "plaintext",
};

interface CodeViewerProps {
  code: string;
  language?: string;
  highlightLine?: number | null;
  readOnly?: boolean;
  onChange?: (val: string) => void;
  height?: string;
  showMinimap?: boolean;
  onSave?: () => void;
  onCursorChange?: (pos: { lineNumber: number; column: number }) => void;
  onEditorReady?: (editor: any) => void;
  path?: string;
}

export function CodeViewer({
  code,
  language = "python",
  highlightLine,
  readOnly = true,
  onChange,
  height = "460px",
  showMinimap = false,
  onSave,
  onCursorChange,
  onEditorReady,
  path,
}: CodeViewerProps) {
  const editorRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const monacoLang = MONACO_LANGUAGE_MAP[language] || "plaintext";

  const applyHighlight = () => {
    const editor = editorRef.current;
    if (!editor) return;
    if (!highlightLine || highlightLine < 1) {
      decorationsRef.current = editor.deltaDecorations(decorationsRef.current, []);
      return;
    }
    editor.revealLineInCenter(highlightLine);
    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, [
      {
        range: {
          startLineNumber: highlightLine,
          startColumn: 1,
          endLineNumber: highlightLine,
          endColumn: 1,
        },
        options: {
          isWholeLine: true,
          className: "codelens-highlight-line",
          inlineClassName: "codelens-highlight-inline",
        },
      },
    ]);
  };

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    onEditorReady?.(editor);
    applyHighlight();

    // Ctrl+S / Cmd+S save shortcut
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveRef.current?.();
    });

    editor.onDidChangeCursorPosition((e: any) => {
      onCursorChange?.({
        lineNumber: e.position.lineNumber,
        column: e.position.column,
      });
    });
  };

  useEffect(() => {
    applyHighlight();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightLine, code]);

  return (
    <div className="border border-[#27354B] rounded-md overflow-hidden bg-[#0B1020] h-full">
      <style>{`
        .codelens-highlight-line {
          background-color: rgba(139, 124, 255, 0.22) !important;
          border-left: 3px solid #8B7CFF !important;
        }
      `}</style>
      <Editor
        height={height}
        path={path}
        language={monacoLang}
        value={code}
        theme="vs-dark"
        onMount={handleMount}
        onChange={(val) => onChange?.(val ?? "")}
        options={{
          readOnly,
          minimap: { enabled: showMinimap },
          fontSize: 13,
          fontFamily: "'JetBrains Mono', monospace",
          lineNumbers: "on",
          scrollBeyondLastLine: false,
          automaticLayout: true,
          autoIndent: "full",
          tabSize: 4,
          insertSpaces: true,
          matchBrackets: "always",
          bracketPairColorization: { enabled: true },
          quickSuggestions: true,
          suggestOnTriggerCharacters: true,
          find: { addExtraSpaceOnTop: false },
          padding: { top: 10, bottom: 10 },
        }}
      />
    </div>
  );
}
