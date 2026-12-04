import { renderToString } from "react-dom/server";

import { InstallPage } from "./InstallPage.tsx";

export function renderPage() {
  return renderToString(<InstallPage />);
}
