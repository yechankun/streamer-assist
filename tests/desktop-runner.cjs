"use strict";

const path = require("node:path");
// Some suites wait for adapter files or a competing shortcut process before
// loading main.cjs. Register the real scheme before those asynchronous steps.
require("../electron/video-protocol.cjs");
require(process.argv.includes("--hidden") ? "./hidden-runner.cjs" : path.resolve(process.argv[2]));
