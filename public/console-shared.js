// What the sections need from the console around them. Its own module, because console.js imports the sections.
import { toast } from './ui.js';

/** Filled in by console.js. */
export const shell = { showLogin() {}, refresh: async () => {} };

/** Runs an action of the operator: a problem becomes a message, an expired session the login. */
export const guard =
  (fn) =>
  async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e.status === 401) shell.showLogin();
      else toast(e.message);
    }
  };
/** After the operator has done something: load at once. */
export const refresh = guard(() => shell.refresh());

/** The page address holds what is open: #tab=insights, #c=<conversation>, #awb=<search>. */
export const here = () => Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
export const go = (where) => history.replaceState(null, '', `#${new URLSearchParams(where)}`);
