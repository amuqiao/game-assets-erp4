import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, createQueryClient } from "./app/app.tsx";
import { createAppRouter } from "./app/router.tsx";
import "./app/global.css";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");
const queryClient = createQueryClient();
createRoot(root).render(
  <StrictMode>
    <App queryClient={queryClient} router={createAppRouter(queryClient)} />
  </StrictMode>,
);
