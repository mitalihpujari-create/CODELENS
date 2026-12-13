import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Bot,
  Bug,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FilePlus2,
  Files,
  Folder,
  FolderOpen,
  FolderPlus,
  Gauge,
  GitBranch,
  History,
  Map as MapIcon,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  SaveAll,
  Search,
  ShieldAlert,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { CodeViewer } from "../components/CodeViewer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { IntegratedTerminalPanel } from "../components/IntegratedTerminalPanel";
import { EmptyState } from "../components/StatusStates";
import { FileExtensionIcon } from "../components/WorkspaceIcons";
import { useProject } from "../context/ProjectContext";
import { useTerminal } from "../context/TerminalContext";
import type { DiagnosticItem, FileSearchMatch, FileTreeNode } from "../types";

interface OpenTab {
  path: string;
  filename: string;
  language: string;
  savedContent: string;
  content: string;
  workingCopyModified: boolean;
}

interface ContextMenuState {
  x: number;
  y: number;
  path: string;
  type: "dir" | "file";
}

interface PromptModalState {
  mode: "new_file" | "new_folder" | "rename" | "new_project";
  title: string;
  placeholder: string;
  initialValue: string;
  targetPath?: string;
}

export function CodeWorkspacePage() {
  const {
    currentProject,
    currentProjectId,
    refreshProjects,
    triggerAnalysis,
    analyzing,
    systemStatus,
    notify,
    jumpTarget,
    setJumpTarget,
  } = useProject();
  const {
    bridgeOnline,
    activeSessionId,
    createTerminal,
    sendInputToSession,
    subscribeFsEvents,
  } = useTerminal();
  const navigate = useNavigate();

  // Explorer & Search State
  const [sidebarTab, setSidebarTab] = useState<"explorer" | "search">("explorer");
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncWarnings, setSyncWarnings] = useState<string[]>([]);
  const syncInFlightRef = useRef(false);
  const lastTreeJsonRef = useRef<string>("");
  const [revealedPath, setRevealedPath] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<FileSearchMatch[]>([]);
  const [searching, setSearching] = useState(false);

  // Tabs & Editor State
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const [cursorPos, setCursorPos] = useState({ lineNumber: 1, column: 1 });
  const [showMinimap, setShowMinimap] = useState(true);
  const editorInstanceRef = useRef<any>(null);

  // Bottom Panel (Problems / Output / Terminal)
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<"problems" | "output" | "terminal">("terminal");
  const [bottomHeight, setBottomHeight] = useState(250);
  const [bottomMaximized, setBottomMaximized] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
  const [outputLogs, setOutputLogs] = useState<string[]>([
    "CODELENS Code Workspace ready. Edit files, press Ctrl+S to save, or use the integrated PTY terminal below.",
  ]);

  // Context Menu & Modals
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [promptModal, setPromptModal] = useState<PromptModalState | null>(null);
  const [promptInput, setPromptInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<{ path: string; type: "dir" | "file" } | null>(null);
  const [confirmCloseTab, setConfirmCloseTab] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.path === activeTabPath) || null,
    [tabs, activeTabPath]
  );

  const dirtyCount = useMemo(
    () => tabs.filter((t) => t.content !== t.savedContent).length,
    [tabs]
  );

  const appendOutput = useCallback((line: string) => {
    setOutputLogs((prev) => [...prev.slice(-80), `[${new Date().toLocaleTimeString()}] ${line}`]);
  }, []);

  const expandParentsOf = useCallback((relPath: string) => {
    const parts = relPath.split("/");
    if (parts.length <= 1) return;
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      for (let i = 1; i < parts.length; i++) {
        next.add(parts.slice(0, i).join("/"));
      }
      return next;
    });
  }, []);

  const loadWorkspaceData = useCallback(
    async (pid: number) => {
      try {
        const [syncRes, diagsRes] = await Promise.all([
          api.syncProjectFiles(pid),
          api.getDiagnostics(pid),
        ]);
        lastTreeJsonRef.current = JSON.stringify(syncRes.tree);
        setTree(syncRes.tree);
        setSyncWarnings(syncRes.warnings || []);
        setSyncError(null);
        setDiagnostics(diagsRes);

        // Expand top-level directories automatically
        setExpandedDirs((prev) => {
          const next = new Set(prev);
          syncRes.tree.forEach((n) => {
            if (n.type === "dir") next.add(n.path);
          });
          return next;
        });

        if (jumpTarget) {
          await openFileInTab(pid, jumpTarget.filePath, jumpTarget.line ?? null);
          setJumpTarget(null);
        } else if (syncRes.files.length > 0 && tabs.length === 0) {
          const def = syncRes.files.find((f) => f.relative_path === "app.py") || syncRes.files[0];
          await openFileInTab(pid, def.relative_path, null);
        }
      } catch (err: any) {
        const msg = err.message || "Failed to load workspace files";
        setSyncError(msg);
        notify("error", msg);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [jumpTarget]
  );

  useEffect(() => {
    setTabs([]);
    setActiveTabPath(null);
    setSearchResults([]);
    if (currentProjectId) {
      loadWorkspaceData(currentProjectId);
    } else {
      setTree([]);
      setDiagnostics([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId]);

  useEffect(() => {
    if (jumpTarget && currentProjectId) {
      openFileInTab(currentProjectId, jumpTarget.filePath, jumpTarget.line ?? null);
      setJumpTarget(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpTarget]);

  // Close context menu on global click
  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const syncFromDiskAndRefresh = useCallback(
    async (opts?: { silent?: boolean; changedPath?: string | null }) => {
      if (!currentProjectId || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      try {
        const res = await api.syncProjectFiles(currentProjectId);
        setSyncError(null);
        setSyncWarnings(res.warnings || []);

        const treeJson = JSON.stringify(res.tree);
        const treeChanged = treeJson !== lastTreeJsonRef.current;
        if (treeChanged) {
          lastTreeJsonRef.current = treeJson;
          setTree(res.tree);
        }

        const diskSet = new Set(res.files.map((f) => f.relative_path));
        const normalizedChanged = opts?.changedPath?.replace(/\\/g, "/") || null;

        // Reconcile open tabs with disk state without discarding unsaved user edits
        setTabs((prev) => {
          const next: OpenTab[] = [];
          for (const t of prev) {
            const isDirty = t.content !== t.savedContent;
            if (!diskSet.has(t.path) && !isDirty) {
              if (activeTabPath === t.path) {
                setActiveTabPath(null);
              }
              continue;
            }
            next.push(t);
          }
          return next;
        });

        // If an open clean tab was modified on disk via terminal, reload its contents
        const tabsToReload = tabs.filter(
          (t) =>
            t.content === t.savedContent &&
            diskSet.has(t.path) &&
            (!normalizedChanged || t.path === normalizedChanged || t.path === activeTabPath)
        );
        for (const t of tabsToReload) {
          try {
            const fresh = await api.getFileContent(currentProjectId, t.path);
            if (fresh.content !== t.savedContent) {
              setTabs((prev) =>
                prev.map((item) =>
                  item.path === t.path && item.content === item.savedContent
                    ? {
                        ...item,
                        savedContent: fresh.content,
                        content: fresh.content,
                        workingCopyModified: fresh.working_copy_modified,
                      }
                    : item
                )
              );
            }
          } catch {
            // ignore transient read during rename/write
          }
        }

        if (treeChanged) {
          await refreshProjects(currentProjectId);
          if (!opts?.silent) {
            appendOutput("Synchronized Explorer with files on disk.");
          }
        }
      } catch (err: any) {
        const msg = err?.message || "Failed to synchronize workspace files from disk";
        setSyncError(msg);
        if (!opts?.silent) {
          notify("error", msg);
        }
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [currentProjectId, tabs, activeTabPath, refreshProjects, appendOutput, notify]
  );

  // Real-time filesystem change events pushed from terminal-bridge WebSocket
  useEffect(() => {
    if (!currentProjectId) return;
    return subscribeFsEvents((ev) => {
      if (ev.type === "fs_error") {
        setSyncError(ev.message || "Filesystem watcher error");
        return;
      }
      if (ev.projectId === null || ev.projectId === currentProjectId) {
        void syncFromDiskAndRefresh({ silent: true, changedPath: ev.changedPath });
      }
    });
  }, [currentProjectId, subscribeFsEvents, syncFromDiskAndRefresh]);

  // Safety-net sync on window focus & periodic background check while in Code Workspace
  useEffect(() => {
    if (!currentProjectId) return;
    const onFocus = () => {
      void syncFromDiskAndRefresh({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    const interval = window.setInterval(() => {
      void syncFromDiskAndRefresh({ silent: true });
    }, 3000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(interval);
    };
  }, [currentProjectId, syncFromDiskAndRefresh]);

  const openFileInTab = async (pid: number, path: string, line: number | null = null) => {
    expandParentsOf(path);
    const existing = tabs.find((t) => t.path === path);
    if (existing) {
      setActiveTabPath(path);
      setHighlightLine(line);
      return;
    }
    try {
      const data = await api.getFileContent(pid, path);
      const filename = path.split("/").pop() || path;
      const newTab: OpenTab = {
        path: data.relative_path,
        filename,
        language: data.language,
        savedContent: data.content,
        content: data.content,
        workingCopyModified: data.working_copy_modified,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabPath(data.relative_path);
      setHighlightLine(line);
    } catch (err: any) {
      notify("error", err.message || `Could not open ${path}`);
    }
  };

  const saveTab = async (tabPath: string, refreshAfter = true) => {
    if (!currentProjectId) return;
    const tab = tabs.find((t) => t.path === tabPath);
    if (!tab) return;
    try {
      const updated = await api.updateFileContent(currentProjectId, tab.path, tab.content);
      setTabs((prev) =>
        prev.map((t) =>
          t.path === tabPath
            ? {
                ...t,
                savedContent: updated.content,
                content: updated.content,
                workingCopyModified: updated.working_copy_modified,
              }
            : t
        )
      );
      appendOutput(`Saved ${tab.path}`);
      notify("success", `Saved ${tab.filename}`);
      if (refreshAfter) {
        const diags = await api.getDiagnostics(currentProjectId);
        setDiagnostics(diags);
      }
    } catch (err: any) {
      notify("error", err.message || `Failed to save ${tab.filename}`);
    }
  };

  const saveAllTabs = async () => {
    if (!currentProjectId) return;
    const dirtyTabs = tabs.filter((t) => t.content !== t.savedContent);
    if (dirtyTabs.length === 0) {
      notify("info", "All open files are already saved.");
      return;
    }
    for (const t of dirtyTabs) {
      await saveTab(t.path, false);
    }
    await api.runAnalysis(currentProjectId);
    const [filesRes, diagsRes] = await Promise.all([
      api.listProjectFiles(currentProjectId),
      api.getDiagnostics(currentProjectId),
    ]);
    setTree(filesRes.tree);
    setDiagnostics(diagsRes);
    await refreshProjects(currentProjectId);
    appendOutput(`Saved ${dirtyTabs.length} file(s) and refreshed static analysis.`);
  };

  const closeTab = (tabPath: string, force = false) => {
    const tab = tabs.find((t) => t.path === tabPath);
    if (!force && tab && tab.content !== tab.savedContent) {
      setConfirmCloseTab(tabPath);
      return;
    }
    setTabs((prev) => {
      const filtered = prev.filter((t) => t.path !== tabPath);
      if (activeTabPath === tabPath) {
        setActiveTabPath(filtered.length > 0 ? filtered[filtered.length - 1].path : null);
      }
      return filtered;
    });
    setConfirmCloseTab(null);
  };

  const handleFolderUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      let targetPid = currentProjectId;
      const firstRel = (fileList[0] as any).webkitRelativePath || "Uploaded Folder";
      const folderName = firstRel.split("/")[0] || "Uploaded Project";
      if (!targetPid) {
        const created = await api.createProject(folderName, "Uploaded directly via CODELENS Code Workspace");
        targetPid = created.id;
      }
      const proj = await api.uploadProjectFolder(targetPid, fileList);
      setTabs([]);
      setActiveTabPath(null);
      await refreshProjects(proj.id);
      await loadWorkspaceData(proj.id);
      appendOutput(`Uploaded folder '${folderName}' (${proj.file_count} files indexed & analyzed).`);
      notify("success", `Opened folder '${folderName}' (${proj.file_count} files).`);
    } catch (err: any) {
      notify("error", err.message || "Folder upload failed");
    } finally {
      setUploading(false);
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  };

  const handleZipUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      let targetPid = currentProjectId;
      if (!targetPid) {
        const created = await api.createProject(
          file.name.replace(/\.zip$/i, ""),
          "Uploaded ZIP via CODELENS Code Workspace"
        );
        targetPid = created.id;
      }
      const proj = await api.uploadProjectZip(targetPid, file);
      setTabs([]);
      setActiveTabPath(null);
      await refreshProjects(proj.id);
      await loadWorkspaceData(proj.id);
      appendOutput(`Uploaded ZIP '${file.name}' (${proj.file_count} files).`);
      notify("success", `Loaded ZIP '${file.name}'.`);
    } catch (err: any) {
      notify("error", err.message || "ZIP upload failed");
    } finally {
      setUploading(false);
      if (zipInputRef.current) zipInputRef.current.value = "";
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentProjectId || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchProjectFiles(currentProjectId, searchQuery.trim(), true);
      setSearchResults(res.results);
    } catch (err: any) {
      notify("error", err.message || "Search failed");
    } finally {
      setSearching(false);
    }
  };

  const openPrompt = (modal: PromptModalState) => {
    setPromptModal(modal);
    setPromptInput(modal.initialValue);
  };

  const handlePromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptModal) return;
    const val = promptInput.trim();
    if (!val) return;

    try {
      if (promptModal.mode === "new_project") {
        const created = await api.createProject(val, "Empty workspace project created in CODELENS");
        await refreshProjects(created.id);
        setTabs([]);
        setActiveTabPath(null);
        notify("success", `Created empty project '${created.name}'.`);
      } else if (currentProjectId) {
        if (promptModal.mode === "new_file") {
          const created = await api.createFile(currentProjectId, val, "");
          await refreshProjects(currentProjectId);
          await loadWorkspaceData(currentProjectId);
          await openFileInTab(currentProjectId, created.relative_path);
          appendOutput(`Created file ${created.relative_path}`);
          notify("success", `Created ${created.relative_path}`);
        } else if (promptModal.mode === "new_folder") {
          await api.createFolder(currentProjectId, val);
          await loadWorkspaceData(currentProjectId);
          expandParentsOf(val + "/_");
          appendOutput(`Created folder ${val}`);
          notify("success", `Created folder ${val}`);
        } else if (promptModal.mode === "rename" && promptModal.targetPath) {
          const oldPath = promptModal.targetPath;
          await api.renameEntry(currentProjectId, oldPath, val);
          setTabs((prev) =>
            prev.map((t) => {
              if (t.path === oldPath) {
                return { ...t, path: val, filename: val.split("/").pop() || val };
              }
              if (t.path.startsWith(oldPath + "/")) {
                const updatedPath = val + t.path.slice(oldPath.length);
                return { ...t, path: updatedPath, filename: updatedPath.split("/").pop() || updatedPath };
              }
              return t;
            })
          );
          if (activeTabPath === oldPath) setActiveTabPath(val);
          await refreshProjects(currentProjectId);
          await loadWorkspaceData(currentProjectId);
          appendOutput(`Renamed ${oldPath} → ${val}`);
          notify("success", `Renamed to ${val}`);
        }
      }
      setPromptModal(null);
    } catch (err: any) {
      notify("error", err.message || "Operation failed");
    }
  };

  const handleDuplicate = async (path: string) => {
    if (!currentProjectId) return;
    try {
      const dup = await api.duplicateFile(currentProjectId, path);
      await refreshProjects(currentProjectId);
      await loadWorkspaceData(currentProjectId);
      await openFileInTab(currentProjectId, dup.relative_path);
      appendOutput(`Duplicated ${path} → ${dup.relative_path}`);
      notify("success", `Created duplicate ${dup.relative_path}`);
    } catch (err: any) {
      notify("error", err.message || "Duplicate failed");
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!currentProjectId || !confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    try {
      await api.deleteEntry(currentProjectId, target.path);
      setTabs((prev) =>
        prev.filter((t) => t.path !== target.path && !t.path.startsWith(target.path + "/"))
      );
      if (
        activeTabPath &&
        (activeTabPath === target.path || activeTabPath.startsWith(target.path + "/"))
      ) {
        setActiveTabPath(null);
      }
      await refreshProjects(currentProjectId);
      await loadWorkspaceData(currentProjectId);
      appendOutput(`Deleted ${target.path}`);
      notify("info", `Deleted ${target.path}`);
    } catch (err: any) {
      notify("error", err.message || "Delete failed");
    }
  };

  const handleRunActiveFile = async () => {
    if (!activeTab) return;
    if (activeTab.content !== activeTab.savedContent) {
      await saveTab(activeTab.path, false);
    }
    setBottomOpen(true);
    setBottomTab("terminal");

    let targetSessId = activeSessionId;
    if (!targetSessId) {
      const created = await createTerminal();
      targetSessId = created?.id || null;
    }
    if (!targetSessId) {
      notify("info", "Enable and connect the Local PTY Terminal below to run files in the shell.");
      return;
    }

    const cmd =
      activeTab.language === "python"
        ? `python "${activeTab.path}"\r`
        : activeTab.language === "java"
        ? `javac "${activeTab.path}"; java -cp . "${activeTab.path.replace(/\.java$/i, "").replace(/\//g, ".")}"\r`
        : "";

    if (!cmd) {
      notify("info", `Direct run supports Python and Java files (current: ${activeTab.language}).`);
      return;
    }
    setTimeout(() => {
      sendInputToSession(targetSessId!, cmd);
    }, 150);
  };

  const handleAnalyzeWorkspace = async () => {
    if (!currentProjectId) return;
    await api.syncProjectFiles(currentProjectId);
    if (dirtyCount > 0) {
      await saveAllTabs();
      return;
    }
    await triggerAnalysis();
    await loadWorkspaceData(currentProjectId);
    appendOutput("Workspace static analysis refreshed.");
  };

  const startResizeBottom = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = bottomHeight;
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY;
      setBottomHeight(Math.max(140, Math.min(620, startH + delta)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const isDir = node.type === "dir";
      const isExpanded = expandedDirs.has(node.path);
      const isSelected = activeTabPath === node.path;
      const isRevealed = revealedPath === node.path;
      const isDirty = tabs.some((t) => t.path === node.path && t.content !== t.savedContent);

      if (isDir) {
        return (
          <div key={node.path}>
            <div
              onClick={() =>
                setExpandedDirs((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                })
              }
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({ x: e.clientX, y: e.clientY, path: node.path, type: "dir" });
              }}
              style={{ paddingLeft: `${depth * 12 + 8}px` }}
              className={`flex items-center gap-1.5 py-1 pr-2 text-xs cursor-pointer select-none rounded ${
                isRevealed
                  ? "bg-[#42C6D9]/20 text-[#F4F6FC]"
                  : "text-[#9BA9BF] hover:text-[#F4F6FC] hover:bg-[#1B2940]"
              }`}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              )}
              {isExpanded ? (
                <FolderOpen className="w-3.5 h-3.5 text-[#42C6D9] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-[#42C6D9] shrink-0" />
              )}
              <span className="truncate">{node.name}</span>
            </div>
            {isExpanded && node.children && <div>{renderTreeNodes(node.children, depth + 1)}</div>}
          </div>
        );
      }

      return (
        <div
          key={node.path}
          onClick={() => currentProjectId && openFileInTab(currentProjectId, node.path)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({ x: e.clientX, y: e.clientY, path: node.path, type: "file" });
          }}
          style={{ paddingLeft: `${depth * 12 + 22}px` }}
          className={`flex items-center justify-between py-1 pr-2 text-xs cursor-pointer select-none rounded ${
            isSelected
              ? "bg-[#8B7CFF]/20 text-[#F4F6FC] border border-[#8B7CFF]/40"
              : isRevealed
              ? "bg-[#42C6D9]/20 text-[#F4F6FC]"
              : "text-[#9BA9BF] hover:text-[#F4F6FC] hover:bg-[#1B2940]"
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <FileExtensionIcon filename={node.name} />
            <span className="truncate font-mono text-[11px]">{node.name}</span>
          </span>
          {isDirty ? (
            <span className="w-2 h-2 rounded-full bg-[#F5B94C] shrink-0" title="Unsaved changes" />
          ) : (
            <span className="text-[10px] font-mono text-[#9BA9BF]/60 shrink-0 ml-1">
              {node.line_count ?? 0}
            </span>
          )}
        </div>
      );
    });
  };

  return (
    <div className="flex flex-col h-[calc(100vh-5.5rem)] bg-[#0B1020] border border-[#27354B] rounded-md overflow-hidden">
      {/* Hidden Folder & ZIP Inputs */}
      <input
        ref={folderInputRef}
        type="file"
        // @ts-expect-error webkitdirectory is standard in Chromium/Edge/Firefox for directory upload
        webkitdirectory=""
        directory=""
        multiple
        className="hidden"
        onChange={(e) => handleFolderUpload(e.target.files)}
      />
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip"
        className="hidden"
        onChange={(e) => handleZipUpload(e.target.files?.[0] ?? null)}
      />

      {/* Top IDE Toolbar */}
      <div className="h-10 bg-[#101827] border-b border-[#27354B] px-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[#F4F6FC] truncate">
            {currentProject ? currentProject.name : "No Project Open"}
          </span>
          <button
            onClick={() => folderInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-[11px] text-[#42C6D9]"
            title="Upload an entire local folder directly (preserves nested directories)"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {uploading ? "Uploading..." : "Open Folder"}
          </button>
          <button
            onClick={() => zipInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-[11px] text-[#9BA9BF] hover:text-[#F4F6FC]"
          >
            <Upload className="w-3 h-3" />
            Open ZIP
          </button>
          <button
            onClick={() =>
              openPrompt({
                mode: "new_project",
                title: "Create New Empty Project",
                placeholder: "e.g., Microservice Workspace",
                initialValue: "",
              })
            }
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-[11px] text-[#9BA9BF] hover:text-[#F4F6FC]"
          >
            <FilePlus2 className="w-3 h-3" />
            New Project
          </button>
        </div>

        {/* Workspace Actions + Connected Modules */}
        {currentProject && (
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {activeTab && (activeTab.language === "python" || activeTab.language === "java") && (
              <button
                onClick={handleRunActiveFile}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#39C98A]/15 hover:bg-[#39C98A]/25 border border-[#39C98A]/40 text-[11px] font-medium text-[#39C98A]"
                title="Run active file in integrated PTY terminal"
              >
                <Play className="w-3 h-3" />
                Run
              </button>
            )}
            <button
              onClick={saveAllTabs}
              disabled={dirtyCount === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-[11px] text-[#F4F6FC] disabled:opacity-40"
              title="Save all modified tabs and re-analyze"
            >
              <SaveAll className="w-3 h-3 text-[#8B7CFF]" />
              Save All {dirtyCount > 0 ? `(${dirtyCount})` : ""}
            </button>
            <button
              onClick={handleAnalyzeWorkspace}
              disabled={analyzing}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#8B7CFF]/15 hover:bg-[#8B7CFF]/25 border border-[#8B7CFF]/40 text-[11px] text-[#F4F6FC]"
            >
              <RefreshCw className={`w-3 h-3 text-[#8B7CFF] ${analyzing ? "animate-spin" : ""}`} />
              Analyze
            </button>
            <div className="hidden xl:flex items-center gap-1 pl-2 border-l border-[#27354B]">
              {[
                { to: "/architecture", icon: Network, title: "Architecture Mapper" },
                { to: "/debug", icon: Bug, title: "Bug Journey" },
                { to: "/fixes", icon: Wrench, title: "Smart Fixes" },
                { to: "/ripple", icon: GitBranch, title: "Change Ripple" },
                { to: "/performance", icon: Gauge, title: "Performance" },
                { to: "/health", icon: ShieldAlert, title: "Health Radar" },
                { to: "/ai", icon: Bot, title: "AI Assistant" },
                { to: "/timemachine", icon: History, title: "Time Machine" },
              ].map(({ to, icon: Icon, title }) => (
                <button
                  key={to}
                  onClick={() => navigate(to)}
                  title={title}
                  className="p-1.5 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#42C6D9]"
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Main Workspace Body */}
      {!currentProject ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <EmptyState
            title="Open a Project Folder to Start Coding"
            description="Upload any local folder directly (nested directories preserved), upload a ZIP archive, create an empty project, or load the CODELENS Demo Repository."
            action={
              <div className="flex flex-wrap justify-center gap-2.5">
                <button
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Open Local Folder
                </button>
                <button
                  onClick={async () => {
                    const demo = await api.loadDemoProject();
                    await refreshProjects(demo.id);
                    await loadWorkspaceData(demo.id);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs font-medium text-[#42C6D9]"
                >
                  <Play className="w-3.5 h-3.5" />
                  Load Demo Repository
                </button>
              </div>
            }
          />
        </div>
      ) : (
        <div className="flex-1 flex min-h-0">
          {/* Activity Bar */}
          <div className="w-10 bg-[#101827] border-r border-[#27354B] flex flex-col items-center py-2 gap-2 shrink-0">
            <button
              onClick={() => setSidebarTab("explorer")}
              title="Explorer"
              className={`p-2 rounded ${
                sidebarTab === "explorer"
                  ? "bg-[#1B2940] text-[#8B7CFF] border-l-2 border-[#8B7CFF]"
                  : "text-[#9BA9BF] hover:text-[#F4F6FC]"
              }`}
            >
              <Files className="w-4 h-4" />
            </button>
            <button
              onClick={() => setSidebarTab("search")}
              title="Search in Workspace"
              className={`p-2 rounded ${
                sidebarTab === "search"
                  ? "bg-[#1B2940] text-[#42C6D9] border-l-2 border-[#42C6D9]"
                  : "text-[#9BA9BF] hover:text-[#F4F6FC]"
              }`}
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              onClick={() => setBottomOpen((o) => !o)}
              title="Toggle Bottom Panel (Problems / Output / Terminal)"
              className={`mt-auto p-2 rounded ${
                bottomOpen ? "text-[#39C98A]" : "text-[#9BA9BF] hover:text-[#F4F6FC]"
              }`}
            >
              <TerminalIcon className="w-4 h-4" />
            </button>
          </div>

          {/* Left Explorer / Search Sidebar */}
          <div className="w-64 bg-[#101827] border-r border-[#27354B] flex flex-col shrink-0 min-h-0">
            {sidebarTab === "explorer" ? (
              <>
                <div className="h-9 px-3 flex items-center justify-between border-b border-[#27354B]">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA9BF]">
                    Explorer
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        openPrompt({
                          mode: "new_file",
                          title: "New File",
                          placeholder: "e.g., services/utils.py",
                          initialValue: "",
                        })
                      }
                      title="New File"
                      className="p-1 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#F4F6FC]"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() =>
                        openPrompt({
                          mode: "new_folder",
                          title: "New Folder",
                          placeholder: "e.g., services/helpers",
                          initialValue: "",
                        })
                      }
                      title="New Folder"
                      className="p-1 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#F4F6FC]"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => syncFromDiskAndRefresh({ silent: false })}
                      title="Sync & Refresh Explorer"
                      className="p-1 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#F4F6FC]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {(syncError || syncWarnings.length > 0) && (
                  <div className="mx-1.5 mt-1.5 px-2 py-1.5 rounded bg-[#FF647C]/10 border border-[#FF647C]/40 text-[10px] text-[#F4F6FC] space-y-0.5">
                    {syncError && <div className="text-[#FF647C] font-medium">{syncError}</div>}
                    {syncWarnings.map((w, i) => (
                      <div key={i} className="text-[#F5B94C]">{w}</div>
                    ))}
                  </div>
                )}
                <div
                  className="flex-1 overflow-y-auto p-1.5 space-y-0.5"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, path: "", type: "dir" });
                  }}
                >
                  {tree.length === 0 ? (
                    <div className="p-3 text-xs text-[#9BA9BF] space-y-2">
                      <p>Empty project workspace.</p>
                      <button
                        onClick={() =>
                          openPrompt({
                            mode: "new_file",
                            title: "Create First File",
                            placeholder: "main.py",
                            initialValue: "main.py",
                          })
                        }
                        className="px-2.5 py-1 rounded bg-[#1B2940] border border-[#27354B] text-[11px] text-[#42C6D9]"
                      >
                        + New File
                      </button>
                    </div>
                  ) : (
                    renderTreeNodes(tree)
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="h-9 px-3 flex items-center border-b border-[#27354B]">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA9BF]">
                    Search Files
                  </span>
                </div>
                <form onSubmit={handleSearch} className="p-2 border-b border-[#27354B] flex gap-1.5">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filename or code..."
                    className="flex-1 bg-[#151F32] border border-[#27354B] rounded px-2 py-1 text-xs text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
                  />
                  <button
                    type="submit"
                    className="px-2 py-1 rounded bg-[#8B7CFF] text-xs text-white"
                  >
                    Go
                  </button>
                </form>
                <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
                  {searching && <div className="text-xs text-[#9BA9BF] p-2">Searching...</div>}
                  {!searching && searchResults.length === 0 && searchQuery && (
                    <div className="text-xs text-[#9BA9BF] p-2">No matches found.</div>
                  )}
                  {searchResults.map((res) => (
                    <div key={res.relative_path} className="rounded bg-[#151F32] border border-[#27354B] p-1.5">
                      <button
                        onClick={() => openFileInTab(currentProject.id, res.relative_path)}
                        className="w-full flex items-center gap-1.5 text-left text-xs font-mono text-[#F4F6FC] hover:text-[#42C6D9] truncate"
                      >
                        <FileExtensionIcon filename={res.filename} />
                        <span className="truncate">{res.relative_path}</span>
                      </button>
                      {res.matches.map((m, idx) => (
                        <button
                          key={idx}
                          onClick={() =>
                            openFileInTab(currentProject.id, res.relative_path, m.line_number)
                          }
                          className="w-full text-left mt-1 px-1.5 py-0.5 rounded bg-[#0B1020] hover:bg-[#1B2940] text-[10px] font-mono text-[#9BA9BF] truncate"
                        >
                          L{m.line_number}: {m.preview}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Center Editor + Bottom Panel */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {/* Open File Tabs */}
            <div className="h-9 bg-[#101827] border-b border-[#27354B] flex items-center justify-between px-1 shrink-0">
              <div className="flex items-center overflow-x-auto flex-1">
                {tabs.map((tab) => {
                  const isActive = tab.path === activeTabPath;
                  const isDirty = tab.content !== tab.savedContent;
                  return (
                    <div
                      key={tab.path}
                      onClick={() => {
                        setActiveTabPath(tab.path);
                        setHighlightLine(null);
                      }}
                      title={tab.path}
                      className={`group flex items-center gap-1.5 h-9 px-3 border-r border-[#27354B] cursor-pointer text-xs shrink-0 ${
                        isActive
                          ? "bg-[#0B1020] text-[#F4F6FC] border-t-2 border-t-[#8B7CFF]"
                          : "bg-[#101827] text-[#9BA9BF] hover:bg-[#151F32]"
                      }`}
                    >
                      <FileExtensionIcon filename={tab.filename} />
                      <span className="font-mono text-[11px]">{tab.filename}</span>
                      {isDirty && <span className="w-2 h-2 rounded-full bg-[#F5B94C]" />}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(tab.path);
                        }}
                        className="p-0.5 rounded hover:bg-[#27354B] text-[#9BA9BF] hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {activeTab && (
                <div className="flex items-center gap-1 px-2 shrink-0">
                  <button
                    onClick={() => editorInstanceRef.current?.getAction("actions.find")?.run()}
                    title="Find & Replace (Ctrl+F)"
                    className="px-2 py-1 rounded hover:bg-[#1B2940] text-[11px] text-[#9BA9BF] hover:text-[#F4F6FC]"
                  >
                    Find
                  </button>
                  <button
                    onClick={() => editorInstanceRef.current?.getAction("editor.action.gotoLine")?.run()}
                    title="Go to Line (Ctrl+G)"
                    className="px-2 py-1 rounded hover:bg-[#1B2940] text-[11px] text-[#9BA9BF] hover:text-[#F4F6FC]"
                  >
                    GoTo
                  </button>
                  <button
                    onClick={() => setShowMinimap((m) => !m)}
                    title="Toggle Minimap"
                    className={`p-1 rounded hover:bg-[#1B2940] ${
                      showMinimap ? "text-[#42C6D9]" : "text-[#9BA9BF]"
                    }`}
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                  </button>
                  {activeTab.workingCopyModified && (
                    <button
                      onClick={async () => {
                        const restored = await api.restoreFileContent(currentProject.id, activeTab.path);
                        setTabs((prev) =>
                          prev.map((t) =>
                            t.path === activeTab.path
                              ? {
                                  ...t,
                                  savedContent: restored.content,
                                  content: restored.content,
                                  workingCopyModified: false,
                                }
                              : t
                          )
                        );
                        notify("info", `Restored ${activeTab.filename} from original upload.`);
                      }}
                      title="Restore original uploaded file"
                      className="p-1 rounded hover:bg-[#1B2940] text-[#F5B94C]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => saveTab(activeTab.path)}
                    title="Save (Ctrl+S)"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#39C98A]/15 hover:bg-[#39C98A]/25 border border-[#39C98A]/40 text-[11px] text-[#39C98A]"
                  >
                    <Save className="w-3 h-3" />
                    Save
                  </button>
                </div>
              )}
            </div>

            {/* Editor Surface */}
            {!bottomMaximized && (
              <div className="flex-1 min-h-0 relative">
                {activeTab ? (
                  <CodeViewer
                    path={activeTab.path}
                    code={activeTab.content}
                    language={activeTab.language}
                    highlightLine={highlightLine}
                    readOnly={false}
                    showMinimap={showMinimap}
                    height="100%"
                    onEditorReady={(ed) => {
                      editorInstanceRef.current = ed;
                    }}
                    onCursorChange={setCursorPos}
                    onSave={() => saveTab(activeTab.path)}
                    onChange={(val) => {
                      setTabs((prev) =>
                        prev.map((t) => (t.path === activeTab.path ? { ...t, content: val } : t))
                      );
                    }}
                  />
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center p-6 bg-[#0B1020]">
                    <p className="text-sm font-medium text-[#F4F6FC]">CODELENS Code Workspace</p>
                    <p className="text-xs text-[#9BA9BF] mt-1 max-w-md">
                      Select any file from the Explorer, right-click to create/rename/delete files and folders, or press Ctrl+S to save edits.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Bottom Panel: Problems, Output, Integrated PTY Terminal */}
            {bottomOpen && (
              <div
                style={bottomMaximized ? undefined : { height: `${bottomHeight}px` }}
                className={`${
                  bottomMaximized ? "flex-1" : "shrink-0"
                } bg-[#101827] border-t border-[#27354B] flex flex-col min-h-0`}
              >
                {!bottomMaximized && (
                  <div
                    onMouseDown={startResizeBottom}
                    className="h-1 cursor-row-resize hover:bg-[#8B7CFF]/60 transition-colors"
                    title="Drag to resize bottom panel"
                  />
                )}
                <div className="h-8 px-3 border-b border-[#27354B] flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      onClick={() => setBottomTab("problems")}
                      className={`h-8 border-b-2 px-1 flex items-center gap-1.5 ${
                        bottomTab === "problems"
                          ? "border-[#8B7CFF] text-[#F4F6FC]"
                          : "border-transparent text-[#9BA9BF]"
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-[#F5B94C]" />
                      Problems ({diagnostics.length})
                    </button>
                    <button
                      onClick={() => setBottomTab("output")}
                      className={`h-8 border-b-2 px-1 ${
                        bottomTab === "output"
                          ? "border-[#8B7CFF] text-[#F4F6FC]"
                          : "border-transparent text-[#9BA9BF]"
                      }`}
                    >
                      Output
                    </button>
                    <button
                      onClick={() => setBottomTab("terminal")}
                      className={`h-8 border-b-2 px-1 flex items-center gap-1.5 ${
                        bottomTab === "terminal"
                          ? "border-[#8B7CFF] text-[#F4F6FC]"
                          : "border-transparent text-[#9BA9BF]"
                      }`}
                    >
                      <TerminalIcon className="w-3.5 h-3.5 text-[#39C98A]" />
                      Terminal
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-[#9BA9BF]">
                    <span className={bridgeOnline ? "text-[#39C98A]" : "text-[#F5B94C]"}>
                      {bridgeOnline ? "PTY connected" : "PTY offline/disabled"}
                    </span>
                    <button
                      onClick={() => {
                        setBottomMaximized(false);
                        setBottomOpen(false);
                      }}
                      className="p-1 rounded hover:bg-[#1B2940] text-[#9BA9BF]"
                      title="Close bottom panel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-hidden bg-[#0B1020]">
                  {bottomTab === "problems" && (
                    <div className="h-full overflow-y-auto p-2.5 font-mono text-xs space-y-1">
                      {diagnostics.length === 0 ? (
                        <div className="text-[#39C98A]">No static problems detected in current analysis.</div>
                      ) : (
                        diagnostics.map((d) => (
                          <button
                            key={d.id}
                            onClick={() => openFileInTab(currentProject.id, d.file_path, d.line_number)}
                            className="w-full text-left flex items-center justify-between px-2 py-1 rounded hover:bg-[#151F32]"
                          >
                            <span className="truncate">
                              <span
                                className={`mr-2 uppercase text-[10px] ${
                                  d.severity === "error"
                                    ? "text-[#FF647C]"
                                    : d.severity === "warning"
                                    ? "text-[#F5B94C]"
                                    : "text-[#42C6D9]"
                                }`}
                              >
                                [{d.severity}]
                              </span>
                              <span className="text-[#F4F6FC]">{d.message}</span>
                            </span>
                            <span className="text-[#9BA9BF] ml-3 shrink-0">
                              {d.file_path}:{d.line_number}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}

                  {bottomTab === "output" && (
                    <div className="h-full overflow-y-auto p-2.5 font-mono text-xs space-y-1 text-[#9BA9BF]">
                      {outputLogs.map((l, i) => (
                        <div key={i}>{l}</div>
                      ))}
                    </div>
                  )}

                  {bottomTab === "terminal" && (
                    <IntegratedTerminalPanel
                      maximized={bottomMaximized}
                      onToggleMaximize={() => setBottomMaximized((m) => !m)}
                      onFilesMayHaveChanged={() => syncFromDiskAndRefresh({ silent: false })}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VS Code Status Bar */}
      <div className="h-6 bg-[#151F32] border-t border-[#27354B] px-3 flex items-center justify-between text-[11px] font-mono text-[#9BA9BF] shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-[#42C6D9]">
            {systemStatus ? `Sandbox: ${systemStatus.sandbox.active_mode}` : "CODELENS"}
          </span>
          {currentProject && (
            <span>
              Analysis: {analyzing ? "running..." : currentProject.latest_analysis_status}
            </span>
          )}
          <button
            onClick={() => {
              setBottomOpen(true);
              setBottomTab("problems");
            }}
            className="hover:text-[#F4F6FC]"
          >
            Problems: {diagnostics.length}
          </button>
        </div>
        <div className="flex items-center gap-4">
          {activeTab ? (
            <>
              <span>
                Ln {cursorPos.lineNumber}, Col {cursorPos.column}
              </span>
              <span className="uppercase">{activeTab.language}</span>
              <span
                className={
                  activeTab.content !== activeTab.savedContent ? "text-[#F5B94C]" : "text-[#39C98A]"
                }
              >
                {activeTab.content !== activeTab.savedContent ? "Unsaved" : "Saved"}
              </span>
            </>
          ) : (
            <span>No file active</span>
          )}
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          className="fixed z-50 w-48 bg-[#151F32] border border-[#27354B] rounded-md shadow-2xl py-1 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              const baseDir =
                contextMenu.type === "dir"
                  ? contextMenu.path
                  : contextMenu.path.includes("/")
                  ? contextMenu.path.slice(0, contextMenu.path.lastIndexOf("/"))
                  : "";
              setContextMenu(null);
              openPrompt({
                mode: "new_file",
                title: "New File",
                placeholder: "path/to/file.py",
                initialValue: baseDir ? `${baseDir}/` : "",
              });
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#1B2940] flex items-center gap-2 text-[#F4F6FC]"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-[#42C6D9]" />
            New File
          </button>
          <button
            onClick={() => {
              const baseDir =
                contextMenu.type === "dir"
                  ? contextMenu.path
                  : contextMenu.path.includes("/")
                  ? contextMenu.path.slice(0, contextMenu.path.lastIndexOf("/"))
                  : "";
              setContextMenu(null);
              openPrompt({
                mode: "new_folder",
                title: "New Folder",
                placeholder: "path/to/folder",
                initialValue: baseDir ? `${baseDir}/` : "",
              });
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#1B2940] flex items-center gap-2 text-[#F4F6FC]"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#42C6D9]" />
            New Folder
          </button>
          {contextMenu.path && (
            <>
              {contextMenu.type === "file" && (
                <button
                  onClick={() => {
                    const p = contextMenu.path;
                    setContextMenu(null);
                    handleDuplicate(p);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-[#1B2940] flex items-center gap-2 text-[#F4F6FC]"
                >
                  <Copy className="w-3.5 h-3.5 text-[#8B7CFF]" />
                  Duplicate File
                </button>
              )}
              <button
                onClick={() => {
                  const p = contextMenu.path;
                  setContextMenu(null);
                  openPrompt({
                    mode: "rename",
                    title: "Rename / Move",
                    placeholder: p,
                    initialValue: p,
                    targetPath: p,
                  });
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#1B2940] flex items-center gap-2 text-[#F4F6FC]"
              >
                <Wrench className="w-3.5 h-3.5 text-[#F5B94C]" />
                Rename
              </button>
              <button
                onClick={() => {
                  const p = contextMenu.path;
                  setContextMenu(null);
                  navigator.clipboard?.writeText(p);
                  notify("info", `Copied path: ${p}`);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#1B2940] flex items-center gap-2 text-[#F4F6FC]"
              >
                <Copy className="w-3.5 h-3.5 text-[#9BA9BF]" />
                Copy Path
              </button>
              <button
                onClick={() => {
                  const p = contextMenu.path;
                  setContextMenu(null);
                  setSidebarTab("explorer");
                  expandParentsOf(p);
                  setRevealedPath(p);
                  setTimeout(() => setRevealedPath(null), 2000);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#1B2940] flex items-center gap-2 text-[#F4F6FC]"
              >
                <Eye className="w-3.5 h-3.5 text-[#39C98A]" />
                Reveal in Explorer
              </button>
              <div className="my-1 border-t border-[#27354B]" />
              <button
                onClick={() => {
                  const target = { path: contextMenu.path, type: contextMenu.type };
                  setContextMenu(null);
                  setConfirmDelete(target);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#FF647C]/20 flex items-center gap-2 text-[#FF647C]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            </>
          )}
        </div>
      )}

      {/* Input Prompt Modal (New File / Folder / Rename / New Project) */}
      {promptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handlePromptSubmit}
            className="w-full max-w-md bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3"
          >
            <div className="text-sm font-semibold text-[#F4F6FC]">{promptModal.title}</div>
            <input
              type="text"
              autoFocus
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder={promptModal.placeholder}
              className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-2 text-xs font-mono text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="px-3 py-1.5 rounded bg-[#1B2940] border border-[#27354B] text-xs text-[#F4F6FC]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-[#8B7CFF] text-xs font-medium text-white"
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={`Delete ${confirmDelete?.type === "dir" ? "Folder" : "File"}`}
        message={`Delete '${confirmDelete?.path}' from the project's working copy?`}
        confirmLabel="Delete"
        danger
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setConfirmDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmCloseTab)}
        title="Unsaved Changes"
        message={`'${confirmCloseTab}' has unsaved edits. Close without saving?`}
        confirmLabel="Discard & Close"
        danger
        onConfirm={() => confirmCloseTab && closeTab(confirmCloseTab, true)}
        onCancel={() => setConfirmCloseTab(null)}
      />
    </div>
  );
}
