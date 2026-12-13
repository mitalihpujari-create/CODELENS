import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bot, FileCode2, MessageSquarePlus, Send, Sparkles } from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState, NoticeBanner } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { ChatMessage, ChatSession } from "../types";

const QUICK_QUESTIONS = [
  "Where does the application start?",
  "What does calculate_order_total do?",
  "Which files depend on validate_discount?",
  "Explain detected errors and diagnostics",
];

export function AIAssistantPage() {
  const { currentProjectId, systemStatus, setJumpTarget } = useProject();
  const navigate = useNavigate();

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!currentProjectId) return;
    api
      .listChatSessions(currentProjectId)
      .then((list) => {
        setSessions(list);
        if (list.length > 0) {
          setActiveSessionId(list[0].id);
          setMessages(list[0].messages);
        } else {
          setActiveSessionId(null);
          setMessages([]);
        }
      })
      .catch((err: any) => setError(err.message));
  }, [currentProjectId]);

  const handleAsk = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (!currentProjectId || !q) return;
    setSending(true);
    setError(null);
    if (!promptText) setQuestion("");
    try {
      const res = await api.askQuestion(currentProjectId, q, activeSessionId);
      setActiveSessionId(res.session_id);
      const updatedSessions = await api.listChatSessions(currentProjectId);
      setSessions(updatedSessions);
      const cur = updatedSessions.find((s) => s.id === res.session_id);
      if (cur) setMessages(cur.messages);
    } catch (err: any) {
      setError(err.message || "Failed to ask question");
    } finally {
      setSending(false);
    }
  };

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to ask source-grounded questions about its architecture, functions, and errors."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FC]">AI Code Assistant</h1>
          <p className="text-xs text-[#9BA9BF]">
            Context-retrieved answers grounded strictly in analyzed symbols, dependencies, and uploaded source files.
          </p>
        </div>
        <button
          onClick={() => {
            setActiveSessionId(null);
            setMessages([]);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#F4F6FC]"
        >
          <MessageSquarePlus className="w-3.5 h-3.5 text-[#8B7CFF]" />
          New Session
        </button>
      </div>

      {systemStatus && (
        <NoticeBanner
          tone={systemStatus.ai.configured ? "info" : "warning"}
          title={`AI Provider: ${systemStatus.ai.active_provider}`}
          message={systemStatus.ai.message}
        />
      )}

      {error && <ErrorState message={error} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Session Sidebar */}
        <div className="lg:col-span-3 bg-[#151F32] border border-[#27354B] rounded-md p-3 h-[540px] flex flex-col">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
            Sessions ({sessions.length})
          </div>
          <div className="flex-1 overflow-y-auto space-y-1">
            {sessions.length === 0 ? (
              <p className="text-xs text-[#9BA9BF]">No conversations yet.</p>
            ) : (
              sessions.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    setActiveSessionId(s.id);
                    setMessages(s.messages);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded border text-xs truncate ${
                    s.id === activeSessionId
                      ? "bg-[#8B7CFF]/15 border-[#8B7CFF]/40 text-[#F4F6FC]"
                      : "bg-[#101827] border-[#27354B] text-[#9BA9BF] hover:text-[#F4F6FC]"
                  }`}
                >
                  {s.title}
                </button>
              ))
            )}
          </div>
        </div>

        {/* Chat Area */}
        <div className="lg:col-span-9 bg-[#151F32] border border-[#27354B] rounded-md p-4 h-[540px] flex flex-col">
          <div className="flex-1 overflow-y-auto space-y-3 pr-1">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <Bot className="w-8 h-8 text-[#8B7CFF] mb-2" />
                <p className="text-sm font-medium text-[#F4F6FC]">
                  Investigate the uploaded codebase
                </p>
                <p className="text-xs text-[#9BA9BF] mt-1 max-w-md">
                  Ask about entry points, functions, dependencies, or errors. Responses include clickable file and line citations.
                </p>
                <div className="flex flex-wrap justify-center gap-2 mt-4">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      onClick={() => handleAsk(q)}
                      className="px-3 py-1.5 rounded bg-[#101827] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#42C6D9]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-md border text-xs ${
                    m.role === "user"
                      ? "bg-[#1B2940] border-[#8B7CFF]/40 ml-12"
                      : "bg-[#101827] border-[#27354B] mr-8"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-mono font-semibold text-[#8B7CFF] uppercase text-[10px]">
                      {m.role === "user" ? "Developer" : `CODELENS Assistant (${m.provider})`}
                    </span>
                    {m.limited_context && (
                      <span className="text-[10px] font-mono text-[#F5B94C]">
                        limited matching context
                      </span>
                    )}
                  </div>
                  <div className="whitespace-pre-wrap text-[#F4F6FC] leading-relaxed">
                    {m.content}
                  </div>
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-[#27354B] flex flex-wrap gap-1.5">
                      {m.citations.map((c, idx) => (
                        <button
                          key={idx}
                          onClick={() => {
                            setJumpTarget({ filePath: c.file_path, line: c.line_number });
                            navigate("/workspace");
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] font-mono text-[11px] text-[#42C6D9]"
                        >
                          <FileCode2 className="w-3 h-3" />
                          {c.file_path}:{c.line_number}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk();
            }}
            className="mt-3 pt-3 border-t border-[#27354B] flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4 text-[#8B7CFF] shrink-0" />
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about entry points, dependencies, bugs, or architecture..."
              className="flex-1 bg-[#101827] border border-[#27354B] rounded px-3 py-2 text-xs text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
            />
            <button
              type="submit"
              disabled={sending || !question.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? "Thinking..." : "Ask"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
