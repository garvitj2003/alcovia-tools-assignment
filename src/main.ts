/**
 * Entry point: build the store, build the app, listen.
 *
 * The port comes from PORT and defaults to 8000. Nothing here reads the wall
 * clock: "now" lives in data/meta.json and is loaded by the store.
 */

import { createApp } from './app';
import { Store } from './store';

const port = Number(process.env.PORT ?? 8000);
const store = new Store();
const app = createApp(store);

app.listen(port, '127.0.0.1', () => {
  console.log(`Alcovia tool layer listening on http://127.0.0.1:${port}`);
});
