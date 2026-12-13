import React from "react";
import { AlertCircle, FolderGit2, Info, Loader2 } from "lucide-react";

export function LoadingState({ label = "Loading analysis data..." }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center bg-[#151F32] border border-[#27354B] rounded-md">
      <Loader2 className="w-7 h-7 text-[#8B7CFF] animate-spin mb-3" />
      <p className="text-sm font-medium text-[#F4F6FC]">{label}</p>
      <p className="text-xs text-[#9BA9BF] mt-1">Querying CODELENS backend intelligence engine</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-6 text-center bg-[#151F32] border border-[#27354B] rounded-md">
      <div className="w-11 h-11 rounded-md bg-[#1B2940] border border-[#27354B] flex items-center justify-center mb-3">
        <FolderGit2 className="w-5 h-5 text-[#42C6D9]" />
      </div>
      <h3 className="text-sm font-semibold text-[#F4F6FC]">{title}</h3>
      <p className="text-xs text-[#9BA9BF] max-w-md mt-1.5 leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex items-start gap-3 p-4 bg-[#FF647C]/10 border border-[#FF647C]/40 rounded-md">
      <AlertCircle className="w-5 h-5 text-[#FF647C] shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-[#F4F6FC]">Operation Error</p>
        <p className="text-xs text-[#F4F6FC]/85 mt-1 break-words">{message}</p>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] rounded text-[#F4F6FC]"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function NoticeBanner({
  tone = "info",
  title,
  message,
}: {
  tone?: "info" | "warning";
  title?: string;
  message: string;
}) {
  const isWarn = tone === "warning";
  return (
    <div
      className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-md border text-xs ${
        isWarn
          ? "bg-[#F5B94C]/10 border-[#F5B94C]/30 text-[#F4F6FC]"
          : "bg-[#42C6D9]/10 border-[#42C6D9]/30 text-[#F4F6FC]"
      }`}
    >
      <Info className={`w-4 h-4 shrink-0 mt-0.5 ${isWarn ? "text-[#F5B94C]" : "text-[#42C6D9]"}`} />
      <div>
        {title && <span className="font-semibold mr-1.5">{title}:</span>}
        <span className="text-[#9BA9BF]">{message}</span>
      </div>
    </div>
  );
}
