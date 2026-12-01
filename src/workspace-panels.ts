export type PanelTask = {
  name: string;
  load: () => Promise<void>;
};

export async function loadWorkspacePanels(
  tasks: PanelTask[],
  onFailure: (panel: string) => void,
  isCurrent: () => boolean,
): Promise<void> {
  await Promise.all(tasks.map(async task => {
    if (!isCurrent()) return;
    try {
      await task.load();
    } catch {
      if (isCurrent()) onFailure(task.name);
    }
  }));
}
