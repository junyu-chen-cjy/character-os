import {
  createState,
  serializeState,
  deserializeState,
  addTask,
  updateTask,
  toggleTask,
  deleteTask,
} from './store.mjs';

export {
  createState,
  serializeState,
  deserializeState,
  addTask,
  updateTask,
  toggleTask,
  deleteTask,
};

export function solve(commands) {
  const list = Array.isArray(commands)
    ? commands
    : Array.isArray(commands?.commands)
      ? commands.commands
      : [];

  let state = createState();

  for (const cmd of list) {
    if (!cmd || typeof cmd !== 'object') {
      continue;
    }
    switch (cmd.op) {
      case 'add': {
        const input = cmd.input ?? cmd.task ?? cmd;
        const result = addTask(state, input);
        state = result.state;
        break;
      }
      case 'update': {
        state = updateTask(state, cmd.id, cmd.patch ?? cmd.input ?? {});
        break;
      }
      case 'toggle': {
        state = toggleTask(state, cmd.id);
        break;
      }
      case 'delete': {
        state = deleteTask(state, cmd.id);
        break;
      }
      case 'roundtrip': {
        state = deserializeState(serializeState(state));
        break;
      }
      case 'snapshot': {
        state = deserializeState(serializeState(state));
        break;
      }
      default:
        break;
    }
  }

  return state;
}
