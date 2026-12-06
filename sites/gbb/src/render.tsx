import { renderToString } from "react-dom/server";

import { InstallPage } from "./InstallPage.tsx";

export function renderPage(buildLabel?: string, staging = false, sourceSha?: string) {
  return renderToString(
    <InstallPage
      staging={staging}
      {...(sourceSha === undefined ? {} : { sourceSha })}
      {...(buildLabel === undefined ? {} : { buildLabel })}
    />,
  );
}
