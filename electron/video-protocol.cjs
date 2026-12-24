"use strict";

// Electron requires scheme privileges before ready. Both the app and the
// desktop test launcher import this module synchronously, once per process.
const scheme = "streamer-video";
require("electron").protocol.registerSchemesAsPrivileged([{
  scheme, privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true },
}]);
module.exports = scheme;
