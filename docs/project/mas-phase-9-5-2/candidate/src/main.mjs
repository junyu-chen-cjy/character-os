import {
  createState,
  serializeState,
  deserializeState,
  addTask,
  updateTask,
  toggleTask,
  deleteTask,
} from './store.mjs';
import { queryTasks, summarize } from './query.mjs';
import { renderHtml, renderText } from './ui.mjs';

export * from './query.mjs';
export * from './ui.mjs';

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
  let output;

  for (const cmd of list) {
    if (!cmd || typeof cmd !== 'object') {
      continue;
    }
    switch (cmd.op) {
      case 'query':
        output = queryTasks(state, cmd.filter ?? cmd.input ?? cmd);
        break;
      case 'summary':
        output = summarize(state);
        break;
      case 'render_html':
        output = renderHtml(state, cmd.filter ?? cmd.input ?? cmd);
        break;
      case 'render_text':
        output = renderText(state, cmd.filter ?? cmd.input ?? cmd);
        break;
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

  return output ?? state;
}
