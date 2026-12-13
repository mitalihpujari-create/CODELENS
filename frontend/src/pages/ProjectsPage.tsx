import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "../api/client";
import { CodeViewer } from "../components/CodeViewer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { FileContent, FileTreeNode, Project } from "../types";

function TreeItem({
  node,
  selectedPath,
  onSelect,
  depth = 0,
}: {
  node: FileTreeNode;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  depth?: number;
}) {
  const [open, setOpen] = useState(depth < 2);

  if (node.type === "dir") {
    return (
      <div>
        <button
          onClick={() => setOpen((o) => !o)}
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
          className="w-full flex items-center gap-1.5 py-1 pr-2 text-xs text-[#9BA9BF] hover:text-[#F4F6FC] hover:bg-[#1B2940] rounded"
        >
          {open ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
          {open ? <FolderOpen className="w-3.5 h-3.5 text-[#42C6D9] shrink-0" /> : <Folder className="w-3.5 h-3.5 text-[#42C6D9] shrink-0" />}
          <span className="truncate">{node.name}</span>
        </button>
        {open &&
          node.children?.map((child) => (
            <TreeItem
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
      </div>
    );
  }

  const active = selectedPath === node.path;
  return (
    <button
      onClick={() => onSelect(node.path)}
      style={{ paddingLeft: `${depth * 12 + 24}px` }}
      className={`w-full flex items-center justify-between py-1 pr-2 text-xs rounded ${
        active
          ? "bg-[#8B7CFF]/20 text-[#F4F6FC] border border-[#8B7CFF]/40"
          : "text-[#9BA9BF] hover:text-[#F4F6FC] hover:bg-[#1B2940]"
      }`}
    >
      <span className="flex items-center gap-1.5 truncate">
        <FileCode2 className="w-3.5 h-3.5 text-[#8B7CFF] shrink-0" />
        <span className="truncate font-mono text-[11px]">{node.name}</span>
      </span>
      <span className="text-[10px] font-mono text-[#9BA9BF]/70 ml-1 shrink-0">
        {node.line_count}L
      </span>
    </button>
  );
}

export function ProjectsPage() {
  const {
    projects,
    currentProject,
    currentProjectId,
    setCurrentProjectId,
    refreshProjects,
    triggerAnalysis,
    analyzing,
    notify,
    jumpTarget,
    setJumpTarget,
  } = useProject();

  const navigate = useNavigate();
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [folderFiles, setFolderFiles] = useState<FileList | null>(null);
  const [creating, setCreating] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);

  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileData, setFileData] = useState<FileContent | null>(null);
  const [editorText, setEditorText] = useState("");
  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);

  const loadFiles = async (pid: number) => {
    try {
      const res = await api.listProjectFiles(pid);
      setTree(res.tree);
      if (jumpTarget) {
        await openFile(pid, jumpTarget.filePath, jumpTarget.line ?? null);
        setJumpTarget(null);
      } else if (res.files.length > 0) {
        const defaultFile = res.files.find((f) => f.relative_path === "app.py") || res.files[0];
        await openFile(pid, defaultFile.relative_path, null);
      } else {
        setSelectedFile(null);
        setFileData(null);
      }
    } catch (err: any) {
      setError(err.message || "Failed to load file tree");
    }
  };

  const openFile = async (pid: number, path: string, line: number | null = null) => {
    setSelectedFile(path);
    setHighlightLine(line);
    try {
      const content = await api.getFileContent(pid, path);
      setFileData(content);
      setEditorText(content.content);
    } catch (err: any) {
      notify("error", err.message || "Failed to read file");
    }
  };

  useEffect(() => {
    if (currentProjectId) {
      loadFiles(currentProjectId);
    } else {
      setTree([]);
      setFileData(null);
      setSelectedFile(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId]);

  const handleCreateAndUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      notify("error", "Project name is required.");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const proj = await api.createProject(newName.trim(), newDesc.trim());
      if (folderFiles && folderFiles.length > 0) {
        await api.uploadProjectFolder(proj.id, folderFiles);
        notify("success", `Project '${proj.name}' created from folder and analyzed.`);
      } else if (zipFile) {
        await api.uploadProjectZip(proj.id, zipFile);
        notify("success", `Project '${proj.name}' created, uploaded, and analyzed.`);
      } else {
        notify("info", `Empty project '${proj.name}' created. Open it in Code Workspace to add files.`);
      }
      setNewName("");
      setNewDesc("");
      setZipFile(null);
      setFolderFiles(null);
      await refreshProjects(proj.id);
    } catch (err: any) {
      setError(err.message || "Project creation failed");
      notify("error", err.message || "Project creation failed");
    } finally {
      setCreating(false);
    }
  };

  const handleUploadToCurrent = async (file: File) => {
    if (!currentProjectId) return;
    setCreating(true);
    try {
      await api.uploadProjectZip(currentProjectId, file);
      await refreshProjects(currentProjectId);
      await loadFiles(currentProjectId);
      notify("success", "ZIP archive uploaded and analyzed.");
    } catch (err: any) {
      notify("error", err.message || "ZIP upload failed");
    } finally {
      setCreating(false);
    }
  };

  const handleLoadDemo = async () => {
    setLoadingDemo(true);
    try {
      const proj = await api.loadDemoProject();
      await refreshProjects(proj.id);
      notify("success", "CODELENS Demo Repository loaded and analyzed.");
    } catch (err: any) {
      notify("error", err.message || "Failed to load demo");
    } finally {
      setLoadingDemo(false);
    }
  };

  const handleSaveWorkingFile = async () => {
    if (!currentProjectId || !selectedFile) return;
    setSavingFile(true);
    try {
      const updated = await api.updateFileContent(currentProjectId, selectedFile, editorText);
      setFileData(updated);
      await api.runAnalysis(currentProjectId);
      await refreshProjects(currentProjectId);
      notify("success", `Saved working copy of ${selectedFile} and refreshed analysis.`);
    } catch (err: any) {
      notify("error", err.message || "Save failed");
    } finally {
      setSavingFile(false);
    }
  };

  const handleRestoreOriginal = async () => {
    if (!currentProjectId || !selectedFile) return;
    try {
      const restored = await api.restoreFileContent(currentProjectId, selectedFile);
      setFileData(restored);
      setEditorText(restored.content);
      await api.runAnalysis(currentProjectId);
      await refreshProjects(currentProjectId);
      notify("info", `Restored ${selectedFile} from original uploaded archive.`);
    } catch (err: any) {
      notify("error", err.message || "Restore failed");
    }
  };

  const handleDeleteProject = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteProject(deleteTarget.id);
      notify("info", `Deleted project '${deleteTarget.name}'.`);
      setDeleteTarget(null);
      await refreshProjects();
    } catch (err: any) {
      notify("error", err.message || "Delete failed");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FC]">Projects & Repository Explorer</h1>
          <p className="text-xs text-[#9BA9BF]">
            Upload Python or Java ZIP repositories, manage projects, and inspect or edit working copies.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {currentProject && (
            <button
              onClick={() => navigate("/workspace")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white"
            >
              <Code2 className="w-3.5 h-3.5" />
              Open in Code Workspace
            </button>
          )}
          <button
            onClick={handleLoadDemo}
            disabled={loadingDemo}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#42C6D9]/15 hover:bg-[#42C6D9]/25 border border-[#42C6D9]/40 text-xs font-medium text-[#42C6D9] disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {loadingDemo ? "Importing Demo..." : "Load CODELENS Demo Repository"}
          </button>
        </div>
      </div>

      {error && <ErrorState message={error} />}

      {/* Create & Upload + Project List */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <form
          onSubmit={handleCreateAndUpload}
          className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3"
        >
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
            New Project (Folder, ZIP, or Empty)
          </h2>
          <div>
            <label className="block text-[11px] text-[#9BA9BF] mb-1">Project Name</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g., Payment Engine"
              className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#9BA9BF] mb-1">Description</label>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Short repository summary"
              className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#9BA9BF] mb-1">
              Upload Project Folder (Recommended)
            </label>
            <input
              type="file"
              // @ts-expect-error webkitdirectory directory picker
              webkitdirectory=""
              directory=""
              multiple
              onChange={(e) => {
                setFolderFiles(e.target.files);
                if (e.target.files?.length) setZipFile(null);
              }}
              className="w-full text-xs text-[#9BA9BF] file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-[#27354B] file:bg-[#1B2940] file:text-[#42C6D9] file:text-xs hover:file:bg-[#233552]"
            />
            {folderFiles && folderFiles.length > 0 && (
              <div className="text-[11px] font-mono text-[#39C98A] mt-1">
                {folderFiles.length} file(s) selected from folder
              </div>
            )}
          </div>
          <div>
            <label className="block text-[11px] text-[#9BA9BF] mb-1">
              Or Upload Source Archive (.zip)
            </label>
            <input
              type="file"
              accept=".zip"
              onChange={(e) => {
                setZipFile(e.target.files?.[0] ?? null);
                if (e.target.files?.[0]) setFolderFiles(null);
              }}
              className="w-full text-xs text-[#9BA9BF] file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-[#27354B] file:bg-[#1B2940] file:text-[#F4F6FC] file:text-xs hover:file:bg-[#233552]"
            />
          </div>
          <button
            type="submit"
            disabled={creating}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {creating ? "Uploading & Analyzing..." : "Create & Analyze Project"}
          </button>
        </form>

        <div className="lg:col-span-2 bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
            Available Projects ({projects.length})
          </h2>
          {projects.length === 0 ? (
            <EmptyState
              title="No Projects Yet"
              description="Create a project on the left or click 'Load CODELENS Demo Repository' above."
            />
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {projects.map((p) => {
                const selected = p.id === currentProjectId;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded border text-xs ${
                      selected
                        ? "bg-[#8B7CFF]/10 border-[#8B7CFF]/50"
                        : "bg-[#101827] border-[#27354B]"
                    }`}
                  >
                    <button
                      onClick={() => setCurrentProjectId(p.id)}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="font-medium text-[#F4F6FC] truncate">{p.name}</div>
                      <div className="text-[11px] text-[#9BA9BF] mt-0.5 font-mono">
                        {p.primary_language} · {p.file_count} files · status: {p.latest_analysis_status}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="cursor-pointer px-2 py-1 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-[11px] text-[#F4F6FC]">
                        Re-upload ZIP
                        <input
                          type="file"
                          accept=".zip"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setCurrentProjectId(p.id);
                              handleUploadToCurrent(f);
                            }
                          }}
                        />
                      </label>
                      <button
                        onClick={() => {
                          setCurrentProjectId(p.id);
                          triggerAnalysis();
                        }}
                        disabled={analyzing}
                        className="p-1.5 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-[#42C6D9]"
                        title="Re-run analysis"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? "animate-spin" : ""}`} />
                      </button>
                      <button
                        onClick={() => setDeleteTarget(p)}
                        className="p-1.5 rounded bg-[#1B2940] hover:bg-[#FF647C]/20 border border-[#27354B] text-[#FF647C]"
                        title="Delete project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* File Explorer + Source Viewer */}
      {currentProject && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 bg-[#151F32] border border-[#27354B] rounded-md p-3 flex flex-col h-[520px]">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2 px-1">
              Repository Explorer
            </div>
            <div className="flex-1 overflow-y-auto space-y-0.5">
              {tree.length === 0 ? (
                <p className="text-xs text-[#9BA9BF] p-2">No files indexed for this project.</p>
              ) : (
                tree.map((node) => (
                  <TreeItem
                    key={node.path}
                    node={node}
                    selectedPath={selectedFile}
                    onSelect={(path) => openFile(currentProject.id, path, null)}
                  />
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-8 bg-[#151F32] border border-[#27354B] rounded-md p-3 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-mono text-[#F4F6FC] truncate">
                  {fileData?.relative_path || "Select a file from explorer"}
                </span>
                {fileData?.working_copy_modified && (
                  <span className="px-2 py-0.5 rounded bg-[#F5B94C]/15 border border-[#F5B94C]/40 text-[10px] font-mono text-[#F5B94C]">
                    working copy modified
                  </span>
                )}
              </div>
              {fileData && (
                <div className="flex items-center gap-2">
                  {fileData.working_copy_modified && (
                    <button
                      onClick={handleRestoreOriginal}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs text-[#F4F6FC]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore Original
                    </button>
                  )}
                  <button
                    onClick={handleSaveWorkingFile}
                    disabled={savingFile}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#39C98A]/15 hover:bg-[#39C98A]/25 border border-[#39C98A]/40 text-xs text-[#39C98A]"
                  >
                    <Save className="w-3 h-3" />
                    {savingFile ? "Saving..." : "Save Working Copy"}
                  </button>
                </div>
              )}
            </div>

            {fileData ? (
              <CodeViewer
                code={editorText}
                language={fileData.language}
                highlightLine={highlightLine}
                readOnly={false}
                onChange={setEditorText}
                height="455px"
              />
            ) : (
              <EmptyState
                title="No File Selected"
                description="Click any Python, Java, or config file in the repository tree to inspect or edit the working copy."
              />
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Project"
        message={`Are you sure you want to permanently delete '${deleteTarget?.name}' and all its analysis history, snapshots, and extracted files?`}
        confirmLabel="Delete Project"
        danger
        onConfirm={handleDeleteProject}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
