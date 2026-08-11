#!/usr/bin/env node

import { runCli } from "./command.js";

void runCli().then((exitCode) => {
  process.exitCode = exitCode;
});
