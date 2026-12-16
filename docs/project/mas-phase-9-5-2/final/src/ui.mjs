import { queryTasks, summarize } from './query.mjs';

const entities = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => entities[character]);
}

export function renderHtml(state, filter = {}) {
  const s = summarize(state);
  const tasks = queryTasks(state, filter);
  const items = tasks.map((task) =>
    `<li data-id="${escapeHtml(task.id)}" data-status="${escapeHtml(task.status)}" data-priority="${escapeHtml(task.priority)}">${escapeHtml(task.title)}</li>`
  );
  const body = items.length
    ? `<ul>${items.join('')}</ul>`
    : '<p class="empty">No tasks</p>';
  return `<section class="taskdesk" data-total="${s.total}" data-shown="${tasks.length}">` +
    `<header>Total:${s.total} Todo:${s.todo} Active:${s.in_progress} Done:${s.done}</header>` +
    body + '</section>';
}

export function renderText(state, filter = {}) {
  const tasks = queryTasks(state, filter);
  if (!tasks.length) return 'No tasks';
  return tasks.map((task) => {
    const marker = task.status === 'done' ? '[x]' : task.status === 'in_progress' ? '[~]' : '[ ]';
    return `${marker} ${task.id} (${task.priority}) ${task.title}`;
  }).join('\n');
}
