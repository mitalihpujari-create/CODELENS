import React from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { ProjectProvider } from "./context/ProjectContext";
import { TerminalProvider } from "./context/TerminalContext";
import { AIAssistantPage } from "./pages/AIAssistantPage";
import { ArchitectureMapperPage } from "./pages/ArchitectureMapperPage";
import { BugJourneyPage } from "./pages/BugJourneyPage";
import { ChangeRipplePage } from "./pages/ChangeRipplePage";
import { CodeWorkspacePage } from "./pages/CodeWorkspacePage";
import { HealthRadarPage } from "./pages/HealthRadarPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PerformancePage } from "./pages/PerformancePage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SmartFixesPage } from "./pages/SmartFixesPage";
import { TimeMachinePage } from "./pages/TimeMachinePage";

export default function App() {
  return (
    <BrowserRouter>
      <ProjectProvider>
        <TerminalProvider>
          <Layout>
            <Routes>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/workspace" element={<CodeWorkspacePage />} />
              <Route path="/architecture" element={<ArchitectureMapperPage />} />
              <Route path="/debug" element={<BugJourneyPage />} />
              <Route path="/fixes" element={<SmartFixesPage />} />
              <Route path="/ripple" element={<ChangeRipplePage />} />
              <Route path="/performance" element={<PerformancePage />} />
              <Route path="/health" element={<HealthRadarPage />} />
              <Route path="/ai" element={<AIAssistantPage />} />
              <Route path="/timemachine" element={<TimeMachinePage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </Layout>
        </TerminalProvider>
      </ProjectProvider>
    </BrowserRouter>
  );
}
