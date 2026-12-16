export const VALID_STATUSES = ['todo', 'in_progress', 'done'];
export const VALID_PRIORITIES = ['low', 'medium', 'high'];

const DUE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeTags(tags) {
  if (!Array.isArray(tags)) {
    return [];
  }
  const unique = new Set();
  for (const tag of tags) {
    if (typeof tag !== 'string') {
      continue;
    }
    const normalized = tag.trim().toLowerCase();
    if (normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

export function createTask(id, input = {}) {
  const data = input && typeof input === 'object' ? input : {};
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) {
    throw new Error('TITLE_REQUIRED');
  }

  const notes = typeof data.notes === 'string' ? data.notes.trim() : '';
  const status = VALID_STATUSES.includes(data.status) ? data.status : 'todo';
  const priority = VALID_PRIORITIES.includes(data.priority) ? data.priority : 'medium';
  const tags = normalizeTags(data.tags);
  const due =
    typeof data.due === 'string' && DUE_DATE_RE.test(data.due.trim())
      ? data.due.trim()
      : null;

  return {
    id: String(id),
    title,
    notes,
    status,
    priority,
    tags,
    due,
  };
}
