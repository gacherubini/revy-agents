// In the desktop app, `node` is the app itself, and only the variable ELECTRON_RUN_AS_NODE makes it work as Node. A project's code that opens another
// Node with a clean environment loses it: the app's window program opens instead, says nothing, and the test that waits for it never ends.
// environment.mjs loads this file (NODE_OPTIONS) in what runs for a project, and it gives the variable back to every Node and shell opened from there.
// It also loads in whatever other Node the project brings, old ones included: plain syntax, and it does nothing there.
"use strict";
var path = require("path"), cp = require("child_process");

var KEY = "ELECTRON_RUN_AS_NODE";
// Who gets it: Node, and what opens Node by name. Another program gets the environment as it was asked: Electron itself has to open without the variable.
var OPENS_NODE = /^(node|npm|npx|pnpm|pnpx|yarn|corepack|sh|bash|zsh|dash|cmd)(\.exe|\.cmd)?$/i;

function install(load) {
  if (cp.revyAppNode) return;
  Object.defineProperty(cp, "revyAppNode", { value: true });
  var opens = function (file) { return file === process.execPath || OPENS_NODE.test(path.basename(String(file)).replace(/^.*[\\/]/, "")); };
  // null when the environment already has the variable.
  var extra = function (get) { var had = get("NODE_OPTIONS"); return get(KEY) ? null : { key: "1", options: !had ? load : had.indexOf(load) >= 0 ? had : had + " " + load }; };

  var start = cp.ChildProcess.prototype.spawn; // spawn, exec, execFile and fork end here
  cp.ChildProcess.prototype.spawn = function (options) {
    if (options && Array.isArray(options.envPairs) && opens(options.file)) {
      var pairs = options.envPairs, add = extra(function (k) { for (var i = 0; i < pairs.length; i++) if (pairs[i].indexOf(k + "=") === 0) return pairs[i].slice(k.length + 1); return ""; });
      if (add) options.envPairs = pairs.filter(function (p) { return p.indexOf("NODE_OPTIONS=") !== 0 && p.indexOf(KEY + "=") !== 0; }).concat(KEY + "=" + add.key, "NODE_OPTIONS=" + add.options);
    }
    return start.apply(this, arguments);
  };
  ["spawnSync", "execFileSync", "execSync"].forEach(function (name) {
    var original = cp[name];
    cp[name] = function (file) {
      var args = Array.prototype.slice.call(arguments), last = args.length - 1, o = args[last];
      if (last > 0 && o && typeof o === "object" && !Array.isArray(o) && o.env && (name === "execSync" || o.shell || opens(file))) {
        var add = extra(function (k) { return o.env[k] || ""; });
        if (add) { var env = Object.assign({}, o.env); env[KEY] = add.key; env.NODE_OPTIONS = add.options; args[last] = Object.assign({}, o, { env: env }); }
      }
      return original.apply(this, args);
    };
  });
  var m = require("module"); if (m.syncBuiltinESMExports) m.syncBuiltinESMExports(); // for `import { spawnSync } from "node:child_process"`
}

// What NODE_OPTIONS gets: between quotes, because the path may have spaces, and with the backslashes of Windows doubled.
var option = function (file) { return "--require " + JSON.stringify(file); };
module.exports = { install: install, option: option };
if (process.versions.electron && process.env[KEY]) install(option(__filename));
