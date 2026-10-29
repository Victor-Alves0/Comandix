import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { AdminOnly, AppLayout } from "./components/AppLayout";
import { ToastProvider } from "./components/ui";
import "./index.css";
import { AuthProvider } from "./lib/auth";
import { Login } from "./pages/Login";
import { Menu } from "./pages/Menu";
import { Settings } from "./pages/Settings";
import { TableOrder } from "./pages/TableOrder";
import { Tables } from "./pages/Tables";
import { Team } from "./pages/Team";

const router = createBrowserRouter([
  { path: "/login", element: <Login /> },
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <Tables /> },
      { path: "mesa/:number", element: <TableOrder /> },
      { path: "cardapio", element: <Menu /> },
      { path: "equipe", element: <AdminOnly><Team /></AdminOnly> },
      { path: "salao", element: <AdminOnly><Settings /></AdminOnly> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  </StrictMode>,
);
