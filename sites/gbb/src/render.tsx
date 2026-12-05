import { renderToString } from "react-dom/server";

import { InstallPage } from "./InstallPage.tsx";

export function renderPage(buildLabel?: string, staging = false) {
  return renderToString(
    <InstallPage staging={staging} {...(buildLabel === undefined ? {} : { buildLabel })} />,
  );
}
