"use strict";

// What an AI reaches for whatever the footage is. Observed, not decided here:
// scripts/ai-habits.cjs asks again and rewrites habits.txt when models change.
const fs=require("node:fs"),path=require("node:path");
const habits=fs.readFileSync(path.join(__dirname,"habits.txt"),"utf8").trim();
module.exports={habits};
