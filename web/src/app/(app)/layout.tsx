import { Suspense } from "react";
import { AppShell, Logo } from "@/components/AppShell";

// Tudo dentro do app depende da sessão do navegador, então renderiza no cliente.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Logo className="animate-pulse text-4xl" />
        </div>
      }
    >
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
