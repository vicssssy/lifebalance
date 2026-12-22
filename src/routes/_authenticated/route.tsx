import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { BottomNav } from "@/components/BottomNav";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: () => ({ user: null }),
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const hideNav = useRouterState({
    select: (state) =>
      state.location.pathname === "/reflection" &&
      (state.location.search.view === "write" || state.location.search.view === "edit"),
  });
  return (
    <div className="min-h-full">
      <Outlet />
      {!hideNav && <BottomNav />}
    </div>
  );
}
