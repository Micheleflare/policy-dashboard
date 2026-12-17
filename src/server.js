'use strict';

const { openDb } = require('./db');
const { createApp } = require('./app');
const { makeNotifier } = require('./notify');

const port = Number(process.env.PORT) || 3000;
const app = createApp(openDb(), { notify: makeNotifier() });
app.listen(port, () => console.log(`Policy dashboard running at http://localhost:${port}`));
