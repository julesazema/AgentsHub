// The GitHub view on the phone: a layer over the list, or over a session for its project.

import { ChevronLeft } from "lucide-react";
import { baseName } from "../format";
import { ProjectGitHub } from "./GitHubView";
import { useBackLayer } from "./MobileFiles";

export function MobileGitHub({ project, onClose }: { project: string; onClose: () => void }) {
  const close = useBackLayer("github", onClose);
  return (
    <div className="m-app m-layer">
      <header className="m-header">
        <button className="m-icon" aria-label="Back" onClick={close}>
          <ChevronLeft size={22} />
        </button>
        <div className="m-head-text">
          <span className="m-head-name">GitHub</span>
          <span className="m-head-state">{baseName(project)}</span>
        </div>
      </header>
      <ProjectGitHub project={project} phone />
    </div>
  );
}
