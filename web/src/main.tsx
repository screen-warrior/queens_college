import "@fontsource-variable/public-sans/index.css";
import "./styles/base.css";
import "./styles/screens.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Link, createBrowserRouter, useRouteError } from "react-router";
import { RouterProvider } from "react-router/dom";
import { SessionGuard, fileFailed } from "./components/Session";
import { Shell } from "./components/Shell";
import { client, useTitle } from "./lib/data";
import { Home } from "./pages/Home";

// A page file that fails to load usually means the session ended, so the service is asked before anything is shown.
const page = (load: () => Promise<Record<string, unknown>>, name: string): ReactNode => {
  const Page = lazy(() => load().then((m) => ({ default: m[name] as ComponentType }), async (e) => { await fileFailed(); throw e; }));
  return <Suspense fallback={<div className="loading page" role="status">Loading…</div>}><Page /></Suspense>;
};
function Lost() {
  useTitle("Page not found");
  return <div className="page narrow"><h1>Page not found</h1><p>Nothing in the demo has this address.</p><p><Link className="btn solid" to="/">Go to the home page</Link></p></div>;
}
function Broken() {
  console.error(useRouteError());
  return <main><p className="disclose">Independent demo · Synthetic data</p><div className="page narrow" role="alert"><h1>This page stopped working</h1><p>Reload to try again. Saved work is kept on the server.</p><button className="btn solid" onClick={() => location.reload()}>Reload</button></div></main>;
}
const archive = () => import("./pages/Archive"), analyze = () => import("./pages/Analyze"), saved = () => import("./pages/Saved"), records = () => import("./pages/Records");
// The router gives every page opened by its address the same key, so one opened as far down as another was left. A key of its own prevents that.
if (!history.state?.key) history.replaceState({ ...history.state, key: crypto.randomUUID() }, "");
const router = createBrowserRouter([{
  element: <Shell />, errorElement: <Broken />,
  children: [
    { index: true, element: <Home /> },
    { path: "explore", element: page(() => import("./pages/Explore"), "Explore") },
    { path: "analyze", element: page(analyze, "Analyze") }, { path: "analyze/saved", element: page(saved, "SavedList") }, { path: "analyze/compare", element: page(saved, "Compare") },
    { path: "report", element: page(() => import("./pages/Report"), "Report") },
    { path: "archive", element: page(archive, "Archive") }, { path: "archive/:id", element: page(archive, "ItemPage") },
    { path: "exhibits", element: page(archive, "Exhibits") }, { path: "exhibits/:id", element: page(archive, "ExhibitPage") },
    { path: "search", element: page(records, "SearchPage") }, { path: "connections/:id", element: page(records, "Connections") },
    { path: "directory", element: page(records, "Directory") }, { path: "directory/:id", element: page(records, "OrganizationPage") },
    { path: "methods", element: page(() => import("./pages/Methods"), "Methods") },
    { path: "staff/:tab?", element: page(() => import("./pages/Staff"), "Staff") },
    { path: "*", element: <Lost /> },
  ],
}]);

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><SessionGuard><RouterProvider router={router} /></SessionGuard></QueryClientProvider>,
);
