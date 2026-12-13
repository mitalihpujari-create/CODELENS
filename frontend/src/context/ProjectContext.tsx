import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../api/client";
import type { Project, SystemStatus } from "../types";

export interface NotificationItem {
  id: string;
  type: "success" | "error" | "info";
  message: string;
}

interface JumpTarget {
  filePath: string;
  line?: number;
}

interface ProjectContextValue {
  projects: Project[];
  currentProject: Project | null;
  currentProjectId: number | null;
  setCurrentProjectId: (id: number | null) => void;
  refreshProjects: (selectId?: number) => Promise<void>;
  triggerAnalysis: () => Promise<void>;
  analyzing: boolean;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  systemStatus: SystemStatus | null;
  notifications: NotificationItem[];
  notify: (type: NotificationItem["type"], message: string) => void;
  dismissNotification: (id: string) => void;
  jumpTarget: JumpTarget | null;
  setJumpTarget: (t: JumpTarget | null) => void;
}

const ProjectContext = createContext<ProjectContextValue | undefined>(undefined);

export function ProjectProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentProjectId, setCurrentProjectIdState] = useState<number | null>(() => {
    const saved = localStorage.getItem("codelens_current_project_id");
    return saved ? Number(saved) : null;
  });
  const [analyzing, setAnalyzing] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);

  const notify = useCallback((type: NotificationItem["type"], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setNotifications((prev) => [...prev.slice(-4), { id, type, message }]);
    setTimeout(() => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    }, 4500);
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const setCurrentProjectId = useCallback((id: number | null) => {
    setCurrentProjectIdState(id);
    if (id !== null) {
      localStorage.setItem("codelens_current_project_id", String(id));
    } else {
      localStorage.removeItem("codelens_current_project_id");
    }
  }, []);

  const refreshProjects = useCallback(
    async (selectId?: number) => {
      try {
        const list = await api.listProjects();
        setProjects(list);
        if (selectId !== undefined) {
          setCurrentProjectId(selectId);
        } else if (list.length > 0) {
          const exists = list.some((p) => p.id === currentProjectId);
          if (!exists) {
            setCurrentProjectId(list[0].id);
          }
        } else {
          setCurrentProjectId(null);
        }
      } catch (err: any) {
        notify("error", err.message || "Failed to load projects");
      }
    },
    [currentProjectId, notify, setCurrentProjectId]
  );

  useEffect(() => {
    refreshProjects();
    api.getSystemStatus().then(setSystemStatus).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerAnalysis = useCallback(async () => {
    if (!currentProjectId) return;
    setAnalyzing(true);
    try {
      await api.runAnalysis(currentProjectId);
      await refreshProjects(currentProjectId);
      notify("success", "Repository static analysis completed.");
    } catch (err: any) {
      notify("error", err.message || "Analysis failed");
    } finally {
      setAnalyzing(false);
    }
  }, [currentProjectId, notify, refreshProjects]);

  const currentProject = projects.find((p) => p.id === currentProjectId) || null;

  return (
    <ProjectContext.Provider
      value={{
        projects,
        currentProject,
        currentProjectId,
        setCurrentProjectId,
        refreshProjects,
        triggerAnalysis,
        analyzing,
        globalSearch,
        setGlobalSearch,
        systemStatus,
        notifications,
        notify,
        dismissNotification,
        jumpTarget,
        setJumpTarget,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function useProject() {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error("useProject must be used inside ProjectProvider");
  return ctx;
}
