import React from "react";
import { Braces, Database, FileCode2, FileJson, FileText, Globe } from "lucide-react";

const EXT_BADGE: Record<string, { color: string; tag: string; icon: "code" | "json" | "text" | "sql" | "web" | "brace" }> = {
  py: { color: "#42C6D9", tag: "PY", icon: "code" },
  pyw: { color: "#42C6D9", tag: "PY", icon: "code" },
  java: { color: "#F5B94C", tag: "JV", icon: "code" },
  js: { color: "#F5B94C", tag: "JS", icon: "brace" },
  jsx: { color: "#42C6D9", tag: "JSX", icon: "brace" },
  ts: { color: "#8B7CFF", tag: "TS", icon: "brace" },
  tsx: { color: "#8B7CFF", tag: "TSX", icon: "brace" },
  html: { color: "#FF647C", tag: "HTML", icon: "web" },
  htm: { color: "#FF647C", tag: "HTML", icon: "web" },
  css: { color: "#42C6D9", tag: "CSS", icon: "web" },
  json: { color: "#F5B94C", tag: "JSON", icon: "json" },
  md: { color: "#9BA9BF", tag: "MD", icon: "text" },
  txt: { color: "#9BA9BF", tag: "TXT", icon: "text" },
  c: { color: "#42C6D9", tag: "C", icon: "code" },
  h: { color: "#8B7CFF", tag: "H", icon: "code" },
  cpp: { color: "#8B7CFF", tag: "C++", icon: "code" },
  cc: { color: "#8B7CFF", tag: "C++", icon: "code" },
  cxx: { color: "#8B7CFF", tag: "C++", icon: "code" },
  hpp: { color: "#8B7CFF", tag: "HPP", icon: "code" },
  sql: { color: "#39C98A", tag: "SQL", icon: "sql" },
  yml: { color: "#FF647C", tag: "YML", icon: "text" },
  yaml: { color: "#FF647C", tag: "YML", icon: "text" },
};

export function FileExtensionIcon({ filename, className = "w-3.5 h-3.5" }: { filename: string; className?: string }) {
  const ext = filename.includes(".") ? filename.split(".").pop()?.toLowerCase() || "" : "";
  const cfg = EXT_BADGE[ext];
  const color = cfg?.color || "#9BA9BF";

  if (cfg?.icon === "json") return <FileJson style={{ color }} className={`${className} shrink-0`} />;
  if (cfg?.icon === "sql") return <Database style={{ color }} className={`${className} shrink-0`} />;
  if (cfg?.icon === "web") return <Globe style={{ color }} className={`${className} shrink-0`} />;
  if (cfg?.icon === "brace") return <Braces style={{ color }} className={`${className} shrink-0`} />;
  if (cfg?.icon === "text") return <FileText style={{ color }} className={`${className} shrink-0`} />;
  return <FileCode2 style={{ color }} className={`${className} shrink-0`} />;
}
