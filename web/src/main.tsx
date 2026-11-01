import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { AppLayout, RequireRole } from "./components/AppLayout";
import { MenuProvider, ToastProvider } from "./components/ui";
import { Account } from "./pages/Account";
import { Home } from "./pages/Home";
import { ModuleHub } from "./pages/ModuleHub";
import { Cash } from "./pages/Cash";
import { CashHistory } from "./pages/CashHistory";
import "./index.css";
import { trackViewport } from "./lib/viewport";
import { AuthProvider } from "./lib/auth";
import { Bills } from "./pages/Bills";
import { Debug } from "./pages/Debug";
import { Goals } from "./pages/Goals";
import { CashGate } from "./components/CashGate";
import { HistoryHub, HistoryIndex } from "./pages/HistoryHub";
import { HistoryPage } from "./pages/HistoryPage";
import { Kitchen } from "./pages/Kitchen";
import { KitchenHistory } from "./pages/KitchenHistory";
import { Transfers } from "./pages/Transfers";
import { Login } from "./pages/Login";
import { Menu } from "./pages/Menu";
import { Printers } from "./pages/Printers";
import { Backups } from "./pages/Backups";
import { Sales } from "./pages/Sales";
import { Settings } from "./pages/Settings";
import { TableOrder } from "./pages/TableOrder";
import { Tables } from "./pages/Tables";
import { Team } from "./pages/Team";

const SALAO = ["admin", "caixa", "garcom"] as const;
const only = (roles: readonly ("admin" | "caixa" | "garcom" | "cozinha")[], el: React.ReactNode) => <RequireRole roles={[...roles]}>{el}</RequireRole>;

const router = createBrowserRouter([
  { path: "/login", element: <Login /> },
  {
    element: <AppLayout />,
    children: [
      // Mesas
      { index: true, element: only(["admin", "caixa"], <Home />) },
      { path: "mesas", element: only(SALAO, <CashGate><Tables /></CashGate>) },
      { path: "m/:key", element: <ModuleHub /> },
      { path: "configuracoes", element: <Account /> },
      { path: "mesa/:number", element: only(SALAO, <CashGate><TableOrder /></CashGate>) },
      { path: "pedidos", element: <Navigate to="/mesas" replace /> },
      { path: "contas", element: only(["admin", "caixa"], <CashGate><Bills /></CashGate>) },
      { path: "caixa", element: only(["admin", "caixa"], <Cash />) },
      // Gestão
      { path: "gestao/produtos", element: only(["admin"], <Menu />) },
      { path: "gestao/funcionarios", element: only(["admin"], <Team />) },
      { path: "gestao/impressoras", element: only(["admin"], <Printers />) },
      { path: "gestao/pagamentos", element: <Navigate to="/gestao/geral" replace /> },
      { path: "gestao/geral", element: only(["admin"], <Settings />) },
      { path: "gestao/debug", element: only(["admin"], <Debug />) },
      { path: "gestao/backups", element: only(["admin"], <Backups />) },
      // Relatórios
      { path: "relatorios/vendas", element: only(["admin"], <Sales />) },
      { path: "relatorios/metas", element: only(["admin"], <Goals />) },
      {
        path: "relatorios/historico",
        element: only(["admin", "caixa"], <HistoryHub />),
        children: [
          { index: true, element: <HistoryIndex /> },
          { path: "contas", element: only(["admin"], <HistoryPage />) },
          { path: "caixas", element: <CashHistory /> },
          { path: "transferencias", element: only(["admin"], <Transfers />) },
        ],
      },
      { path: "relatorios/transferencias", element: <Navigate to="/relatorios/historico/transferencias" replace /> },
      { path: "relatorios/caixas", element: <Navigate to="/relatorios/historico/caixas" replace /> },
      // Cozinha
      { path: "cozinha/pedidos", element: only(["admin", "cozinha", "garcom"], <CashGate><Kitchen key="pedidos" stage="pedidos" /></CashGate>) },
      { path: "cozinha/ordem", element: only(["admin", "cozinha", "garcom"], <CashGate><Kitchen key="ordem" stage="ordem" /></CashGate>) },
      { path: "cozinha/historico", element: only(["admin", "cozinha", "garcom"], <KitchenHistory />) },
      { path: "cozinha/entrega", element: <Navigate to="/cozinha/historico" replace /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

trackViewport();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <ToastProvider>
        <MenuProvider>
          <RouterProvider router={router} />
        </MenuProvider>
      </ToastProvider>
    </AuthProvider>
  </StrictMode>,
);
