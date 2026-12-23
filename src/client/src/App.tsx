// Screens are routes, so Android's back gesture walks back through them.
// Hash routes: the packaged app serves files, so /#/notes always loads index.html.

import { createHashRouter, Navigate, RouterProvider, useLocation } from "react-router";
import type { ReactNode } from "react";
import { loadSettings } from "./api/settings";
import { useStatus } from "./sync/status";
import {
  HomeScreen,
  ToolsScreen,
} from "./screens/Placeholders";
import { ClientScreen, ClientsScreen } from "./screens/ClientsScreen";
import { MoneyScreen } from "./screens/MoneyScreen";
import { ProjectsScreen } from "./screens/ProjectsScreen";
import { ProjectScreen } from "./screens/ProjectScreen";
import { AiScreen } from "./screens/AiScreen";
import { AllBoardsScreen } from "./screens/AllBoardsScreen";
import { NotesScreen } from "./screens/NotesScreen";
import { CalendarScreen } from "./screens/CalendarScreen";
import { ArchiveScreen } from "./screens/ArchiveScreen";
import { FavoritesScreen } from "./screens/FavoritesScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import "./App.css";

/** Until the settings are saved, or when the server rejects the token: the settings screen. */
function Connected({ children }: { children: ReactNode }) {
  const { tokenRejected } = useStatus();
  if (!loadSettings() || tokenRejected) return <Navigate to="/settings" replace />;
  return children;
}

const connected = (screen: ReactNode) => <Connected>{screen}</Connected>;

/** The old Archive address (a tool until 2026-12-23): the Archive section, keeping its filter. */
function ToArchive() {
  const { search } = useLocation();
  return <Navigate to={`/archive${search}`} replace />;
}

const router = createHashRouter([
  { path: "/", element: <Navigate to="/home" replace /> },
  { path: "/home", element: connected(<HomeScreen />) },
  { path: "/tools", element: connected(<ToolsScreen />) },
  { path: "/tools/favorites", element: connected(<FavoritesScreen />) },
  { path: "/tools/notes/:noteId?", element: connected(<NotesScreen />) },
  // The Voice notes tool became recordings inside notes (2026-11-22); old links land in Notes
  { path: "/tools/voice-notes", element: <Navigate to="/tools/notes" replace /> },
  { path: "/tools/calendar/:occurrence?", element: connected(<CalendarScreen />) },
  { path: "/archive", element: connected(<ArchiveScreen />) },
  { path: "/tools/archive", element: <ToArchive /> },
  { path: "/clients", element: connected(<ClientsScreen />) },
  { path: "/clients/:clientId", element: connected(<ClientScreen />) },
  { path: "/money/:view?/:id?", element: connected(<MoneyScreen />) },
  { path: "/projects", element: connected(<ProjectsScreen />) },
  // Before /projects/:projectId, so "boards" isn't read as a project id
  { path: "/projects/boards", element: connected(<AllBoardsScreen />) },
  { path: "/projects/:projectId", element: connected(<ProjectScreen />) },
  { path: "/ai", element: connected(<AiScreen />) },
  { path: "/settings", element: <SettingsScreen /> },
  { path: "*", element: <Navigate to="/home" replace /> },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
