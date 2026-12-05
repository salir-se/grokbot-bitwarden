import { renderToString } from "react-dom/server";

import { InstallPage } from "./InstallPage.tsx";

export function renderPage(buildLabel?: string) {
  return renderToString(<InstallPage {...(buildLabel === undefined ? {} : { buildLabel })} />);
}
