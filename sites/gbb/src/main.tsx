import { hydrateRoot } from "react-dom/client";

import { InstallPage } from "./InstallPage.tsx";

const root = document.getElementById("root");
if (root) hydrateRoot(root, <InstallPage />);
