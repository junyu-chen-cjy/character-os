import { createTask } from './model.mjs';

export function createState() {
  return {
    nextId: 1,
    tasks: [],
  };
}

export function serializeState(state) {
  return JSON.stringify({
    nextId: state.nextId,
    tasks: state.tasks,
  });
}

export function deserializeState(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  const rawTasks = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
  const tasks = rawTasks.map((raw) => createTask(raw.id, raw));
  const nextId =
    Number.isInteger(parsed?.nextId) && parsed.nextId >= 1
      ? parsed.nextId
      : tasks.length + 1;

  return {
    nextId,
    tasks,
  };
}

export function addTask(state, input) {
  const id = `t${state.nextId}`;
  const task = createTask(id, input);
  const nextState = {
    nextId: state.nextId + 1,
    tasks: [...state.tasks, task],
  };
  return { state: nextState, task };
}

export function updateTask(state, id, patch = {}) {
  const targetId = String(id);
  let found = false;
  const tasks = state.tasks.map((task) => {
    if (task.id !== targetId) {
      return task;
    }
    found = true;
    return createTask(task.id, { ...task, ...patch });
  });

  if (!found) {
    return state;
  }

  return {
    nextId: state.nextId,
    tasks,
  };
}

export function toggleTask(state, id) {
  const targetId = String(id);
  let found = false;
  const tasks = state.tasks.map((task) => {
    if (task.id !== targetId) {
      return task;
    }
    found = true;
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    return createTask(task.id, { ...task, status: nextStatus });
  });

  if (!found) {
    return state;
  }

  return {
    nextId: state.nextId,
    tasks,
  };
}

export function deleteTask(state, id) {
  const targetId = String(id);
  const tasks = state.tasks.filter((task) => task.id !== targetId);
  if (tasks.length === state.tasks.length) {
    return state;
  }
  return {
    nextId: state.nextId,
    tasks,
  };
}
