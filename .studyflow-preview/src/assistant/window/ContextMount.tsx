import type { ComponentType } from 'react';

// #150 supplies the named export on the combined branch. Non-Vite test mounts
// and the isolated checkout can render the header without a second controller.
function resolveContext() {
  try {
    const modules = import.meta.glob<{ WorkspaceContext: ComponentType }>(
      '../intelligence/memory/WorkspaceContext.tsx',
      { eager: true },
    );
    return Object.values(modules)[0]?.WorkspaceContext;
  } catch (error) {
    if (typeof import.meta.glob === 'function') throw error;
  }
}
export const WorkspaceContext =
  resolveContext() ??
  (() => (
    <button
      type="button"
      className="pip-toggle-btn"
      disabled
      title="Requires the workspace intelligence module"
    >
      Context
    </button>
  ));
