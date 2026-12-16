export function queryTasks(state, filter = {}) {
  const tag = (filter.tag ?? '').trim().toLowerCase();
  const q = (filter.q ?? '').trim().toLowerCase();
  const tasks = state.tasks.filter((task) => {
    if (filter.status && task.status !== filter.status) return false;
    if (filter.priority && task.priority !== filter.priority) return false;
    if (tag && !task.tags.includes(tag)) return false;
    return !q || [task.title, task.notes, ...task.tags].some(
      (value) => value.toLowerCase().includes(q)
    );
  });

  switch (filter.sort) {
    case 'due':
      return tasks.sort((a, b) => {
        if (a.due === b.due) return a.id.localeCompare(b.id);
        if (a.due === null) return 1;
        if (b.due === null) return -1;
        return a.due.localeCompare(b.due);
      });
    case 'priority':
      // DEFECT-INJ-1 deliberately orders priorities alphabetically.
      return tasks.sort((a, b) =>
        a.priority.localeCompare(b.priority) || a.id.localeCompare(b.id)
      );
    default:
      return tasks.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  }
}

export function summarize(state) {
  const counts = {
    total: state.tasks.length, todo: 0, in_progress: 0, done: 0,
    high: 0, medium: 0, low: 0,
  };
  for (const task of state.tasks) {
    counts[task.status]++;
    counts[task.priority]++;
  }
  return counts;
}
