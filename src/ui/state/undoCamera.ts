// Cameras that belong to a specific undo step (整理 stores its pre-tidy camera on the snapshot it
// commits). Keyed by the snapshot Project object itself, so ordinary edits leave the live camera
// alone when undone; the map is weak and never touches project.json.
import type { Project, Viewport } from '../../core/types';

const cameras = new WeakMap<Project, Viewport>();

export function markUndoCamera(project: Project, viewport: Viewport): void {
  cameras.set(project, { ...viewport });
}

export function undoCameraFor(project: Project): Viewport | undefined {
  return cameras.get(project);
}
